// Aplicação Express: webhook do WhatsApp, API do painel e arquivos estáticos.
require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { waitUntil } = require('@vercel/functions');
const { db, migrate, getConfig, setConfig, evento, segredoJwt, webhookToken } = require('./db');
const wa = require('./whatsapp');
const sdr = require('./sdr');
const agenda = require('./agenda');
const fluxo = require('./fluxo');
const estudio = require('./estudio/rotas');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(cookieParser());

// Prepara o banco (cria tabelas e o primeiro usuário) uma vez por instância.
let pronto;
async function preparar() {
  await migrate();
  const email = process.env.ADMIN_EMAIL, senha = process.env.ADMIN_PASSWORD;
  if (email && senha && !(await db('usuarios').where({ email: email.toLowerCase() }).first()))
    await db('usuarios').insert({ email: email.toLowerCase(), senha_hash: await bcrypt.hash(senha, 10), nome: 'Administrador' });
}
app.use(async (_req, _res, next) => { try { await (pronto ||= preparar()); next(); } catch (e) { pronto = null; next(e); } });

const SEGREDO = segredoJwt;
const cookieOpts = req => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 7 * 864e5, path: '/' });

function auth(req, res, next) {
  try { req.user = jwt.verify(req.cookies.ci_sessao || '', SEGREDO()); next(); }
  catch { res.status(401).json({ erro: 'Faça login para continuar.' }); }
}
const h = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Saúde ----------
app.get('/api/saude', h(async (_req, res) => { await db.raw('select 1'); res.json({ ok: true }); }));

// ---------- WhatsApp ----------
app.get('/api/webhook/whatsapp', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] && req.query['hub.verify_token'] === process.env.WHATSAPP_VERIFY_TOKEN)
    return res.status(200).send(req.query['hub.challenge']);
  res.sendStatus(403);
});
app.post('/api/webhook/whatsapp', h(async (req, res) => {
  if (!wa.assinaturaValida(req.rawBody || Buffer.from(''), req.get('x-hub-signature-256'), String(req.query.token || ''))) return res.sendStatus(401);
  const msgs = wa.extrairMensagens(req.body);
  const tarefas = [];
  for (const m of msgs) {
    if (m.eco) { await fluxo.eco(m); continue; }
    const r = await fluxo.receber(m);
    if (r.lead_id) tarefas.push(fluxo.responder(r).catch(e => console.error('responder:', e)));
  }
  // Responde 200 à Meta na hora e continua o trabalho em segundo plano.
  if (tarefas.length) waitUntil(Promise.all(tarefas));
  res.sendStatus(200);
}));

// ---------- Login ----------
const tentativas = new Map();
app.post('/api/login', h(async (req, res) => {
  const ip = req.ip, t = tentativas.get(ip) || { n: 0, ate: 0 };
  if (t.ate > Date.now()) return res.status(429).json({ erro: 'Muitas tentativas. Aguarde alguns minutos.' });
  const email = String(req.body.email || '').toLowerCase().trim();
  const u = await db('usuarios').where({ email }).first();
  if (!u || !(await bcrypt.compare(String(req.body.senha || ''), u.senha_hash))) {
    t.n++; if (t.n >= 5) { t.ate = Date.now() + 10 * 60000; t.n = 0; } tentativas.set(ip, t);
    return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
  }
  tentativas.delete(ip);
  res.cookie('ci_sessao', jwt.sign({ id: u.id, email: u.email }, SEGREDO(), { expiresIn: '7d' }), cookieOpts(req));
  res.json({ ok: true });
}));
// Primeiro acesso: enquanto não existir nenhum usuário, permite criar o administrador pelo painel.
app.get('/api/primeiro-acesso', h(async (_req, res) => {
  const n = await db('usuarios').count('* as n').first();
  res.json({ disponivel: Number(Object.values(n)[0]) === 0 });
}));
app.post('/api/primeiro-acesso', h(async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim(), senha = String(req.body.senha || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || senha.length < 8) return res.status(400).json({ erro: 'Informe um e-mail válido e uma senha com pelo menos 8 caracteres.' });
  const ok = await db.transaction(async trx => {
    const n = await trx('usuarios').count('* as n').first();
    if (Number(Object.values(n)[0]) > 0) return false;
    await trx('usuarios').insert({ email, senha_hash: await bcrypt.hash(senha, 10), nome: 'Administrador' });
    return true;
  });
  if (!ok) return res.status(403).json({ erro: 'O acesso já foi criado. Entre com seu e-mail e senha.' });
  const u = await db('usuarios').where({ email }).first();
  res.cookie('ci_sessao', jwt.sign({ id: u.id, email: u.email }, SEGREDO(), { expiresIn: '7d' }), cookieOpts(req));
  await evento('vendas', 'Acesso de administrador criado');
  res.json({ ok: true });
}));
app.post('/api/logout', (req, res) => { res.clearCookie('ci_sessao', { path: '/' }); res.json({ ok: true }); });
app.get('/api/eu', auth, (req, res) => res.json({ email: req.user.email }));
app.post('/api/senha', auth, h(async (req, res) => {
  const nova = String(req.body.nova || '');
  if (nova.length < 8) return res.status(400).json({ erro: 'A senha precisa ter pelo menos 8 caracteres.' });
  await db('usuarios').where({ id: req.user.id }).update({ senha_hash: await bcrypt.hash(nova, 10) });
  res.json({ ok: true });
}));

// ---------- Painel ----------
function inicioHoje() {
  const a = agenda.agoraLocal();
  return new Date(`${a.y}-${String(a.mo).padStart(2, '0')}-${String(a.d).padStart(2, '0')}T00:00:00${process.env.TZ_OFFSET || '-03:00'}`);
}
app.get('/api/resumo', auth, h(async (_req, res) => {
  const hoje = inicioHoje();
  const n = async q => Number(Object.values((await q.count('* as n').first()) || { n: 0 })[0] || 0);
  // Indicadores só com leads reais: simulações do "Testar SDR" ficam de fora.
  const reais = () => db('leads').where(q => q.whereNull('teste').orWhere('teste', false));
  const idsReais = reais().select('id');
  const tempos = await db('mensagens').where('autor', 'ia').andWhere('criado_em', '>=', hoje).whereIn('lead_id', idsReais.clone()).avg('tempo_ms as t').first();
  res.json({
    kpis: {
      leads_hoje: await n(reais().andWhere('criado_em', '>=', hoje)),
      respondidas_hoje: await n(db('mensagens').where({ autor: 'ia' }).andWhere('criado_em', '>=', hoje).whereIn('lead_id', idsReais.clone())),
      qualificados: await n(reais().whereIn('etapa', ['Qualificado', 'Reunião marcada'])),
      reunioes: await n(db('reunioes').where({ status: 'marcada' }).andWhere('inicio', '>=', new Date().toISOString().slice(0, 10)).whereIn('lead_id', idsReais.clone())),
      tempo_medio_s: tempos?.t ? Math.round(Number(tempos.t) / 100) / 10 : null,
      leads_total: await n(reais()),
    },
    agentes: await db('agentes').orderBy('id'),
    aprovacoes: await db('aprovacoes').where({ status: 'pendente' }).orderBy('id', 'desc'),
    decididas: await db('aprovacoes').whereNot({ status: 'pendente' }).orderBy('decidido_em', 'desc').limit(5),
    eventos: await db('eventos').orderBy('id', 'desc').limit(20),
    reunioes: await db('reunioes').join('leads', 'leads.id', 'reunioes.lead_id').where('reunioes.status', 'marcada')
      .andWhere('reunioes.inicio', '>=', new Date().toISOString().slice(0, 10)).orderBy('reunioes.inicio').limit(10)
      .select('reunioes.*', 'leads.nome', 'leads.empresa', 'leads.telefone'),
    integracoes: { whatsapp: wa.configurado(), ia: sdr.configurado(), ia_nome: require('./llm').nomeProvedor(), google: await agenda.conectado(), google_disponivel: agenda.gOk() },
  });
}));

app.get('/api/leads', auth, h(async (req, res) => {
  const q = String(req.query.q || '').trim();
  let s = db('leads').orderBy('atualizado_em', 'desc').limit(200);
  if (req.query.testes !== '1') s = s.where(w => w.whereNull('teste').orWhere('teste', false));
  if (q) s = s.where(b => b.where('nome', 'like', `%${q}%`).orWhere('empresa', 'like', `%${q}%`).orWhere('telefone', 'like', `%${q}%`));
  res.json(await s);
}));
app.get('/api/leads/:id', auth, h(async (req, res) => {
  const lead = await db('leads').where({ id: req.params.id }).first();
  if (!lead) return res.status(404).json({ erro: 'Lead não encontrado.' });
  res.json({ lead, mensagens: await db('mensagens').where({ lead_id: lead.id }).orderBy('id'), reunioes: await db('reunioes').where({ lead_id: lead.id }).orderBy('id') });
}));
app.post('/api/leads/:id/pausar', auth, h(async (req, res) => {
  await db('leads').where({ id: req.params.id }).update({ ia_pausada: !!req.body.pausada });
  res.json({ ok: true });
}));
app.post('/api/leads/:id/enviar', auth, h(async (req, res) => {
  const texto = String(req.body.texto || '').trim();
  if (!texto) return res.status(400).json({ erro: 'Escreva uma mensagem.' });
  await db('leads').where({ id: req.params.id }).update({ ia_pausada: true });
  await fluxo.salvarSaida(Number(req.params.id), texto, 'humano');
  res.json({ ok: true });
}));

app.post('/api/aprovacoes/:id', auth, h(async (req, res) => {
  const acao = req.body.acao === 'aprovar' ? 'aprovar' : 'recusar';
  try { await fluxo.decidirAprovacao(Number(req.params.id), acao, req.user.email); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ erro: e.message }); }
}));
app.post('/api/agentes/:id', auth, h(async (req, res) => {
  const ag = await db('agentes').where({ id: req.params.id }).first();
  if (!ag) return res.status(404).json({ erro: 'Agente não encontrado.' });
  await db('agentes').where({ id: ag.id }).update({ ativo: !!req.body.ativo });
  await evento(ag.area, `${ag.nome} foi ${req.body.ativo ? 'reativado' : 'pausado'} por ${req.user.email}`);
  res.json({ ok: true });
}));

app.get('/api/config', auth, h(async (_req, res) => {
  res.json({
    empresa: await getConfig('empresa'), agenda_janelas: (await getConfig('agenda_janelas')) || '09:00-12:00,14:00-18:00',
    agenda_dias: (await getConfig('agenda_dias')) || '1,2,3,4,5', agenda_duracao: Number((await getConfig('agenda_duracao')) || 30),
    horarios: await agenda.horariosLivres(6),
  });
}));
app.put('/api/config', auth, h(async (req, res) => {
  const b = req.body || {};
  if (typeof b.empresa === 'string') await setConfig('empresa', b.empresa.slice(0, 8000));
  if (/^(\d{2}:\d{2}-\d{2}:\d{2})(,\d{2}:\d{2}-\d{2}:\d{2})*$/.test(b.agenda_janelas || '')) await setConfig('agenda_janelas', b.agenda_janelas);
  if (/^[0-6](,[0-6])*$/.test(b.agenda_dias || '')) await setConfig('agenda_dias', b.agenda_dias);
  if ([15, 20, 30, 45, 60].includes(Number(b.agenda_duracao))) await setConfig('agenda_duracao', String(b.agenda_duracao));
  res.json({ ok: true });
}));

// Teste sem WhatsApp: simula uma mensagem de lead e devolve a resposta da IA.
app.post('/api/simular', auth, h(async (req, res) => {
  const texto = String(req.body.texto || '').trim();
  if (!texto) return res.status(400).json({ erro: 'Escreva uma mensagem.' });
  const telefone = 'teste-' + String(req.body.telefone || '1').replace(/\D/g, '').slice(0, 15);
  const r = await fluxo.receber({ telefone, nome: req.body.nome || 'Lead de teste', texto, wa_id: 'sim-' + crypto.randomUUID(), simulado: true });
  const out = await fluxo.responder(r);
  res.json({ lead_id: r.lead_id, ...out });
}));

app.post('/api/whatsapp/registrar-webhook', auth, h(async (req, res) => {
  const base = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  if (webhookToken().length < 16) return res.status(400).json({ erro: 'Configure o banco de dados (DATABASE_URL) antes de ligar o WhatsApp.' });
  try {
    await wa.registrarWebhook(`${base}/api/webhook/whatsapp?token=${encodeURIComponent(webhookToken())}`);
    await evento('vendas', 'WhatsApp ligado: as mensagens do número agora chegam ao SDR de IA');
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ erro: e.message }); }
}));

// ---------- Google Agenda ----------
app.get('/api/google/conectar', auth, (req, res) => {
  if (!agenda.gOk()) return res.status(400).send('Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e BASE_URL na Vercel.');
  const state = crypto.randomBytes(16).toString('hex');
  res.cookie('ci_gstate', state, { ...cookieOpts(req), maxAge: 10 * 60000 });
  res.redirect(agenda.urlConectar(state));
});
app.get('/api/google/callback', auth, h(async (req, res) => {
  if (!req.query.state || req.query.state !== req.cookies.ci_gstate) return res.status(400).send('Sessão expirada. Tente conectar de novo.');
  await agenda.trocarCodigo(String(req.query.code || ''));
  await evento('vendas', 'Google Agenda conectado ao Agendador');
  res.redirect('/#config');
}));

// ---------- Estáticos ----------
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

estudio(app, { auth, h });

app.use((err, _req, res, _next) => {
  if (err.status === 400) return res.status(400).json({ erro: err.message });
  console.error(err);
  res.status(500).json({ erro: 'Erro interno. Tente novamente.' });
});

module.exports = app;
