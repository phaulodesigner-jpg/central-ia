// Motion profissional: renderização com Remotion em servidores gratuitos do GitHub Actions.
// O painel nunca guarda chave do GitHub para isso: o fluxo do GitHub se identifica com o token OIDC
// assinado pelo próprio GitHub (repositório e branch conferidos), pega o próximo pedido da fila,
// renderiza, envia o MP4 direto ao Supabase Storage e avisa o painel.
const crypto = require('crypto');
const { db } = require('../db');
const anexos = require('./anexos');
const { motionsDe } = require('./motions');

const EMISSOR = 'https://token.actions.githubusercontent.com';
const AUDIENCIA = 'central-ia-render';
const repo = () => process.env.RENDER_REPO || 'phaulodesigner-jpg/central-ia';
const MAX_TENTATIVAS = 3;
const TRAVADO_MS = 25 * 60 * 1000;

const agora = () => new Date();
const idDe = ins => (typeof ins[0] === 'object' ? ins[0].id : ins[0]);

// ---------- Verificação do token OIDC do GitHub Actions ----------
let jwks = null, jwksEm = 0;
async function chavesGithub(forcar) {
  if (!forcar && jwks && Date.now() - jwksEm < 3600e3) return jwks;
  const r = await fetch(`${EMISSOR}/.well-known/jwks`);
  if (!r.ok) throw new Error('não consegui ler as chaves do GitHub');
  jwks = (await r.json()).keys || []; jwksEm = Date.now();
  return jwks;
}
const b64 = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

async function verificarGithub(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  if (!m) return null;
  const partes = m[1].split('.');
  if (partes.length !== 3) return null;
  let cab, dados;
  try { cab = JSON.parse(b64(partes[0])); dados = JSON.parse(b64(partes[1])); } catch { return null; }
  if (cab.alg !== 'RS256') return null;
  let chave = (await chavesGithub()).find(k => k.kid === cab.kid);
  if (!chave) chave = (await chavesGithub(true)).find(k => k.kid === cab.kid);
  if (!chave) return null;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${partes[0]}.${partes[1]}`), crypto.createPublicKey({ key: chave, format: 'jwk' }), b64(partes[2]));
  const t = Date.now() / 1000;
  if (!ok || dados.iss !== EMISSOR || dados.aud !== AUDIENCIA || !(dados.exp > t) || (dados.nbf && dados.nbf > t + 60)) return null;
  if (dados.repository !== repo() || dados.ref !== 'refs/heads/main') return null;
  return dados;
}

// ---------- Fila ----------
async function solicitar(demanda_id, versao, quantos = 1) {
  // Um pedido por motion da versão: pedidos anteriores ainda na fila para a mesma demanda são substituídos.
  await db('renders').where({ demanda_id }).whereIn('status', ['fila']).update({ status: 'erro', erro: 'substituído por uma versão mais nova', concluido_em: agora() });
  const ids = [];
  for (let i = 0; i < Math.max(1, quantos); i++) {
    const ins = await db('renders').insert({ demanda_id, versao: versao || null, motion: i, token: crypto.randomBytes(24).toString('hex'), status: 'fila' }).returning('id');
    ids.push(idDe(ins));
  }
  despachar().catch(() => {});
  return ids[0];
}

// Opcional: com GITHUB_TOKEN na Vercel o fluxo começa na hora; sem ele, o agendamento do GitHub pega o pedido em até ~10 min.
async function despachar() {
  if (!process.env.GITHUB_TOKEN) return false;
  const r = await fetch(`https://api.github.com/repos/${repo()}/actions/workflows/render.yml/dispatches`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'central-ia' },
    body: JSON.stringify({ ref: 'main' }),
  });
  return r.status === 204;
}

async function proximo() {
  const limite = new Date(Date.now() - TRAVADO_MS);
  // Pedidos travados (fluxo caiu no meio) voltam para a fila até o limite de tentativas.
  const travados = await db('renders').where({ status: 'renderizando' }).where('iniciado_em', '<', limite);
  for (const t of travados) {
    if ((t.tentativas || 0) >= MAX_TENTATIVAS) await db('renders').where({ id: t.id }).update({ status: 'erro', erro: 'a renderização não terminou após 3 tentativas', concluido_em: agora() });
    else await db('renders').where({ id: t.id }).update({ status: 'fila' });
  }
  const r = await db('renders').where({ status: 'fila' }).orderBy('id').first();
  if (!r) return null;
  const n = await db('renders').where({ id: r.id, status: 'fila' }).update({ status: 'renderizando', iniciado_em: agora(), tentativas: (r.tentativas || 0) + 1, erro: null });
  if (!n) return null;
  return { ...r, props: await props(r) };
}

async function temFila() {
  const limite = new Date(Date.now() - TRAVADO_MS);
  const r = await db('renders').where({ status: 'fila' }).orWhere(q => q.where({ status: 'renderizando' }).where('iniciado_em', '<', limite)).first();
  return !!r;
}

async function pecasDa(r) {
  const v = r.versao ? await db('versoes').where({ demanda_id: r.demanda_id, numero: r.versao }).first() : null;
  const d = await db('demandas').where({ id: r.demanda_id }).first();
  const pec = v?.pecas ? JSON.parse(v.pecas) : d?.pecas ? JSON.parse(d.pecas) : null;
  return { d, v, pec };
}

async function props(r) {
  const { d, v, pec } = await pecasDa(r);
  const i = r.motion || 0;
  const m = motionsDe(pec)[i];
  if (!m) throw new Error('esta versão não tem esse motion');
  const cli = d?.cliente_id ? await db('clientes').where({ id: d.cliente_id }).first() : null;
  const n = pec.narracoes?.[i] || (i === 0 && v?.narracao_id ? { id: v.narracao_id, duracao: pec.narracao?.duracao } : null);
  const narr = n?.id ? await db('midias').where({ id: n.id }).select('id', 'duracao').first() : null;
  return {
    cliente: cli?.nome || 'PhauloDesign Studio IA',
    titulo: m.titulo || d?.titulo || '',
    paleta: pec.paleta,
    estilo: pec.estilo || '',
    cenas: m.cenas.map(c => ({ texto: c.texto, narracao: c.narracao || '' })),
    cta: m.cta || '',
    narracao_final: m.narracao_final || '',
    temNarracao: !!narr,
    audioDuracao: narr?.duracao || n?.duracao || null,
    marcas: narr && Array.isArray(n?.marcas) && n.marcas.length === m.cenas.length + 1 ? n.marcas : null,
    logo: null,
  };
}

async function porToken(id, token) {
  const r = await db('renders').where({ id: Number(id) }).first();
  if (!r || !token || r.token.length !== String(token).length || !crypto.timingSafeEqual(Buffer.from(r.token), Buffer.from(String(token)))) return null;
  return r;
}

async function narracao(r) {
  const { v, pec } = await pecasDa(r);
  const i = r.motion || 0;
  const id = pec?.narracoes?.[i]?.id || (i === 0 ? v?.narracao_id : null);
  return id ? db('midias').where({ id }).first() : null;
}

const caminhoDe = r => `renders/demanda-${r.demanda_id}/v${r.versao || 0}-m${(r.motion || 0) + 1}-${r.id}.mp4`;

async function concluir(r, { ok, erro, duracao, tamanho }) {
  if (ok) {
    const anterior = await db('renders').where({ demanda_id: r.demanda_id, versao: r.versao, motion: r.motion || 0, status: 'pronto' }).whereNot({ id: r.id });
    for (const a of anterior) await anexos.removerCaminho(a.caminho);
    await db('renders').whereIn('id', anterior.map(a => a.id)).update({ status: 'erro', erro: 'substituído', caminho: null });
    await db('renders').where({ id: r.id }).update({ status: 'pronto', caminho: caminhoDe(r), duracao: duracao || null, tamanho: tamanho || null, erro: null, concluido_em: agora() });
  } else {
    const volta = (r.tentativas || 0) < MAX_TENTATIVAS;
    await db('renders').where({ id: r.id }).update({ status: volta ? 'fila' : 'erro', erro: String(erro || 'falha na renderização').slice(-1500), concluido_em: volta ? null : agora() });
  }
}

// Situação do último pedido de cada motion da versão.
async function situacao(demanda_id, versao) {
  const q = db('renders').where({ demanda_id }).orderBy('id', 'desc');
  if (versao) q.where({ versao });
  const todos = await q;
  const porMotion = new Map();
  for (const r of todos) if (!porMotion.has(r.motion || 0)) porMotion.set(r.motion || 0, r);
  const lista = [];
  for (const [motion, r] of [...porMotion.entries()].sort((a, b) => a[0] - b[0])) {
    const out = { id: r.id, motion, versao: r.versao, status: r.status, erro: r.status === 'erro' ? r.erro : null, duracao: r.duracao, tamanho: r.tamanho, criado_em: r.criado_em, concluido_em: r.concluido_em };
    if (r.status === 'pronto' && r.caminho) out.link = await anexos.linkTemporario({ caminho: r.caminho });
    if (r.status === 'fila') out.na_frente = Number((await db('renders').where({ status: 'fila' }).where('id', '<', r.id).count({ n: '*' }).first())?.n) || 0;
    lista.push(out);
  }
  return lista;
}

module.exports = { temFila, verificarGithub, solicitar, despachar, proximo, porToken, narracao, caminhoDe, concluir, situacao, props };
