// Chat da equipe: você conversa com os agentes e marca quem deve responder com @.
const { db } = require('../db');
const { AGENTES, POR_ID } = require('./agentes');
const { chamar } = require('./ia');

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const apelido = ag => norm(ag.nome).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const APELIDOS = Object.fromEntries(AGENTES.map(a => [apelido(a), a.id]));
// Atalhos comuns além do nome completo.
Object.assign(APELIDOS, { diretor: 'diretor_geral', gerente: 'gerente_projetos', copy: 'copywriter', designer: 'designer', motion: 'motion', trafego: 'gestor_trafego', sdr: 'sdr_comercial', seo: 'seo', auditor: 'auditor' });
for (const a of AGENTES) APELIDOS[a.id.replace(/_/g, '-')] ||= a.id;

const MAX_MENCOES = 3;

// @all, @todos, @time e @equipe chamam a liderança; sem @, o Gerente de Projetos responde.
const GRUPO = /@(all|todos|time|equipe|geral|galera|pessoal)\b/i;
const LIDERANCA = ['diretor_geral', 'gerente_projetos', 'diretor_criativo'];

function mencoes(texto) {
  if (GRUPO.test(norm(texto))) return LIDERANCA;
  const ids = [];
  for (const m of norm(texto).matchAll(/@([a-z0-9][a-z0-9-]*)/g)) {
    const id = APELIDOS[m[1]] || APELIDOS[m[1].replace(/-+$/, '')];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, MAX_MENCOES);
}

async function enviar(texto, autor = 'ceo') {
  const t = String(texto || '').trim().slice(0, 4000);
  if (!t) throw Object.assign(new Error('Escreva uma mensagem.'), { status: 400 });
  const [ins] = await db('chat').insert({ autor, texto: t }).returning('id');
  const id = typeof ins === 'object' ? ins.id : ins;
  let quem = autor === 'ceo' ? mencoes(t) : [];
  if (autor === 'ceo' && !quem.length) quem = ['gerente_projetos'];
  const pendentes = [];
  for (const ag of quem) {
    const [p] = await db('chat').insert({ autor: ag, texto: '', pendente: true, responde_a: id }).returning('id');
    pendentes.push({ id: typeof p === 'object' ? p.id : p, ag });
  }
  return { id, pendentes };
}

async function contextoEquipe() {
  const ds = await db('demandas').leftJoin('clientes', 'clientes.id', 'demandas.cliente_id')
    .select('demandas.id', 'demandas.titulo', 'demandas.etapa', 'clientes.nome as cliente').orderBy('demandas.id', 'desc').limit(12);
  return ds.length ? ds.map(d => `#${d.id} ${d.titulo} (${d.cliente || 'sem cliente'}) — etapa: ${d.etapa}`).join('\n') : 'Nenhuma demanda no momento.';
}

// Busca o trabalho de uma demanda citada como #número, para o agente responder com base nele.
async function contextoDemanda(texto) {
  const m = /#(\d+)/.exec(texto); if (!m) return '';
  const d = await db('demandas').where({ id: Number(m[1]) }).first(); if (!d) return '';
  const ts = await db('tarefas').where({ demanda_id: d.id });
  const corte = (s, n) => String(s || '').slice(0, n);
  let mat = '';
  try { const p = d.pecas ? JSON.parse(d.pecas) : null; if (p?.vinheta?.cenas?.length) mat = `\nMOTION ATUAL (texto na tela → narração):\n${p.vinheta.cenas.map((c, i) => `${i + 1}. "${c.texto}" → "${c.narracao}"`).join('\n')}\nArtes: ${p.artes.map(a => a.nome).join(', ')}`; } catch {}
  return `\n\nDETALHES DA DEMANDA #${d.id} (etapa: ${d.etapa})${mat} — ${d.titulo}\nBriefing: ${corte(d.briefing, 1500)}\nConceito: ${corte(d.conceito, 1500)}\n${ts.map(t => `• ${POR_ID[t.agente]?.nome}: ${corte(t.saida, 1200)}`).join('\n')}`;
}

const SCHEMA_CHAT = {
  type: 'object', additionalProperties: false, required: ['resposta', 'acao', 'demanda_id', 'instrucao'],
  properties: {
    resposta: { type: 'string', description: 'sua resposta ao CEO, até 120 palavras' },
    acao: { type: 'string', enum: ['nenhuma', 'refazer_material', 'ajustar_entregas'], description: 'refazer_material: refazer as artes, o motion, a narração ou a legenda de uma demanda já entregue. ajustar_entregas: refazer os textos e entregas da equipe (copy, roteiro, estratégia). nenhuma: só responder.' },
    demanda_id: { type: 'integer', description: 'número da demanda da ação; 0 se nenhuma' },
    instrucao: { type: 'string', description: 'o que exatamente deve ser corrigido, nas palavras do CEO, de forma clara; vazio se nenhuma' },
  },
};

// Executa de verdade o que o CEO pediu no chat.
async function executar(r, ag) {
  if (!r || r.acao === 'nenhuma' || !r.demanda_id || !String(r.instrucao || '').trim()) return null;
  const d = await db('demandas').where({ id: r.demanda_id }).first();
  if (!d) return `Não encontrei a demanda #${r.demanda_id}.`;
  const instr = String(r.instrucao).trim().slice(0, 1500);
  if (r.acao === 'refazer_material') {
    if (!['revisao_final', 'pronto_envio', 'entregue', 'producao'].includes(d.etapa)) return `A #${d.id} ainda não tem material final (etapa: ${d.etapa}). Aprove a entrega primeiro.`;
    await db('demandas').where({ id: d.id }).update({ ajuste_material: instr, ajuste_por: ag, etapa: 'producao', pecas_rascunho: null, falhas_voz: 0, trabalhando_ate: 0, atualizado_em: db.fn.now() });
    await db('registros').insert({ demanda_id: d.id, agente: 'ceo', texto: `CEO pediu no chat para refazer o material: ${instr.slice(0, 300)}` });
    return 'acionado';
  }
  if (r.acao === 'ajustar_entregas') {
    if (!['aprovacao', 'entregue'].includes(d.etapa)) return `A #${d.id} ainda está em produção (etapa: ${d.etapa}); o ajuste entra quando ela chegar para aprovação.`;
    await db('aprovacoes').where({ status: 'pendente', tipo: 'estudio' }).andWhere('payload', 'like', `%"demanda_id":${d.id}}%`).update({ status: 'recusado', decidido_por: 'CEO (chat)', decidido_em: db.fn.now() });
    await db('tarefas').where({ demanda_id: d.id }).update({ status: 'ajuste', comentario: `Pedido do CEO: ${instr}`, versao: 1 });
    await db('demandas').where({ id: d.id }).update({ etapa: 'execucao', feedback_ceo: instr, rodada: 0, trabalhando_ate: 0, atualizado_em: db.fn.now() });
    await db('registros').insert({ demanda_id: d.id, agente: 'ceo', texto: `CEO pediu ajustes no chat: ${instr.slice(0, 300)}` });
    return 'acionado';
  }
  return null;
}

async function responder(pendentes, acionar = () => {}) {
  const { personaSistema } = require('./motor');
  for (const { id, ag } of pendentes) {
    const agente = POR_ID[ag];
    try {
      const msg = await db('chat').where({ id }).first();
      const origem = await db('chat').where({ id: msg.responde_a }).first();
      const historico = (await db('chat').where('id', '<', id).andWhere('pendente', false).orderBy('id', 'desc').limit(20)).reverse();
      const conversa = historico.map(h => `${h.autor === 'ceo' ? 'CEO' : POR_ID[h.autor]?.nome || h.autor}: ${h.texto}`).join('\n');
      const podeAgir = pendentes[0].id === id; // com @todos, só o primeiro executa a ação
      const r = await chamar({
        system: personaSistema(agente) + `\nVocê está no chat interno da equipe. Responda ao CEO como colega de trabalho: curto (até 120 palavras), direto e útil, em português do Brasil, sem se apresentar. Se a pergunta for de outra área, diga qual colega deve ajudar, citando-o com @.
REGRAS DE HONESTIDADE (obrigatórias):
- Você não edita arquivos fora do sistema. As únicas ações reais são as do campo "acao": refazer o material final (artes, motion, narração, legenda) ou refazer as entregas da equipe.
- Quando o CEO pedir uma correção numa demanda, escolha a ação certa, informe o número da demanda e escreva a instrução clara. Na resposta, diga que acionou a refação e que vai avisar aqui no chat quando ficar pronto.
- Nunca diga que algo já foi corrigido, exportado ou finalizado se você não executou a ação agora. Nunca invente prazos.
- Se não souber de qual demanda o CEO fala, pergunte o número (#).${podeAgir ? '' : '\n- Outro colega já cuida da ação desta mensagem: use acao "nenhuma".'}`,
        user: `DEMANDAS DA AGÊNCIA:\n${await contextoEquipe()}${await contextoDemanda(origem.texto + ' ' + historico.slice(-6).map(h => h.texto).join(' '))}\n\nCONVERSA RECENTE:\n${conversa}\n\nMENSAGEM DO CEO PARA VOCÊ:\n${origem.texto}`,
        schema: SCHEMA_CHAT, max_tokens: 1500, effort: 'low',
      });
      let txt = String(r.resposta || '').trim();
      const res = podeAgir ? await executar(r, ag) : null;
      if (res === 'acionado') { txt += `\n\n✅ Ação executada: ${r.acao === 'refazer_material' ? 'o material final' : 'as entregas'} da #${r.demanda_id} ${r.acao === 'refazer_material' ? 'está sendo refeito' : 'voltaram para a equipe'}. Aviso aqui quando terminar.`; acionar(); }
      else if (res) txt += `\n\n⚠️ ${res}`;
      await db('chat').where({ id }).update({ texto: txt.slice(0, 4000), pendente: false });
    } catch (e) {
      await db('chat').where({ id }).update({ texto: `Não consegui responder agora (${e.message}). Tente de novo em instantes.`, pendente: false });
    }
  }
}

const listaMencoes = () => [{ id: 'todos', nome: 'Todos', depto: 'Diretor Geral, Gerente de Projetos e Diretor Criativo', apelido: 'todos' }, ...AGENTES.map(a => ({ id: a.id, nome: a.nome, depto: a.depto, apelido: apelido(a) }))];

module.exports = { enviar, responder, mencoes, listaMencoes };
