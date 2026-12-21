// Rotas do PhauloDesign Studio IA.
const crypto = require('crypto');
const { waitUntil } = require('@vercel/functions');
const { db, evento, webhookToken } = require('../db');
const { AGENTES, POR_ID } = require('./agentes');
const motor = require('./motor');

const tokenTrabalho = () => crypto.createHash('sha256').update('estudio:' + webhookToken()).digest('hex');

// Dispara o trabalhador em segundo plano. Se ainda houver trabalho ao terminar, ele se chama de novo,
// então a equipe continua trabalhando mesmo com o painel fechado.
function acionar(req) {
  const base = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
  waitUntil(fetch(`${base}/api/estudio/trabalhar`, { method: 'POST', headers: { 'x-estudio': tokenTrabalho() } }).catch(() => {}));
}

module.exports = function rotas(app, { auth, h }) {
  app.post('/api/estudio/trabalhar', h(async (req, res) => {
    if (req.get('x-estudio') !== tokenTrabalho()) return res.sendStatus(401);
    const r = await motor.trabalhar(Number(process.env.ESTUDIO_LIMITE_MS) || 120000);
    if (r.pendentes > 0 && r.feitas > 0) acionar(req);
    res.json(r);
  }));

  app.get('/api/estudio', auth, h(async (req, res) => {
    const demandas = await db('demandas').leftJoin('clientes', 'clientes.id', 'demandas.cliente_id')
      .select('demandas.id', 'demandas.titulo', 'demandas.etapa', 'demandas.prazo', 'demandas.rodada', 'demandas.erro', 'demandas.trabalhando_ate', 'demandas.criado_em', 'demandas.atualizado_em', 'clientes.nome as cliente')
      .orderBy('demandas.id', 'desc').limit(100);
    const ativas = demandas.filter(d => motor.ETAPAS_ATIVAS.includes(d.etapa));
    // Quem está trabalhando agora: agentes das etapas em andamento.
    const ocupados = {};
    for (const d of ativas) {
      const quem = { planejamento: ['diretor_geral', 'gerente_projetos'], estrategia: [], conceito: ['diretor_criativo'], execucao: [], revisao: [], auditoria: ['auditor'] }[d.etapa];
      if (d.etapa === 'estrategia') { try { quem.push(...JSON.parse((await db('demandas').where({ id: d.id }).first()).plano).pesquisa); } catch { quem.push('estrategista'); } }
      if (d.etapa === 'execucao' || d.etapa === 'revisao') {
        const ts = await db('tarefas').where({ demanda_id: d.id }).whereIn('status', d.etapa === 'execucao' ? ['pendente', 'ajuste'] : ['feito']);
        for (const t of ts) quem.push(d.etapa === 'execucao' ? t.agente : { design: 'diretor_arte', conteudo: 'revisor', tecnologia: 'analista_dados' }[POR_ID[t.agente].setor]);
      }
      for (const a of new Set(quem)) (ocupados[a] ||= []).push({ id: d.id, titulo: d.titulo });
    }
    const contagem = await db('tarefas').select('agente').count('* as n').groupBy('agente');
    const registros = await db('registros').leftJoin('demandas', 'demandas.id', 'registros.demanda_id')
      .select('registros.*', 'demandas.titulo').orderBy('registros.id', 'desc').limit(30);
    if (ativas.some(d => Number(d.trabalhando_ate) < Date.now())) acionar(req);
    res.json({
      demandas, registros,
      clientes: await db('clientes').orderBy('nome'),
      agentes: AGENTES.map(a => ({ ...a, ocupado: ocupados[a.id] || [], entregas: Number(contagem.find(c => c.agente === a.id)?.n || 0) })),
      kpis: {
        em_producao: ativas.length,
        aguardando: demandas.filter(d => d.etapa === 'aprovacao').length,
        entregues: demandas.filter(d => d.etapa === 'entregue').length,
        agentes_ativos: Object.keys(ocupados).length,
      },
    });
  }));

  app.get('/api/estudio/demandas/:id', auth, h(async (req, res) => {
    const d = await db('demandas').where({ id: Number(req.params.id) }).first();
    if (!d) return res.status(404).json({ erro: 'Demanda não encontrada.' });
    res.json({
      demanda: { ...d, plano: d.plano ? JSON.parse(d.plano) : null, auditoria: d.auditoria ? JSON.parse(d.auditoria) : null },
      cliente: d.cliente_id ? await db('clientes').where({ id: d.cliente_id }).first() : null,
      tarefas: await db('tarefas').where({ demanda_id: d.id }).orderBy('id'),
      registros: await db('registros').where({ demanda_id: d.id }).orderBy('id'),
    });
  }));

  app.post('/api/estudio/clientes', auth, h(async (req, res) => {
    const { id, nome, segmento, marca } = req.body || {};
    if (!String(nome || '').trim()) return res.status(400).json({ erro: 'Informe o nome do cliente.' });
    const row = { nome: String(nome).trim().slice(0, 160), segmento: String(segmento || '').slice(0, 160), marca: String(marca || '').slice(0, 8000) };
    let novoId = Number(id) || null;
    if (novoId) await db('clientes').where({ id: novoId }).update(row);
    else { const ins = await db('clientes').insert(row).returning('id'); novoId = typeof ins[0] === 'object' ? ins[0].id : ins[0]; }
    res.json({ ok: true, id: novoId });
  }));

  app.post('/api/estudio/demandas', auth, h(async (req, res) => {
    const { cliente_id, titulo, briefing, prazo } = req.body || {};
    if (!String(titulo || '').trim() || String(briefing || '').trim().length < 15) return res.status(400).json({ erro: 'Informe um título e um briefing com pelo menos uma frase.' });
    const ins = await db('demandas').insert({
      cliente_id: cliente_id ? Number(cliente_id) : null, titulo: String(titulo).trim().slice(0, 200),
      briefing: String(briefing).slice(0, 12000), prazo: String(prazo || '').slice(0, 60), etapa: 'planejamento',
    }, ['id']);
    const id = typeof ins[0] === 'object' ? ins[0].id : ins[0];
    await db('registros').insert({ demanda_id: id, agente: 'ceo', texto: 'CEO enviou o briefing' });
    await evento('estudio', `Nova demanda no estúdio: ${String(titulo).trim()}`);
    acionar(req);
    res.json({ ok: true, id });
  }));

  app.post('/api/estudio/demandas/:id/decidir', auth, h(async (req, res) => {
    try {
      await motor.decidirCeo(Number(req.params.id), req.body?.acao === 'aprovar' ? 'aprovar' : 'ajustar', req.body?.comentario, req.user.email);
      if (req.body?.acao !== 'aprovar') acionar(req);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ erro: e.message }); }
  }));

  app.post('/api/estudio/demandas/:id/retomar', auth, h(async (req, res) => {
    const d = await db('demandas').where({ id: Number(req.params.id) }).first();
    if (!d || d.etapa !== 'erro') return res.status(400).json({ erro: 'Esta demanda não está parada.' });
    const etapa = String(d.erro || '').split(':')[0];
    await db('registros').where({ demanda_id: d.id }).andWhere('texto', 'like', 'Falha%').update({ texto: db.raw("replace(texto, 'Falha', 'Erro anterior')") });
    await db('demandas').where({ id: d.id }).update({ etapa: motor.ETAPAS_ATIVAS.includes(etapa) ? etapa : 'planejamento', erro: null, trabalhando_ate: 0 });
    acionar(req);
    res.json({ ok: true });
  }));
};
