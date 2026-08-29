import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authz = req.headers.get('Authorization') ?? '';
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    { global: { headers: { Authorization: authz } }, auth: { persistSession: false } },
  );
  const { data: { user }, error: authError } = await supabase.auth.getUser(authz.replace(/^Bearer\s+/i, ''));
  if (authError || !user) return json({ error: 'Unauthorized — sign in again.' }, 401);

  const apiKey = Deno.env.get('OPENAI_API_KEY');
  if (!apiKey) return json(
    { error: 'The AI assistant is not configured yet. Set the OPENAI_API_KEY secret for this edge function: supabase secrets set OPENAI_API_KEY=sk-…' },
    503,
  );

  let body: { messages?: unknown; snapshot?: unknown };
  try { body = await req.json(); } catch { return json({ error: 'Invalid request body.' }, 400); }

  const messages = Array.isArray(body.messages) ? (body.messages as Array<Record<string, string>>).slice(-20) : [];
  const snapshot = typeof body.snapshot === 'string' ? body.snapshot : '';

  const baseUrl = (Deno.env.get('OPENAI_BASE_URL') || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = Deno.env.get('OPENAI_MODEL') || 'gpt-4o-mini';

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
  if (!resp.ok) return json({ error: `The AI provider returned an error (${resp.status}): ${JSON.stringify(data)}` }, 502);
  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) return json({ error: 'The AI provider returned an empty reply.' }, 502);
  return json({ reply, model, usage: data.usage });
});