// Camada única de IA. Usa o Claude quando houver ANTHROPIC_API_KEY;
// senão, o Gemini (plano gratuito do Google) quando houver GEMINI_API_KEY.
const Anthropic = require('@anthropic-ai/sdk');

const provedor = () => (process.env.ANTHROPIC_API_KEY ? 'claude' : process.env.GEMINI_API_KEY ? 'gemini' : null);
const configurado = () => !!provedor();
const nomeProvedor = () => ({ claude: 'Claude', gemini: 'Gemini (gratuito)' })[provedor()] || null;
const espera = ms => new Promise(r => setTimeout(r, ms));

let client;
async function claude({ system, user, effort, schema, max_tokens }) {
  client ||= new Anthropic();
  const output_config = { effort };
  if (schema) output_config.format = { type: 'json_schema', schema };
  const res = await client.beta.messages.create({
    model: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
    max_tokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config,
    system,
    messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal') throw new Error('a IA recusou esta tarefa');
  if (res.stop_reason === 'max_tokens' && schema) throw new Error('resposta da IA cortada por tamanho');
  return res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

// Gemini aceita um subconjunto do JSON Schema: remove o que ele não conhece.
function limparSchema(s) {
  if (Array.isArray(s)) return s.map(limparSchema);
  if (!s || typeof s !== 'object') return s;
  const o = {};
  for (const [k, v] of Object.entries(s)) if (k !== 'additionalProperties') o[k] = limparSchema(v);
  return o;
}

// Modelos com a maior cota gratuita (15 por minuto e 500 por dia); o segundo é reserva.
const MODELOS_GEMINI = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'].filter(Boolean))];

async function gemini({ system, user, schema, max_tokens }) {
  let semSchema = false, ultimoErro;
  for (const modelo of MODELOS_GEMINI()) {
    for (let tentativa = 0; ; tentativa++) {
      const generationConfig = { maxOutputTokens: Math.max(max_tokens, 8192) };
      if (schema) {
        generationConfig.responseMimeType = 'application/json';
        if (!semSchema) generationConfig.responseSchema = limparSchema(schema);
      }
      const corpo = JSON.stringify({ systemInstruction: { parts: [{ text: system + (schema && semSchema ? '\n\nResponda somente com JSON neste formato: ' + JSON.stringify(limparSchema(schema)) : '') }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig });
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: corpo,
      });
      // O plano gratuito tem limite por minuto: espera e tenta de novo quando o Google pede.
      if ((r.status === 429 || r.status >= 500) && tentativa < 4) { await espera(Math.min(60000, 8000 * 2 ** tentativa)); continue; }
      const j = await r.json().catch(() => ({}));
      const msg = j.error?.message || String(r.status);
      if (r.status === 404) { ultimoErro = new Error(`Gemini: modelo ${modelo} indisponível`); break; }
      if (r.status === 400 && schema && !semSchema && /schema/i.test(msg)) { semSchema = true; tentativa = -1; continue; }
      if (!r.ok) throw new Error(r.status === 429 ? 'limite diário gratuito do Gemini atingido; a equipe retoma depois' : `Gemini: ${msg}`);
      const c = j.candidates?.[0];
      if (!c) throw new Error('a IA recusou esta tarefa');
      if (c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT') throw new Error('a IA recusou esta tarefa');
      const txt = (c.content?.parts || []).map(p => p.text || '').join('').trim();
      if (c.finishReason === 'MAX_TOKENS' && schema) throw new Error('resposta da IA cortada por tamanho');
      return schema ? txt.replace(/^```(?:json)?\s*|\s*```$/g, '') : txt;
    }
  }
  throw ultimoErro || new Error('Gemini indisponível');
}

async function chamar({ system, user, effort = 'medium', schema = null, max_tokens = 16000 }) {
  const p = provedor();
  if (!p) throw new Error('IA não configurada: falta a chave GEMINI_API_KEY ou ANTHROPIC_API_KEY');
  const txt = await (p === 'claude' ? claude : gemini)({ system, user, effort, schema, max_tokens });
  if (!schema) return txt;
  try { return JSON.parse(txt); } catch { return JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/g, '')); }
}

// Analisa um arquivo (imagem, PDF ou vídeo) e devolve uma descrição em texto.
async function analisarArquivo({ mime, base64, prompt }) {
  const p = provedor();
  if (!p) throw new Error('IA não configurada');
  if (p === 'claude') {
    const bloco = mime === 'application/pdf' ? { type: 'document', source: { type: 'base64', media_type: mime, data: base64 } }
      : /^image\/(png|jpeg|webp|gif)$/.test(mime) ? { type: 'image', source: { type: 'base64', media_type: mime, data: base64 } } : null;
    if (!bloco) throw new Error('este tipo de arquivo só é analisado com o Gemini');
    client ||= new Anthropic();
    const r = await client.beta.messages.create({
      model: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5', max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'low' },
      messages: [{ role: 'user', content: [bloco, { type: 'text', text: prompt }] }],
    });
    if (r.stop_reason === 'refusal') throw new Error('a IA recusou este arquivo');
    return r.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  }
  let ultimoErro;
  for (const modelo of MODELOS_GEMINI()) {
    for (let tentativa = 0; ; tentativa++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime, data: base64 } }, { text: prompt }] }], generationConfig: { maxOutputTokens: 4096 } }),
      });
      if ((r.status === 429 || r.status >= 500) && tentativa < 3) { await espera(Math.min(60000, 8000 * 2 ** tentativa)); continue; }
      const j = await r.json().catch(() => ({}));
      if (r.status === 404) { ultimoErro = new Error(`Gemini: modelo ${modelo} indisponível`); break; }
      if (!r.ok) throw new Error(r.status === 429 ? 'limite diário gratuito do Gemini atingido' : `Gemini: ${j.error?.message || r.status}`);
      const txt = (j.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('').trim();
      if (!txt) throw new Error('a IA não conseguiu ler este arquivo');
      return txt;
    }
  }
  throw ultimoErro || new Error('Gemini indisponível');
}

module.exports = { chamar, analisarArquivo, configurado, provedor, nomeProvedor, limparSchema };
