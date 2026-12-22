// Narração com a voz do Google (Gemini TTS). Devolve um WAV (24 kHz, mono, 16 bits).
// Tenta a API atual (interactions) e, se não der, a forma antiga (generateContent).
const espera = ms => new Promise(r => setTimeout(r, ms));
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

const configurada = () => !!process.env.GEMINI_API_KEY;

function wavDePcm(pcm, taxa = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(taxa, 24); h.writeUInt32LE(taxa * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Procura o primeiro áudio em base64 em qualquer formato de resposta conhecido.
function acharAudio(j) {
  const pilha = [j];
  while (pilha.length) {
    const o = pilha.pop();
    if (!o || typeof o !== 'object') continue;
    const mime = o.mimeType || o.mime_type || o.type || '';
    if (typeof o.data === 'string' && o.data.length > 1000 && /audio|^$/.test(String(mime))) return { data: o.data, mime: String(mime) };
    for (const v of Object.values(o)) if (v && typeof v === 'object') pilha.push(v);
  }
  return null;
}

function paraWav(b64, mime) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.slice(0, 4).toString() === 'RIFF') return buf;
  const taxa = Number((/rate=(\d+)/.exec(mime) || [])[1]) || 24000;
  return wavDePcm(buf, taxa);
}

const duracaoWav = buf => {
  const taxa = buf.readUInt32LE(24), bytesSeg = buf.readUInt32LE(28) || taxa * 2;
  return Math.max(0, (buf.length - 44) / bytesSeg);
};

async function pedir(url, corpo) {
  for (let tentativa = 0; ; tentativa++) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify(corpo) });
    // A voz gratuita aceita poucos pedidos por minuto: espera e tenta de novo.
    if ((r.status === 429 || r.status >= 500) && tentativa < 3) { await espera(22000 * (tentativa + 1)); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(r.status === 429 ? 'limite diário gratuito da voz do Google atingido' : `voz do Google: ${j.error?.message || r.status}`); e.status = r.status; throw e; }
    return j;
  }
}

async function falar(texto, { voz = process.env.GEMINI_VOZ || 'Kore', estilo = 'acolhedor, confiante e profissional, em português do Brasil' } = {}) {
  if (!configurada()) throw new Error('falta a chave GEMINI_API_KEY para a voz');
  const modelos = [...new Set([process.env.GEMINI_TTS_MODEL, 'gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'].filter(Boolean))];
  let ultimo;
  for (const model of modelos) {
    // 1) API atual
    try {
      const j = await pedir(`${BASE}/interactions`, {
        model,
        input: [{ type: 'user_input', content: [{ type: 'text', text: texto, speech_metadata: { style: estilo } }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: voz }] },
      });
      const a = acharAudio(j);
      if (a) return paraWav(a.data, a.mime);
      ultimo = new Error('a voz do Google não devolveu áudio');
    } catch (e) { ultimo = e; if (e.status === 429) throw e; }
    // 2) Forma antiga
    try {
      const j = await pedir(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        contents: [{ role: 'user', parts: [{ text: `Narre com tom ${estilo}:\n${texto}` }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voz } } } },
      });
      const a = acharAudio(j);
      if (a) return paraWav(a.data, a.mime);
    } catch (e) { ultimo = e; if (e.status === 429) throw e; }
  }
  throw ultimo || new Error('voz do Google indisponível');
}

module.exports = { falar, configurada, duracaoWav, wavDePcm };
