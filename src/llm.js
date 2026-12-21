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

async function gemini({ system, user, schema, max_tokens }) {
  const modelo = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const generationConfig = { maxOutputTokens: Math.max(max_tokens, 8192) };
  if (schema) { generationConfig.responseMimeType = 'application/json'; generationConfig.responseSchema = limparSchema(schema); }
  const corpo = JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig });
  // O plano gratuito tem limite por minuto: espera e tenta de novo quando o Google pede.
  for (let tentativa = 0; ; tentativa++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: corpo,
    });
    if ((r.status === 429 || r.status >= 500) && tentativa < 4) { await espera(Math.min(60000, 8000 * 2 ** tentativa)); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 429 ? 'limite diário gratuito do Gemini atingido; a equipe retoma depois' : `Gemini: ${j.error?.message || r.status}`);
    const c = j.candidates?.[0];
    if (!c) throw new Error('a IA recusou esta tarefa');
    if (c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT') throw new Error('a IA recusou esta tarefa');
    const txt = (c.content?.parts || []).map(p => p.text || '').join('').trim();
    if (c.finishReason === 'MAX_TOKENS' && schema) throw new Error('resposta da IA cortada por tamanho');
    return txt;
  }
}

async function chamar({ system, user, effort = 'medium', schema = null, max_tokens = 16000 }) {
  const p = provedor();
  if (!p) throw new Error('IA não configurada: falta a chave GEMINI_API_KEY ou ANTHROPIC_API_KEY');
  const txt = await (p === 'claude' ? claude : gemini)({ system, user, effort, schema, max_tokens });
  if (!schema) return txt;
  try { return JSON.parse(txt); } catch { return JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/g, '')); }
}

module.exports = { chamar, configurado, provedor, nomeProvedor, limparSchema };
