// Horários livres e Google Agenda (OAuth + API REST).
const { getConfig, setConfig } = require('./db');

const OFFSET = () => process.env.TZ_OFFSET || '-03:00'; // Brasil sem horário de verão
const offMin = () => { const [h, m] = OFFSET().split(':').map(Number); return h * 60 + Math.sign(h || 1) * (m || 0); };
const pad = n => String(n).padStart(2, '0');

// Data/hora local (no fuso da empresa) para ISO com offset.
function isoLocal(y, mo, d, h, mi) {
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:00${OFFSET()}`;
}
function agoraLocal() {
  const t = new Date(Date.now() + offMin() * 60000);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay(), h: t.getUTCHours(), mi: t.getUTCMinutes() };
}
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
function rotulo(iso) {
  const t = new Date(new Date(iso).getTime() + offMin() * 60000);
  return `${DIAS[t.getUTCDay()]}, ${pad(t.getUTCDate())}/${pad(t.getUTCMonth() + 1)} às ${pad(t.getUTCHours())}h${t.getUTCMinutes() ? pad(t.getUTCMinutes()) : ''}`;
}

async function regras() {
  return {
    janelas: (await getConfig('agenda_janelas')) || '09:00-12:00,14:00-18:00',
    dias: (await getConfig('agenda_dias')) || '1,2,3,4,5',
    duracao: Number((await getConfig('agenda_duracao')) || 30),
  };
}

// Gera os próximos horários livres (descontando compromissos do Google, se conectado).
async function horariosLivres(qtd = 6) {
  const { janelas, dias, duracao } = await regras();
  const diasOk = new Set(dias.split(',').map(s => Number(s.trim())));
  const jan = janelas.split(',').map(s => s.trim().split('-').map(x => x.split(':').map(Number)));
  const now = Date.now() + 2 * 3600000; // antecedência mínima de 2 horas
  const cands = [];
  const base = agoraLocal();
  for (let k = 0; k < 10; k++) {
    const t = new Date(Date.UTC(base.y, base.mo - 1, base.d + k));
    if (!diasOk.has(t.getUTCDay())) continue;
    for (const [[h1, m1], [h2, m2]] of jan) {
      for (let m = h1 * 60 + (m1 || 0); m + duracao <= h2 * 60 + (m2 || 0); m += duracao) {
        const iso = isoLocal(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), Math.floor(m / 60), m % 60);
        if (new Date(iso).getTime() > now) cands.push(iso);
      }
    }
  }
  let ocupados = [];
  if (await conectado()) {
    try { ocupados = await freeBusy(cands[0], cands[cands.length - 1], duracao); } catch (e) { console.error('Google freebusy:', e.message); }
  }
  const livres = cands.filter(iso => {
    const a = new Date(iso).getTime(), b = a + duracao * 60000;
    return !ocupados.some(o => a < o.fim && b > o.ini);
  });
  // Espalha as opções por dias diferentes.
  const porDia = {}, out = [];
  for (const iso of livres) { const d = iso.slice(0, 10); (porDia[d] ||= []).push(iso); }
  const ds = Object.keys(porDia);
  ds.forEach((d, j) => { const l = porDia[d]; if (out.length < qtd) out.push(l[(j * 5) % l.length]); });
  for (let i = 1; out.length < qtd && i < 40; i++) for (const d of ds) { const x = porDia[d][i * 3]; if (x && !out.includes(x) && out.length < qtd) out.push(x); }
  return out.sort().map(iso => ({ inicio: iso, rotulo: rotulo(iso) }));
}

// ---- Google OAuth ----
const gOk = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.BASE_URL);
const redirect = () => `${process.env.BASE_URL.replace(/\/$/, '')}/api/google/callback`;
async function conectado() { return gOk() && !!(await getConfig('google_refresh_token')); }

function urlConectar(state) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirect(), response_type: 'code',
    scope: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy',
    access_type: 'offline', prompt: 'consent', state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}
async function trocarCodigo(code) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect(), grant_type: 'authorization_code' }),
  });
  const j = await r.json();
  if (!r.ok || !j.refresh_token) throw new Error(j.error_description || 'Google não devolveu o token de acesso');
  await setConfig('google_refresh_token', j.refresh_token);
}
let cache = { token: null, exp: 0 };
async function token() {
  if (cache.token && Date.now() < cache.exp) return cache.token;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: await getConfig('google_refresh_token'), client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || 'falha ao renovar token do Google');
  cache = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  return cache.token;
}
const CAL = () => encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || 'primary');

async function freeBusy(de, ate, duracao) {
  const r = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST', headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeMin: new Date(de).toISOString(), timeMax: new Date(new Date(ate).getTime() + duracao * 60000).toISOString(), items: [{ id: process.env.GOOGLE_CALENDAR_ID || 'primary' }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'freebusy');
  const cal = Object.values(j.calendars || {})[0] || {};
  return (cal.busy || []).map(b => ({ ini: new Date(b.start).getTime(), fim: new Date(b.end).getTime() }));
}

async function criarEvento({ inicio, titulo, descricao }) {
  if (!(await conectado())) return null;
  const { duracao } = await regras();
  const fim = new Date(new Date(inicio).getTime() + duracao * 60000).toISOString();
  const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${CAL()}/events?conferenceDataVersion=1`, {
    method: 'POST', headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summary: titulo, description: descricao,
      start: { dateTime: new Date(inicio).toISOString() }, end: { dateTime: fim },
      conferenceData: { createRequest: { requestId: 'ci-' + Date.now(), conferenceSolutionKey: { type: 'hangoutsMeet' } } },
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'falha ao criar evento');
  return { id: j.id, link: j.hangoutLink || j.htmlLink };
}

module.exports = { horariosLivres, rotulo, conectado, gOk, urlConectar, trocarCodigo, criarEvento, agoraLocal, DIAS };
