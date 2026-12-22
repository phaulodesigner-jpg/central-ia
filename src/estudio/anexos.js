// Referências (imagem, PDF e vídeo) de clientes e demandas.
// Em produção os arquivos vão direto do navegador para o Supabase Storage (até 50 MB);
// localmente, sem Supabase, ficam no próprio banco (até 4 MB).
const { db } = require('../db');
const llm = require('../llm');

const BUCKET = 'referencias';
const LIMITE_STORAGE = 50 * 1024 * 1024;
const LIMITE_BANCO = 4 * 1024 * 1024;
const LIMITE_ANALISE = 18 * 1024 * 1024; // envio direto à IA
const TIPOS = /^(image\/(png|jpe?g|webp|gif|heic|heif)|application\/pdf|video\/(mp4|quicktime|webm|mpeg|x-m4v|3gpp))$/;

const sbUrl = () => (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const sbChave = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
const modo = () => (sbUrl() && sbChave() ? 'storage' : 'banco');
function sbHeaders(extra = {}) {
  const k = sbChave();
  return { apikey: k, ...(k.startsWith('sb_') ? {} : { Authorization: `Bearer ${k}` }), ...extra };
}
async function sb(caminho, opcoes = {}) {
  const r = await fetch(`${sbUrl()}/storage/v1${caminho}`, { ...opcoes, headers: sbHeaders(opcoes.headers) });
  return r;
}

let bucketOk = false;
async function garantirBucket() {
  if (bucketOk) return;
  const r = await sb('/bucket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false, file_size_limit: LIMITE_STORAGE }) });
  if (!r.ok && r.status !== 409) {
    const t = await r.text();
    if (!/already exists|Duplicate/i.test(t)) throw new Error(`Supabase Storage: ${t.slice(0, 200)}`);
  }
  bucketOk = true;
}

const limpar = n => String(n || 'arquivo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').slice(-80);
const idDe = ins => (typeof ins[0] === 'object' ? ins[0].id : ins[0]);
const erro400 = m => Object.assign(new Error(m), { status: 400 });

async function criar({ cliente_id, demanda_id, nome, mime, tamanho }) {
  if (!cliente_id && !demanda_id) throw erro400('Referência sem cliente ou demanda.');
  if (!TIPOS.test(String(mime))) throw erro400('Envie imagem (PNG, JPG, WEBP), PDF ou vídeo (MP4, MOV, WEBM).');
  const limite = modo() === 'storage' ? LIMITE_STORAGE : LIMITE_BANCO;
  if (!(tamanho > 0) || tamanho > limite) throw erro400(`Cada arquivo pode ter até ${Math.round(limite / 1048576)} MB.`);
  const ins = await db('anexos').insert({
    cliente_id: cliente_id ? Number(cliente_id) : null, demanda_id: demanda_id ? Number(demanda_id) : null,
    nome: String(nome).slice(0, 200), mime, tamanho: Math.round(tamanho), status: 'enviando',
  }).returning('id');
  const id = idDe(ins);
  const caminho = `${cliente_id ? 'cliente-' + cliente_id : 'demanda-' + demanda_id}/${id}-${limpar(nome)}`;
  await db('anexos').where({ id }).update({ caminho });
  if (modo() === 'banco') return { id, upload: { url: `/api/estudio/anexos/${id}/conteudo`, metodo: 'PUT', formulario: false } };
  await garantirBucket();
  const r = await sb(`/object/upload/sign/${BUCKET}/${caminho}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.url) throw new Error(`Supabase Storage: ${j.message || j.error || r.status}`);
  return { id, upload: { url: `${sbUrl()}/storage/v1${j.url}`, metodo: 'PUT', formulario: true } };
}

async function salvarNoBanco(id, buf) {
  const a = await db('anexos').where({ id }).first();
  if (!a || modo() !== 'banco') throw erro400('Envio inválido.');
  if (buf.length > LIMITE_BANCO) throw erro400('Arquivo grande demais.');
  await db('anexos').where({ id }).update({ dados: buf.toString('base64'), tamanho: buf.length });
}

async function bytes(a) {
  if (modo() === 'banco') return a.dados ? Buffer.from(a.dados, 'base64') : null;
  const r = await sb(`/object/authenticated/${BUCKET}/${a.caminho}`);
  if (!r.ok) throw new Error(`não consegui baixar o arquivo (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

async function linkTemporario(a) {
  if (modo() === 'banco') return null;
  const r = await sb(`/object/sign/${BUCKET}/${a.caminho}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }) });
  const j = await r.json().catch(() => ({}));
  return j.signedURL ? `${sbUrl()}/storage/v1${j.signedURL}` : null;
}

const PROMPT = `Você é o Diretor Criativo de uma agência. Esta é uma referência enviada pelo cliente ou pelo CEO.
Descreva em português, de forma objetiva e útil para a equipe criativa (até 220 palavras, em tópicos):
- O que é a peça e o conteúdo principal (textos visíveis, produto, pessoas, cenas).
- Identidade visual: cores (com hexadecimal aproximado), tipografia, estilo, composição.
- Tom e linguagem.
- O que a equipe deve aproveitar desta referência.
Se for um vídeo, inclua ritmo, cortes, movimento e áudio.`;

async function analisar(id) {
  const a = await db('anexos').where({ id }).first();
  if (!a) return;
  await db('anexos').where({ id }).update({ status: 'analisando', erro: null });
  try {
    const buf = await bytes(a);
    if (!buf?.length) throw new Error('arquivo vazio');
    const prompt = PROMPT + `\nNome do arquivo: ${a.nome}`;
    const txt = buf.length > LIMITE_ANALISE
      ? await llm.analisarArquivo({ mime: a.mime, buffer: buf, nome: a.nome, prompt })
      : await llm.analisarArquivo({ mime: a.mime, base64: buf.toString('base64'), prompt });
    await db('anexos').where({ id }).update({ status: 'pronto', analise: String(txt).slice(0, 4000), erro: null });
  } catch (e) {
    await db('anexos').where({ id }).update({ status: 'erro', erro: String(e.message).slice(0, 300) });
  }
  await retomarDemandas(a);
}

// Depois de uma análise ou liberação, retoma as demandas que estavam paradas por esta referência.
async function retomarDemandas(a) {
  const motor = require('./motor');
  const ds = await db('demandas').where({ etapa: 'decisao' }).andWhere(q => { if (a.demanda_id) q.orWhere({ id: a.demanda_id }); if (a.cliente_id) q.orWhere({ cliente_id: a.cliente_id }); if (!a.demanda_id && !a.cliente_id) q.whereRaw('1 = 0'); });
  for (const d of ds) await motor.liberarSePuder(d.id);
}

// Seguir sem a análise: decisão registrada do CEO.
async function liberar(id, usuario) {
  const a = await db('anexos').where({ id }).first();
  if (!a) throw erro400('Referência não encontrada.');
  await db('anexos').where({ id }).update({ liberado: true, erro: a.erro, analise: a.analise || `Sem análise automática. O CEO (${usuario || 'CEO'}) autorizou seguir apenas com o nome e o tipo do arquivo.` });
  await retomarDemandas(a);
}

async function remover(id) {
  const a = await db('anexos').where({ id }).first();
  if (!a) return;
  if (modo() === 'storage' && a.caminho) {
    await sb(`/object/${BUCKET}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [a.caminho] }) }).catch(() => {});
  }
  await db('anexos').where({ id }).del();
}

const CAMPOS = ['id', 'cliente_id', 'demanda_id', 'nome', 'mime', 'tamanho', 'status', 'analise', 'erro', 'liberado', 'criado_em'];
const listar = filtro => db('anexos').where(filtro).select(CAMPOS).orderBy('id');

// Texto das referências para o contexto dos agentes.
async function contexto(d) {
  const lista = await db('anexos').where(q => { q.where({ demanda_id: d.id }); if (d.cliente_id) q.orWhere({ cliente_id: d.cliente_id }); }).select(CAMPOS).orderBy('id');
  if (!lista.length) return '';
  return '\n\nREFERÊNCIAS ENVIADAS (siga-as como guia visual e de tom):\n' + lista.map(a =>
    `• ${a.nome} (${a.mime.split('/')[0] === 'image' ? 'imagem' : a.mime === 'application/pdf' ? 'PDF' : 'vídeo'}, ${a.demanda_id ? 'desta demanda' : 'do cliente'})${a.analise ? ':\n' + a.analise : ''}`).join('\n');
}

const doEscopo = d => q => { q.where({ demanda_id: d.id }); if (d.cliente_id) q.orWhere({ cliente_id: d.cliente_id }); };
const ESPERA_MIN = 10;

// Referências que impedem a demanda de seguir: análise com erro, sem análise ou envio travado, sem liberação do CEO.
async function bloqueios(d) {
  const travado = new Date(Date.now() - ESPERA_MIN * 60000);
  return db('anexos').where(doEscopo(d)).andWhere(q => q.whereNull('liberado').orWhere('liberado', false))
    .andWhere(q => q.whereIn('status', ['erro', 'sem_analise']).orWhere(w => w.whereIn('status', ['enviando', 'analisando']).andWhere('criado_em', '<=', travado)))
    .select(CAMPOS).orderBy('id');
}

// Demanda espera as referências terminarem de subir e de ser analisadas (até 10 minutos; depois, vira bloqueio).
async function pendentes(d) {
  const limite = new Date(Date.now() - ESPERA_MIN * 60000);
  const r = await db('anexos').where(q => { q.where({ demanda_id: d.id }); if (d.cliente_id) q.orWhere({ cliente_id: d.cliente_id }); })
    .whereIn('status', ['enviando', 'analisando']).andWhere('criado_em', '>', limite).count('* as n').first();
  return Number(Object.values(r)[0]) > 0;
}

// Envio e link de arquivos gerados pelo sistema (ex.: MP4 do motion) no mesmo bucket.
async function urlEnvio(caminho) {
  if (modo() !== 'storage') throw new Error('Supabase Storage não configurado.');
  await garantirBucket();
  const r = await sb(`/object/upload/sign/${BUCKET}/${caminho}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-upsert': 'true' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.url) throw new Error(`Supabase Storage: ${j.message || j.error || r.status}`);
  return `${sbUrl()}/storage/v1${j.url}`;
}
async function removerCaminho(caminho) {
  if (modo() !== 'storage' || !caminho) return;
  await sb(`/object/${BUCKET}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [caminho] }) }).catch(() => {});
}

module.exports = { urlEnvio, removerCaminho, criar, salvarNoBanco, bytes, linkTemporario, analisar, liberar, remover, listar, contexto, pendentes, bloqueios, modo, LIMITE_BANCO };
