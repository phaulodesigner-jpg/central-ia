// WhatsApp Cloud API oficial (Meta).
const crypto = require('crypto');

// Dois provedores com o mesmo formato de mensagem:
//  - 360dialog (parceiro oficial da Meta; permite coexistência com o app WhatsApp Business)
//  - meta (Cloud API direta)
const V = () => process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
const PROV = () => (process.env.WHATSAPP_PROVIDER || '360dialog').toLowerCase();
const configurado = () => PROV() === '360dialog'
  ? !!process.env.D360_API_KEY
  : !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
function destino() {
  if (PROV() === '360dialog') return { url: 'https://waba-v2.360dialog.io/messages', headers: { 'D360-API-KEY': process.env.D360_API_KEY, 'Content-Type': 'application/json' } };
  return { url: `https://graph.facebook.com/${V()}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' } };
}

// Autentica o webhook: na Meta pela assinatura X-Hub-Signature-256; na 360dialog por um token secreto na URL.
function assinaturaValida(rawBody, header, tokenUrl) {
  if (PROV() === '360dialog') {
    const t = require('./db').webhookToken();
    return t.length >= 16 && tokenUrl === t;
  }
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production'; // em produção a assinatura é obrigatória
  if (!header || !header.startsWith('sha256=')) return false;
  const esperado = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const recebido = header.slice(7);
  return esperado.length === recebido.length &&
    crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(recebido));
}

// Extrai as mensagens de texto de um payload de webhook.
function extrairMensagens(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const ch of entry.changes || []) {
      const v = ch.value || {};
      const nomes = {};
      for (const c of v.contacts || []) nomes[c.wa_id] = c.profile?.name;
      for (const m of v.messages || []) {
        let texto = null;
        if (m.type === 'text') texto = m.text?.body;
        else if (m.type === 'button') texto = m.button?.text;
        else if (m.type === 'interactive') texto = m.interactive?.button_reply?.title || m.interactive?.list_reply?.title;
        else texto = `[${m.type} recebido]`;
        out.push({ telefone: m.from, nome: nomes[m.from] || null, texto, wa_id: m.id });
      }
      // Coexistência: mensagens que você mandou pelo app WhatsApp Business chegam como "eco".
      for (const m of v.message_echoes || []) {
        out.push({ eco: true, telefone: m.to, texto: m.text?.body || `[${m.type} enviado pelo app]`, wa_id: m.id });
      }
    }
  }
  return out;
}

async function enviarTexto(telefone, texto) {
  if (String(telefone).startsWith('teste-')) throw new Error('Envio bloqueado: conversa de teste.');
  if (!configurado()) return { simulado: true };
  const d = destino();
  const r = await fetch(d.url, {
    method: 'POST', headers: d.headers,
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: telefone, type: 'text', text: { body: texto, preview_url: false } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${j?.error?.message || 'erro ao enviar'}`);
  return { id: j.messages?.[0]?.id };
}

async function marcarLida(wa_id) {
  if (!configurado() || !wa_id) return;
  const d = destino();
  await fetch(d.url, {
    method: 'POST', headers: d.headers,
    body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: wa_id }),
  }).catch(() => {});
}

// Registra no 360dialog a URL do webhook deste sistema.
async function registrarWebhook(url) {
  if (PROV() !== '360dialog') throw new Error('Na Cloud API direta, o webhook é configurado no painel da Meta.');
  if (!process.env.D360_API_KEY) throw new Error('D360_API_KEY não configurada na Vercel.');
  const r = await fetch('https://waba-v2.360dialog.io/v1/configs/webhook', {
    method: 'POST', headers: { 'D360-API-KEY': process.env.D360_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`360dialog ${r.status}: ${j?.meta?.developer_message || j?.error?.message || 'falha ao registrar'}`);
  return j;
}

module.exports = { registrarWebhook, PROV, configurado, assinaturaValida, extrairMensagens, enviarTexto, marcarLida };
