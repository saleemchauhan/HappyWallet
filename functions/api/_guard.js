import { verifyIdToken, jsonHeaders } from './_fb-auth.js';

export const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...jsonHeaders, 'Content-Type': 'application/json' } });

// Checks shared by the AI endpoints. Returns { response } when the request must stop, or { body }.
// Only the Firebase user ids in AI_ALLOWED_UIDS (comma separated) may spend the AI provider key;
// sign-up is open, so a valid sign-in alone is not enough.
export async function guard(context, maxBytes) {
  const env = context.env || {};
  const request = context.request;
  const stop = (status, error) => ({ response: reply(status, { error }) });

  if (request.method === 'OPTIONS') return { response: new Response('ok', { status: 200, headers: jsonHeaders }) };
  if (request.method !== 'POST') return stop(405, 'Method not allowed');

  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  let userId;
  try { userId = await verifyIdToken(token, env.FIREBASE_PROJECT_ID || 'happywallet-30b4e'); }
  catch { return stop(401, 'Unauthorized — sign in again.'); }

  const allowed = String(env.AI_ALLOWED_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!allowed.length) return stop(503, 'AI features are switched off until AI_ALLOWED_UIDS is set in Cloudflare (see the README).');
  if (!allowed.includes(userId)) return stop(403, 'AI features are not enabled for this account.');
  if (!env.OPENAI_API_KEY) return stop(503, 'AI features are not configured yet. Set OPENAI_API_KEY in Cloudflare (see the README).');

  if (Number(request.headers.get('content-length')) > maxBytes) return stop(413, 'That request is too large.');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) return stop(413, 'That request is too large.');
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object') throw new Error();
    return { body };
  } catch { return stop(400, 'Invalid request body.'); }
}
