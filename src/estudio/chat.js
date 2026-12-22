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
  return `\n\nDETALHES DA DEMANDA #${d.id} — ${d.titulo}\nBriefing: ${corte(d.briefing, 1500)}\nConceito: ${corte(d.conceito, 1500)}\n${ts.map(t => `• ${POR_ID[t.agente]?.nome}: ${corte(t.saida, 1200)}`).join('\n')}`;
}

async function responder(pendentes) {
  const { personaSistema } = require('./motor');
  for (const { id, ag } of pendentes) {
    const agente = POR_ID[ag];
    try {
      const msg = await db('chat').where({ id }).first();
      const origem = await db('chat').where({ id: msg.responde_a }).first();
      const historico = (await db('chat').where('id', '<', id).andWhere('pendente', false).orderBy('id', 'desc').limit(20)).reverse();
      const conversa = historico.map(h => `${h.autor === 'ceo' ? 'CEO' : POR_ID[h.autor]?.nome || h.autor}: ${h.texto}`).join('\n');
      const txt = await chamar({
        system: personaSistema(agente) + `\nVocê está no chat interno da equipe. Responda ao CEO como colega de trabalho: curto (até 120 palavras), direto e útil, em português do Brasil, sem se apresentar. Se a pergunta for de outra área, diga qual colega deve ajudar, citando-o com @.`,
        user: `DEMANDAS DA AGÊNCIA:\n${await contextoEquipe()}${await contextoDemanda(origem.texto)}\n\nCONVERSA RECENTE:\n${conversa}\n\nMENSAGEM DO CEO PARA VOCÊ:\n${origem.texto}`,
        max_tokens: 1200, effort: 'low',
      });
      await db('chat').where({ id }).update({ texto: txt.slice(0, 4000), pendente: false });
    } catch (e) {
      await db('chat').where({ id }).update({ texto: `Não consegui responder agora (${e.message}). Tente de novo em instantes.`, pendente: false });
    }
  }
}

const listaMencoes = () => [{ id: 'todos', nome: 'Todos', depto: 'Diretor Geral, Gerente de Projetos e Diretor Criativo', apelido: 'todos' }, ...AGENTES.map(a => ({ id: a.id, nome: a.nome, depto: a.depto, apelido: apelido(a) }))];

module.exports = { enviar, responder, mencoes, listaMencoes };
