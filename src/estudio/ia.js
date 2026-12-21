// Chamadas ao Claude usadas pelos agentes do estúdio.
const Anthropic = require('@anthropic-ai/sdk');

let client;
const MODELO = () => process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';

async function chamar({ system, user, effort = 'medium', schema = null, max_tokens = 16000 }) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY não configurada');
  client ||= new Anthropic();
  const output_config = { effort };
  if (schema) output_config.format = { type: 'json_schema', schema };
  const res = await client.beta.messages.create({
    model: MODELO(),
    max_tokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config,
    system,
    messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal') throw new Error('a IA recusou esta tarefa');
  const txt = res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  if (res.stop_reason === 'max_tokens' && schema) throw new Error('resposta da IA cortada por tamanho');
  return schema ? JSON.parse(txt) : txt;
}

module.exports = { chamar };
