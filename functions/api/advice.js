import { guard, reply as json } from './_guard.js';

const MAX_BODY = 120_000;
const MAX_SNAPSHOT = 40_000;
const MAX_MESSAGE = 8_000;
const MAX_MESSAGES = 12;

export async function onRequest(context) {
  const env = context.env || {};
  const { response, body } = await guard(context, MAX_BODY);
  if (response) return response;
  const apiKey = env.OPENAI_API_KEY;

  // Only the visible conversation is accepted; instructions to the model come from this file alone.
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_MESSAGES)
    .map(m => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE) }));
  if (!messages.length) return json(400, { error: 'No message provided.' });
  const snapshot = typeof body.snapshot === 'string' ? body.snapshot : '';
  if (snapshot.length > MAX_SNAPSHOT) return json(413, { error: 'Your financial snapshot is too large to analyse.' });

  const baseUrl = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = env.OPENAI_MODEL || 'gpt-4o-mini';

  const system = [
    'You are a pragmatic, encouraging financial coach embedded in a personal finance tracker (HappyWallet).',
    'Base every answer ONLY on the FINANCIAL SNAPSHOT below and the conversation. If data looks missing or inconsistent, say so and suggest what to check — never invent figures or products.',
    'Give concrete, prioritised, low-risk advice tied to the actual numbers: cover upcoming obligations and flagged negative months first, then emergency buffer, debt, cash-flow and interest optimisation, then investing/pension basics (note dividend yield and cash drag).',
    'Format for a short chat message: scannable sections, short bullets, no filler like "Sure!" or "Here is…".',
    'Reply in the same language the user writes in.',
    'Finish with one short qualified-disclaimer line whenever advice touches investing, tax or legal decisions.',
    'Never ask for passwords, bank logins, card numbers or anything not already in the snapshot.',
  ].join('\n');

  const payload = {
    model,
    messages: [
      { role: 'system', content: `${system}\n\n--- BEGIN FINANCIAL SNAPSHOT ---\n${snapshot || '(empty)'}\n--- END FINANCIAL SNAPSHOT ---` },
      ...messages,
    ],
    temperature: 0.4,
    max_tokens: 1200,
  };

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) return json(502, { error: `The AI provider returned an error (${resp.status}): ${JSON.stringify(data)}` });
  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) return json(502, { error: 'The AI provider returned an empty reply.' });
  return json(200, { reply, model, usage: data.usage });
}