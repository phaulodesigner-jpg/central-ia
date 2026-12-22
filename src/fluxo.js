// Fluxo de uma mensagem recebida: lead -> IA -> resposta -> qualificação -> agenda -> aprovação.
const { db, getConfig, evento, agenteAtivo } = require('./db');
const wa = require('./whatsapp');
const sdr = require('./sdr');
const agenda = require('./agenda');

const espera = ms => new Promise(r => setTimeout(r, ms));

async function salvarSaida(lead_id, texto, autor, tempo_ms) {
  let wa_id = null;
  const lead = await db('leads').where({ id: lead_id }).first();
  if (!lead.teste) { // simulações nunca chegam ao provedor de envio
    const r = await wa.enviarTexto(lead.telefone, texto);
    wa_id = r.id || null;
  }
  await db('mensagens').insert({ lead_id, direcao: 'saida', autor, texto, wa_id, tempo_ms: tempo_ms ?? null });
}

async function receber({ telefone, nome, texto, wa_id, simulado = false }) {
  if (wa_id && (await db('mensagens').where({ wa_id }).first())) return { duplicada: true };
  let lead = await db('leads').where({ telefone }).first();
  if (lead && !!lead.teste !== !!simulado) throw Object.assign(new Error('Conversa de teste e conversa real não se misturam.'), { status: 400 });
  if (!lead) {
    await db('leads').insert({ telefone, nome: nome || null, etapa: 'Novo', pontuacao: 0, teste: !!simulado });
    lead = await db('leads').where({ telefone }).first();
    if (!simulado) await evento('vendas', `Novo lead no WhatsApp: ${nome || telefone}`);
  }
  const t0 = Date.now();
  const ins = await db('mensagens').insert({ lead_id: lead.id, direcao: 'entrada', autor: 'lead', texto, wa_id: wa_id || null }, ['id']);
  const msg_id = typeof ins[0] === 'object' ? ins[0].id : ins[0];
  if (!simulado) wa.marcarLida(wa_id);
  return { lead_id: lead.id, msg_id, t0 };
}

// Responde ao lead. Agrupa mensagens enviadas em sequência: só a última dispara a resposta.
async function responder({ lead_id, msg_id, t0 }) {
  await espera(Number(process.env.SDR_ESPERA_MS || 4000));
  const ultima = await db('mensagens').where({ lead_id, direcao: 'entrada' }).max('id as id').first();
  if (ultima && Number(ultima.id) !== Number(msg_id)) return { agrupada: true };

  let lead = await db('leads').where({ id: lead_id }).first();
  if (lead.ia_pausada) return { pausada: true };
  if (!(await agenteAtivo('SDR de IA'))) return { sdr_pausado: true };

  const historico = (await db('mensagens').where({ lead_id }).orderBy('id', 'desc').limit(40)).reverse();
  const horarios = (await agenteAtivo('Agendador')) ? await agenda.horariosLivres(6) : [];
  const a = agenda.agoraLocal();
  let j;
  try {
    j = await sdr.decidir({
      empresa: await getConfig('empresa'), lead, historico, horarios,
      agora: `${agenda.DIAS[a.dow]}, ${String(a.d).padStart(2, '0')}/${String(a.mo).padStart(2, '0')}/${a.y} ${String(a.h).padStart(2, '0')}:${String(a.mi).padStart(2, '0')}`,
    });
  } catch (e) {
    console.error('SDR:', e);
    await evento('vendas', `SDR de IA não conseguiu responder ${lead.nome || lead.telefone}: ${e.message}`);
    await db('aprovacoes').insert({ area: 'vendas', tipo: 'humano', titulo: `Responder ${lead.nome || lead.telefone}`, detalhe: `A IA falhou (${e.message}). Assuma a conversa.`, payload: JSON.stringify({ lead_id }) });
    return { erro: e.message };
  }

  const antes = lead.etapa;
  const L = j.lead || {};
  await db('leads').where({ id: lead_id }).update({
    nome: L.nome || lead.nome, empresa: L.empresa || lead.empresa, necessidade: L.necessidade || lead.necessidade, volume: L.volume || lead.volume,
    etapa: j.etapa, pontuacao: j.pontuacao, resumo: j.resumo, ia_pausada: !!j.precisa_humano, atualizado_em: db.fn.now(),
  });
  lead = await db('leads').where({ id: lead_id }).first();
  const quem = lead.empresa || lead.nome || lead.telefone;

  await salvarSaida(lead_id, j.resposta, 'ia', Date.now() - t0);
  if (lead.teste) return simulacao(lead_id, j); // teste: nada de eventos, agenda, aprovações ou envios
  if (historico.filter(m => m.direcao === 'saida').length === 0) await evento('vendas', `SDR de IA respondeu ${quem} em ${Math.round((Date.now() - t0) / 1000)} s`);

  if (j.etapa === 'Qualificado' && antes !== 'Qualificado' && antes !== 'Reunião marcada' && (await agenteAtivo('Qualificador')))
    await evento('vendas', `Qualificador marcou ${quem} como qualificado (${j.pontuacao} pontos)`);

  if (j.reuniao_inicio && (await agenteAtivo('Agendador')) && !(await db('reunioes').where({ lead_id, status: 'marcada' }).first())) {
    let ev = null;
    try {
      ev = await agenda.criarEvento({ inicio: j.reuniao_inicio, titulo: `Reunião com ${quem}`, descricao: `Lead do WhatsApp: ${lead.telefone}\n${j.resumo || ''}` });
    } catch (e) { await evento('vendas', `Agendador não conseguiu criar o evento no Google Agenda: ${e.message}`); }
    await db('reunioes').insert({ lead_id, inicio: j.reuniao_inicio, descricao: j.resumo, google_evento_id: ev?.id || null, link: ev?.link || null });
    await evento('vendas', `Agendador marcou reunião com ${quem}: ${agenda.rotulo(j.reuniao_inicio)}${ev ? ' (no Google Agenda)' : ''}`);
    if (j.proposta) await db('aprovacoes').insert({ area: 'vendas', tipo: 'proposta', titulo: `Proposta para ${quem}`, detalhe: j.proposta, payload: JSON.stringify({ lead_id, mensagem: j.proposta }) });
  }
  if (j.precisa_humano) {
    await db('aprovacoes').insert({ area: 'vendas', tipo: 'humano', titulo: `Assumir conversa com ${quem}`, detalhe: j.resumo || 'O lead precisa de atendimento humano.', payload: JSON.stringify({ lead_id }) });
    await evento('vendas', `SDR de IA pediu sua ajuda na conversa com ${quem}`);
  }
  return { ok: true, resposta: j.resposta };
}

// Resultado de uma simulação: o que aconteceria, sem tocar em agenda, aprovações, indicadores ou WhatsApp.
async function simulacao(lead_id, j) {
  if (j.reuniao_inicio && !(await db('reunioes').where({ lead_id }).whereIn('status', ['marcada', 'simulada']).first()))
    await db('reunioes').insert({ lead_id, inicio: j.reuniao_inicio, descricao: j.resumo, status: 'simulada' });
  return {
    ok: true, resposta: j.resposta, simulacao: true,
    aconteceria: [
      j.reuniao_inicio ? `Reunião seria marcada: ${agenda.rotulo(j.reuniao_inicio)} (nada foi criado na sua agenda)` : null,
      j.proposta ? 'Uma proposta iria para a sua aprovação' : null,
      j.precisa_humano ? 'A IA pediria que você assumisse a conversa' : null,
    ].filter(Boolean),
  };
}

async function decidirAprovacao(id, acao, usuario) {
  const ap = await db('aprovacoes').where({ id }).first();
  if (!ap || ap.status !== 'pendente') throw new Error('item não está pendente');
  const p = JSON.parse(ap.payload || '{}');
  if (ap.tipo === 'estudio') {
    if (acao !== 'aprovar') throw new Error('Para pedir ajustes, abra a entrega no Estúdio e descreva o que mudar.');
    return require('./estudio/motor').decidirCeo(p.demanda_id, 'aprovar', '', usuario);
  }
  if (acao === 'aprovar' && ap.tipo === 'proposta' && p.lead_id && p.mensagem) await salvarSaida(p.lead_id, p.mensagem, 'humano');
  if (acao === 'aprovar' && ap.tipo === 'humano' && p.lead_id) await db('leads').where({ id: p.lead_id }).update({ ia_pausada: true });
  await db('aprovacoes').where({ id }).update({ status: acao === 'aprovar' ? 'aprovado' : 'recusado', decidido_por: usuario, decidido_em: db.fn.now() });
  await evento(ap.area, `${usuario} ${acao === 'aprovar' ? 'aprovou' : 'recusou'}: ${ap.titulo}`);
}

// Você respondeu pelo app WhatsApp Business: registra e pausa a IA nessa conversa.
async function eco({ telefone, texto, wa_id }) {
  if (wa_id && (await db('mensagens').where({ wa_id }).first())) return;
  const lead = await db('leads').where({ telefone }).first();
  if (!lead) return;
  await db('mensagens').insert({ lead_id: lead.id, direcao: 'saida', autor: 'humano', texto, wa_id });
  if (!lead.ia_pausada) {
    await db('leads').where({ id: lead.id }).update({ ia_pausada: true });
    await evento('vendas', `Você assumiu pelo app a conversa com ${lead.empresa || lead.nome || lead.telefone}; a IA foi pausada nela`);
  }
}

module.exports = { eco, receber, responder, salvarSaida, decidirAprovacao };
