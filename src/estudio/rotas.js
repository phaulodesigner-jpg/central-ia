// Rotas do PhauloDesign Studio IA.
const crypto = require('crypto');
const { waitUntil } = require('@vercel/functions');
const chat = require('./chat');
const render = require('./render');
const anexos = require('./anexos');
const express = require('express');
const { db, evento, webhookToken, getConfig, setConfig } = require('../db');
const { AGENTES, POR_ID } = require('./agentes');
const motor = require('./motor');

const tokenTrabalho = () => crypto.createHash('sha256').update('estudio:' + webhookToken()).digest('hex');

// Dispara o trabalhador em segundo plano. Se ainda houver trabalho ao terminar, ele se chama de novo,
// então a equipe continua trabalhando mesmo com o painel fechado.
function acionar(req) {
  const base = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
  waitUntil(fetch(`${base}/api/estudio/trabalhar`, { method: 'POST', headers: { 'x-estudio': tokenTrabalho() } }).catch(() => {}));
}

// Equipe 24h: um agendador dentro do próprio banco (pg_cron do Supabase) chama o trabalhador a cada minuto.
// Assim nenhuma demanda fica parada, mesmo sem ninguém com o painel aberto.
let pulso = { estado: 'desconhecido' };
async function garantirPulso(req) {
  if (pulso.estado === 'ativo' || pulso.estado === 'configurando') return;
  if (db.client.config.client !== 'pg') { pulso = { estado: 'indisponivel', motivo: 'banco local' }; return; }
  const dominio = process.env.VERCEL_PROJECT_PRODUCTION_URL || req.get('host');
  const url = `${process.env.BASE_URL || 'https://' + dominio}/api/estudio/trabalhar`;
  pulso = { estado: 'configurando' };
  try {
    const salvo = await getConfig('pulso');
    let atual = salvo; try { if (typeof salvo === 'string') atual = JSON.parse(salvo); } catch {}
    if (atual?.url !== url || atual?.versao !== 1) {
      await db.raw('create extension if not exists pg_cron');
      await db.raw('create extension if not exists pg_net');
      const existe = await db.raw("select 1 from cron.job where jobname = 'estudio-pulso'");
      if ((existe.rows || []).length) await db.raw("select cron.unschedule('estudio-pulso')");
      const cabecalhos = JSON.stringify({ 'x-estudio': tokenTrabalho(), 'Content-Type': 'application/json' }).replace(/'/g, "''");
      const comando = `select net.http_post(url := '${url.replace(/'/g, "''")}', headers := '${cabecalhos}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 5000)`;
      await db.raw('select cron.schedule(?, ?, ?)', ['estudio-pulso', '* * * * *', comando]);
      await setConfig('pulso', JSON.stringify({ url, versao: 1, em: new Date().toISOString() }));
    }
    pulso = { estado: 'ativo' };
  } catch (e) {
    console.error('pulso 24h:', e.message);
    pulso = { estado: 'erro', motivo: e.message.slice(0, 200) };
  }
}

let migrouVersoes = false;

module.exports = function rotas(app, { auth, h }) {
  app.post('/api/estudio/trabalhar', h(async (req, res) => {
    if (req.get('x-estudio') !== tokenTrabalho()) return res.sendStatus(401);
    const r = await motor.trabalhar(Number(process.env.ESTUDIO_LIMITE_MS) || 120000);
    if (r.pendentes > 0 && r.feitas > 0 && pulso.estado !== 'ativo') acionar(req);
    res.json(r);
  }));

  app.get('/api/estudio', auth, h(async (req, res) => {
    garantirPulso(req).catch(() => {});
    if (!migrouVersoes) { migrouVersoes = true; await motor.migrarVersoes().catch(e => { migrouVersoes = false; console.error('versões:', e); }); }
    const demandas = await db('demandas').leftJoin('clientes', 'clientes.id', 'demandas.cliente_id')
      .select('demandas.id', 'demandas.titulo', 'demandas.etapa', 'demandas.versao_atual', 'demandas.prazo', 'demandas.rodada', 'demandas.erro', 'demandas.trabalhando_ate', 'demandas.criado_em', 'demandas.atualizado_em', 'clientes.nome as cliente')
      .orderBy('demandas.id', 'desc').limit(100);
    const ativas = demandas.filter(d => motor.ETAPAS_ATIVAS.includes(d.etapa));
    // Quem está trabalhando agora: agentes das etapas em andamento.
    const ocupados = {};
    for (const d of ativas) {
      const quem = { planejamento: ['diretor_geral', 'gerente_projetos'], estrategia: [], conceito: ['diretor_criativo'], execucao: [], revisao: [], auditoria: ['auditor'], producao: ['diretor_arte', 'designer', 'motion', 'diretor_audiovisual'] }[d.etapa];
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
        aguardando: demandas.filter(d => ['aprovacao', 'decisao', 'revisao_final'].includes(d.etapa)).length,
        prontos: demandas.filter(d => d.etapa === 'pronto_envio').length,
        entregues: demandas.filter(d => d.etapa === 'entregue').length,
        agentes_ativos: Object.keys(ocupados).length,
      },
      pulso: pulso.estado,
    });
  }));

  app.get('/api/estudio/demandas/:id', auth, h(async (req, res) => {
    const d = await db('demandas').where({ id: Number(req.params.id) }).first();
    if (!d) return res.status(404).json({ erro: 'Demanda não encontrada.' });
    res.json({
      demanda: { ...d, plano: d.plano ? JSON.parse(d.plano) : null, auditoria: d.auditoria ? JSON.parse(d.auditoria) : null, pecas: d.pecas ? JSON.parse(d.pecas) : null },
      cliente: d.cliente_id ? await db('clientes').where({ id: d.cliente_id }).first() : null,
      tarefas: await db('tarefas').where({ demanda_id: d.id }).orderBy('id'),
      registros: await db('registros').where({ demanda_id: d.id }).orderBy('id'),
      bloqueios: d.etapa === 'decisao' ? await anexos.bloqueios(d) : [],
      versoes: (await db('versoes').where({ demanda_id: d.id }).orderBy('numero', 'desc')).map(v => ({ ...v, pecas: v.pecas ? JSON.parse(v.pecas) : null, checklist: v.checklist ? JSON.parse(v.checklist) : [] })),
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
      ...(Number(req.body.aguardar_anexos) > 0 ? { trabalhando_ate: Date.now() + 60000 } : {}),
    }, ['id']);
    const id = typeof ins[0] === 'object' ? ins[0].id : ins[0];
    await db('registros').insert({ demanda_id: id, agente: 'ceo', texto: 'CEO enviou o briefing' });
    await evento('estudio', `Nova demanda no estúdio: ${String(titulo).trim()}`);
    acionar(req);
    res.json({ ok: true, id });
  }));

  // Gera (ou refaz) as peças finais de uma demanda já auditada, sem mudar a etapa.
  // Refaz o material como uma nova versão (a versão anterior fica guardada). Com motivo, é um ajuste pontual.
  app.post('/api/estudio/demandas/:id/pecas', auth, h(async (req, res) => {
    const d = await db('demandas').where({ id: Number(req.params.id) }).first();
    if (!d) return res.status(404).json({ erro: 'Demanda não encontrada.' });
    if (!motor.ETAPAS_MATERIAL.includes(d.etapa)) return res.status(409).json({ erro: 'O material é produzido depois da sua aprovação do plano.' });
    const motivo = String(req.body?.motivo || '').trim().slice(0, 1500);
    await db('demandas').where({ id: d.id }).update({ etapa: 'producao', ajuste_material: motivo || null, ajuste_por: null, pecas_rascunho: null, falhas_voz: 0, trabalhando_ate: 0, atualizado_em: db.fn.now() });
    await db('registros').insert({ demanda_id: d.id, agente: 'ceo', texto: motivo ? `CEO pediu nova versão: ${motivo.slice(0, 300)}` : 'CEO pediu para refazer o material (nova versão)' });
    acionar(req);
    res.json({ ok: true });
  }));

  // Revisão final dos arquivos e registro do envio ao cliente.
  app.post('/api/estudio/demandas/:id/arquivos', auth, h(async (req, res) => {
    const acao = req.body?.acao === 'aprovar' ? 'aprovar' : 'ajustar';
    try { await motor.decidirArquivos(Number(req.params.id), acao, req.body?.comentario, req.user?.email); }
    catch (e) { return res.status(400).json({ erro: e.message }); }
    if (acao === 'ajustar') acionar(req);
    res.json({ ok: true });
  }));
  app.post('/api/estudio/demandas/:id/entregar', auth, h(async (req, res) => {
    try { await motor.marcarEntregue(Number(req.params.id), req.body?.obs, req.user?.email); }
    catch (e) { return res.status(400).json({ erro: e.message }); }
    res.json({ ok: true });
  }));

  // Apagar: demanda (com tudo o que a equipe produziu), cliente e mensagens do chat.
  app.delete('/api/estudio/demandas/:id', auth, h(async (req, res) => {
    const id = Number(req.params.id);
    const d = await db('demandas').where({ id }).first();
    if (!d) return res.sendStatus(404);
    for (const a of await db('anexos').where({ demanda_id: id }).select('id')) await anexos.remover(a.id);
    await db('tarefas').where({ demanda_id: id }).del();
    await db('registros').where({ demanda_id: id }).del();
    await db('midias').where({ demanda_id: id }).del();
    for (const r of await db('renders').where({ demanda_id: id })) await anexos.removerCaminho(r.caminho);
    await db('renders').where({ demanda_id: id }).del();
    await db('aprovacoes').where({ area: 'estudio', status: 'pendente' }).andWhere('payload', 'like', `%"demanda_id":${id}}%`).del();
    await db('demandas').where({ id }).del();
    await evento('estudio', `Demanda apagada: ${d.titulo}`);
    res.json({ ok: true });
  }));
  app.delete('/api/estudio/clientes/:id', auth, h(async (req, res) => {
    const id = Number(req.params.id);
    const c = await db('clientes').where({ id }).first();
    if (!c) return res.sendStatus(404);
    for (const a of await db('anexos').where({ cliente_id: id }).select('id')) await anexos.remover(a.id);
    await db('demandas').where({ cliente_id: id }).update({ cliente_id: null }); // as demandas continuam, sem cliente
    await db('clientes').where({ id }).del();
    res.json({ ok: true });
  }));
  app.delete('/api/estudio/chat/:id', auth, h(async (req, res) => {
    await db('chat').where({ id: Number(req.params.id) }).del();
    res.json({ ok: true });
  }));
  app.delete('/api/estudio/chat', auth, h(async (_req, res) => {
    await db('chat').del();
    res.json({ ok: true });
  }));

  // Referências (imagem, PDF e vídeo).
  app.get('/api/estudio/anexos', auth, h(async (req, res) => {
    const f = req.query.cliente_id ? { cliente_id: Number(req.query.cliente_id) } : req.query.demanda_id ? { demanda_id: Number(req.query.demanda_id) } : null;
    if (!f) return res.status(400).json({ erro: 'Informe o cliente ou a demanda.' });
    res.json({ anexos: await anexos.listar(f), modo: anexos.modo() });
  }));
  app.post('/api/estudio/anexos', auth, h(async (req, res) => {
    const { cliente_id, demanda_id, nome, mime, tamanho } = req.body || {};
    res.json(await anexos.criar({ cliente_id, demanda_id, nome, mime, tamanho: Number(tamanho) }));
  }));
  app.put('/api/estudio/anexos/:id/conteudo', auth, express.raw({ type: () => true, limit: anexos.LIMITE_BANCO }), h(async (req, res) => {
    await anexos.salvarNoBanco(Number(req.params.id), req.body);
    res.json({ ok: true });
  }));
  app.post('/api/estudio/anexos/:id/concluir', auth, h(async (req, res) => {
    const id = Number(req.params.id);
    await db('anexos').where({ id, status: 'enviando' }).update({ status: 'analisando' });
    waitUntil(anexos.analisar(id).then(() => acionar(req)).catch(e => console.error('anexo:', e)));
    res.json({ ok: true });
  }));
  // Decisões do CEO quando a equipe pausa: entrega sem parecer/no limite de versões e referência sem análise.
  app.post('/api/estudio/tarefas/:id/decidir', auth, h(async (req, res) => {
    const acao = req.body?.acao === 'aprovar' ? 'aprovar' : 'refazer';
    const d = await motor.decidirTarefa(Number(req.params.id), acao, req.body?.comentario, req.user?.email);
    acionar(req);
    res.json({ ok: true, etapa: d?.etapa });
  }));
  app.post('/api/estudio/anexos/:id/liberar', auth, h(async (req, res) => {
    await anexos.liberar(Number(req.params.id), req.user?.email);
    acionar(req);
    res.json({ ok: true });
  }));
  app.post('/api/estudio/anexos/:id/reanalisar', auth, h(async (req, res) => {
    waitUntil(anexos.analisar(Number(req.params.id)).catch(e => console.error('anexo:', e)));
    res.json({ ok: true });
  }));
  app.get('/api/estudio/anexos/:id/arquivo', auth, h(async (req, res) => {
    const a = await db('anexos').where({ id: Number(req.params.id) }).first();
    if (!a) return res.sendStatus(404);
    const link = await anexos.linkTemporario(a);
    if (link) return res.redirect(link);
    const buf = await anexos.bytes(a);
    if (!buf) return res.sendStatus(404);
    res.set('Content-Type', a.mime).set('Content-Disposition', `inline; filename="${encodeURIComponent(a.nome)}"`).send(buf);
  }));
  app.delete('/api/estudio/anexos/:id', auth, h(async (req, res) => {
    await anexos.remover(Number(req.params.id));
    res.json({ ok: true });
  }));

  // Chat da equipe.
  app.get('/api/estudio/chat', auth, h(async (req, res) => {
    await db('chat').where({ pendente: true }).andWhere('criado_em', '<', new Date(Date.now() - 4 * 60000))
      .update({ pendente: false, texto: 'Não consegui responder a tempo. Marque de novo.' });
    const desde = Number(req.query.desde) || 0;
    const q = db('chat').orderBy('id', 'desc').limit(150);
    if (desde) q.where('id', '>', desde);
    const pend = (await db('chat').where({ pendente: true }).select('id')).map(r => r.id);
    res.json({ mensagens: (await q).reverse(), pendentes: pend, agentes: chat.listaMencoes() });
  }));
  app.post('/api/estudio/chat', auth, h(async (req, res) => {
    const r = await chat.enviar(req.body?.texto);
    if (r.pendentes.length) waitUntil(chat.responder(r.pendentes, () => acionar(req)).catch(e => console.error('chat:', e)));
    res.json({ ok: true, id: r.id, respondendo: r.pendentes.map(p => p.ag) });
  }));

  // ---------- Motion profissional (Remotion no GitHub Actions) ----------
  // Chamadas do fluxo do GitHub: identificação pelo token OIDC do GitHub e, depois, pelo token do pedido.
  app.get('/api/render/fila', h(async (req, res) => {
    if (!(await render.verificarGithub(req))) return res.status(401).json({ erro: 'não autorizado' });
    res.status((await render.temFila()) ? 200 : 204).end();
  }));
  app.post('/api/render/proximo', h(async (req, res) => {
    if (!(await render.verificarGithub(req))) return res.status(401).json({ erro: 'não autorizado' });
    const r = await render.proximo().catch(e => ({ falha: e.message }));
    if (!r) return res.status(204).end();
    if (r.falha) return res.status(500).json({ erro: r.falha });
    res.json({ id: r.id, token: r.token, demanda_id: r.demanda_id, versao: r.versao, props: r.props });
  }));
  app.get('/api/render/:id/narracao', h(async (req, res) => {
    const r = await render.porToken(req.params.id, req.query.t);
    if (!r) return res.status(401).end();
    const m = await render.narracao(r);
    if (!m) return res.status(404).end();
    res.set('Content-Type', m.mime || 'audio/wav').send(Buffer.from(m.dados, 'base64'));
  }));
  app.post('/api/render/:id/envio', h(async (req, res) => {
    const r = await render.porToken(req.params.id, req.query.t);
    if (!r || r.status !== 'renderizando') return res.status(401).end();
    res.json({ url: await anexos.urlEnvio(render.caminhoDe(r)) });
  }));
  app.post('/api/render/:id/concluir', h(async (req, res) => {
    const r = await render.porToken(req.params.id, req.query.t);
    if (!r || r.status !== 'renderizando') return res.status(401).end();
    const b = req.body || {};
    await render.concluir(r, { ok: !!b.ok, erro: b.erro, duracao: Number(b.duracao) || null, tamanho: Number(b.tamanho) || null });
    if (b.ok) await require('./motor').registrar(r.demanda_id, 'motion', `Renderizou o motion profissional da versão ${r.versao || 1} (MP4 1080×1920)`);
    res.json({ ok: true });
  }));
  // Painel: situação do MP4 e novo pedido.
  app.get('/api/estudio/demandas/:id/render', auth, h(async (req, res) => {
    res.json({ renders: await render.situacao(Number(req.params.id), Number(req.query.versao) || null) });
  }));
  app.post('/api/estudio/demandas/:id/render', auth, h(async (req, res) => {
    const d = await db('demandas').where({ id: Number(req.params.id) }).first();
    if (!d?.versao_atual) return res.status(409).json({ erro: 'Esta demanda ainda não tem uma versão do material.' });
    const v = await db('versoes').where({ demanda_id: d.id, numero: d.versao_atual }).first();
    const pec = v?.pecas ? JSON.parse(v.pecas) : d.pecas ? JSON.parse(d.pecas) : null;
    const n = require('./motions').motionsDe(pec).length;
    if (!n) return res.status(409).json({ erro: 'Esta versão não tem motion.' });
    const id = await render.solicitar(d.id, d.versao_atual, n);
    res.json({ ok: true, id, renders: await render.situacao(d.id, d.versao_atual) });
  }));

  // Narração do motion (WAV).
  app.get('/api/estudio/demandas/:id/narracao', auth, h(async (req, res) => {
    const id = Number(req.params.id);
    const d = await db('demandas').where({ id }).first();
    const numero = Number(req.query.versao) || d?.versao_atual;
    const v = numero ? await db('versoes').where({ demanda_id: id, numero }).first() : null;
    const m = (v?.narracao_id && await db('midias').where({ id: v.narracao_id }).first())
      || (!v && await db('midias').where({ demanda_id: id, tipo: 'narracao' }).orderBy('id', 'desc').first());
    if (!m) return res.status(404).json({ erro: 'Esta demanda ainda não tem narração.' });
    res.set('Content-Type', m.mime || 'audio/wav').set('Cache-Control', 'private, max-age=300').send(Buffer.from(m.dados, 'base64'));
  }));

  // Gera a narração de novo (por exemplo, depois que o limite diário gratuito da voz renovar).
  app.post('/api/estudio/demandas/:id/narracao', auth, h(async (req, res) => {
    const d = await db('demandas').where({ id: Number(req.params.id) }).first();
    if (!d?.pecas) return res.status(409).json({ erro: 'Gere as peças antes da narração.' });
    const pec = JSON.parse(d.pecas);
    try {
      const ns = await motor.gerarNarracao(d, pec, d.versao_atual || null);
      if (ns?.length) {
        pec.narracoes = ns.map(n => n && { id: n.id, duracao: Math.round(n.duracao * 10) / 10, marcas: n.marcas || null });
        pec.narracao = { ok: true, duracao: pec.narracoes[0]?.duracao || 0 };
      } else pec.narracao = { ok: false, erro: 'sem roteiro para narrar' };
      if (ns?.length && d.versao_atual) {
        await db('versoes').where({ demanda_id: d.id, numero: d.versao_atual }).update({ narracao_id: ns[0]?.id || null, pecas: JSON.stringify(pec) });
        await render.solicitar(d.id, d.versao_atual, ns.length);
      }
    } catch (e) { pec.narracao = { ok: false, erro: e.message }; }
    await db('demandas').where({ id: d.id }).update({ pecas: JSON.stringify(pec) });
    if (!pec.narracao.ok) return res.status(502).json({ erro: pec.narracao.erro });
    res.json({ ok: true, narracao: pec.narracao });
  }));

  // Projetos finalizados: material pronto para baixar e enviar ao cliente.
  app.get('/api/estudio/projetos', auth, h(async (req, res) => {
    const ds = await db('demandas').leftJoin('clientes', 'clientes.id', 'demandas.cliente_id')
      .whereIn('demandas.etapa', ['producao', ...motor.ETAPAS_MATERIAL])
      .select('demandas.id', 'demandas.titulo', 'demandas.etapa', 'demandas.pecas', 'demandas.versao_atual', 'demandas.entregue_em', 'demandas.entregue_por', 'demandas.atualizado_em', 'clientes.nome as cliente')
      .orderBy('demandas.atualizado_em', 'desc').limit(200);
    res.json({ projetos: ds.map(d => {
      let p = null; try { p = d.pecas ? JSON.parse(d.pecas) : null; } catch {}
      return { id: d.id, titulo: d.titulo, cliente: d.cliente, etapa: d.etapa, atualizado_em: d.atualizado_em, versao: d.versao_atual, entregue_em: d.entregue_em, entregue_por: d.entregue_por,
        artes: p ? p.artes.reduce((n, a) => n + a.slides.length, 0) : 0, motion: !!p?.vinheta?.cenas?.length, narracao: p?.narracao || null };
    }) });
  }));

  app.post('/api/estudio/demandas/:id/decidir', auth, h(async (req, res) => {
    try {
      await motor.decidirCeo(Number(req.params.id), req.body?.acao === 'aprovar' ? 'aprovar' : 'ajustar', req.body?.comentario, req.user.email);
      acionar(req);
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
