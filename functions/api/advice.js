import { verifyIdToken, jsonHeaders } from './_fb-auth.js';

export async function onRequest(context) {
  const env = context.env || {};
  const projectId = env.FIREBASE_PROJECT_ID || 'happywallet-30b4e';
  const headers = { ...jsonHeaders, 'Content-Type': 'application/json' };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers });
  const request = context.request;

  if (request.method === 'OPTIONS') return new Response('ok', { status: 200, headers });
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed' });

  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  try { await verifyIdToken(token, projectId); }
  catch { return json(401, { error: 'Unauthorized — sign in again.' }); }

  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) return json(503, { error: 'AI advice is not configured yet. Set the OPENAI_API_KEY environment variable in Cloudflare: Pages project → Settings → Environment variables.' });

  let body;
  try { body = await request.json(); }
  catch { return json(400, { error: 'Invalid request body.' }); }

  const messages = Array.isArray(body.messages) ? body.messages.slice(-20) : [];
  const snapshot = typeof body.snapshot === 'string' ? body.snapshot : '';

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