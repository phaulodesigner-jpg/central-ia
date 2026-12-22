// Fluxo do GitHub Actions: pega pedidos de motion na fila do painel, renderiza com Remotion,
// envia o MP4 ao Supabase Storage e avisa o painel. Nenhuma chave fica no repositório:
// o painel reconhece este fluxo pelo token OIDC assinado pelo GitHub.
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { mkdir, readFile, stat, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.dirname(fileURLToPath(import.meta.url));
const PAINEL = (process.env.PAINEL || '').replace(/\/$/, '');
const MAX_POR_EXECUCAO = 4;
const navegador = process.env.CHROMIUM || null; // no GitHub, o Remotion baixa o próprio navegador
let atual = null;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const mascarar = v => { if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${v}`); };

async function tokenGithub() {
  const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!u || !t) throw new Error('sem permissão id-token no fluxo');
  const r = await fetch(`${u}&audience=central-ia-render`, { headers: { Authorization: `Bearer ${t}` } });
  const j = await r.json();
  if (!j.value) throw new Error('GitHub não emitiu o token OIDC');
  mascarar(j.value);
  return j.value;
}

async function proximo() {
  const r = await fetch(`${PAINEL}/api/render/proximo`, { method: 'POST', headers: { Authorization: `Bearer ${await tokenGithub()}` } });
  if (r.status === 204) return null;
  if (!r.ok) throw new Error(`painel respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const job = await r.json();
  mascarar(job.token);
  return job;
}

const api = (job, rota) => `${PAINEL}/api/render/${job.id}/${rota}?t=${job.token}`;

async function concluir(job, corpo) {
  await fetch(api(job, 'concluir'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }).catch(() => {});
}

async function renderizar(job) {
  const publico = path.join(raiz, 'public');
  await rm(publico, { recursive: true, force: true });
  await mkdir(publico, { recursive: true });
  const props = { ...job.props, audio: null };
  if (job.props.temNarracao) {
    const r = await fetch(api(job, 'narracao'));
    if (!r.ok) throw new Error(`não consegui baixar a narração (${r.status})`);
    await writeFile(path.join(publico, 'narracao.wav'), Buffer.from(await r.arrayBuffer()));
    props.audio = 'narracao.wav';
  }
  log(`demanda ${job.demanda_id} v${job.versao}: empacotando`);
  const serveUrl = await bundle({ entryPoint: path.join(raiz, 'src/index.tsx'), publicDir: publico });
  const composition = await selectComposition({ serveUrl, id: 'Motion', inputProps: props, logLevel: 'error', browserExecutable: navegador });
  const saida = path.join(raiz, 'saida.mp4');
  log(`renderizando ${composition.durationInFrames} quadros`);
  let ultimo = -1;
  await renderMedia({
    composition, serveUrl, codec: 'h264', crf: 20, pixelFormat: 'yuv420p', outputLocation: saida, inputProps: props,
    audioCodec: 'aac', concurrency: 2, logLevel: 'error', browserExecutable: navegador,
    onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== ultimo) { ultimo = p; log(`${p * 10}%`); } },
  });
  const tamanho = (await stat(saida)).size;
  log(`enviando ${(tamanho / 1048576).toFixed(1)} MB`);
  const e = await fetch(api(job, 'envio'), { method: 'POST' });
  if (!e.ok) throw new Error(`painel recusou o envio (${e.status})`);
  const { url } = await e.json();
  const form = new FormData();
  form.append('cacheControl', '3600');
  form.append('', new Blob([await readFile(saida)], { type: 'video/mp4' }), 'motion.mp4');
  const up = await fetch(url, { method: 'PUT', headers: { 'x-upsert': 'true' }, body: form });
  if (!up.ok) throw new Error(`Supabase recusou o MP4 (${up.status}): ${(await up.text()).slice(0, 200)}`);
  await concluir(job, { ok: true, duracao: composition.durationInFrames / composition.fps, tamanho });
  log('pronto');
}

async function main() {
  if (!PAINEL) throw new Error('PAINEL não definido');
  for (let i = 0; i < MAX_POR_EXECUCAO; i++) {
    const job = await proximo();
    if (!job) { log(i ? 'fila vazia' : 'nenhum motion na fila'); return; }
    atual = job;
    try { await renderizar(job); }
    catch (e) { log('falhou:', e.message); await concluir(job, { ok: false, erro: String(e.stack || e.message).slice(-1500) }); }
  }
}

// Falha fora do fluxo normal: devolve o pedido à fila com o erro, em vez de deixá-lo travado.
const falhaGrave = async e => {
  console.error(e?.message || e);
  if (atual) await concluir(atual, { ok: false, erro: String(e?.stack || e).slice(-1500) });
  process.exit(1);
};
process.on('unhandledRejection', falhaGrave);
process.on('uncaughtException', falhaGrave);
main().catch(falhaGrave);
