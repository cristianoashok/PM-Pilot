'use strict';
/* AI calls go through the server so the API key never reaches the browser. */
const TIERS = { quick: process.env.PMP_MODEL_QUICK || 'claude-haiku-5-5', default: process.env.PMP_MODEL_DEFAULT || 'claude-sonnet-5-5', complex: process.env.PMP_MODEL_COMPLEX || 'claude-opus-5-5' };

async function sample(cfg, body) {
  if (!cfg.anthropicKey) throw Object.assign(new Error('AI is off: no ANTHROPIC_API_KEY is set on the server. Everything else works without it.'), { status: 503, code: 'ai_off' });
  const input = body.input;
  const messages = Array.isArray(input) ? input.map(m => ({ role: m.role, content: String(m.content) })) : [{ role: 'user', content: String(input || '') }];
  if (!messages.length || messages[messages.length - 1].role !== 'user') throw Object.assign(new Error('The last message must be from the user'), { status: 400 });
  const model = TIERS[body.modelTier] || TIERS.default;
  const r = await fetch((cfg.anthropicBase || 'https://api.anthropic.com') + '/v1/messages', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': cfg.anthropicKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: body.maxTokens || 16000, messages })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j.error && j.error.message) || 'The AI service returned ' + r.status), { status: r.status === 429 ? 429 : 502, code: r.status === 429 ? 'rate_limited' : 'upstream_error' });
  const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  return { text, truncated: j.stop_reason === 'max_tokens' };
}
module.exports = { sample, TIERS };
