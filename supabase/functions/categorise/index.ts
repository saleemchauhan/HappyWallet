import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Row = { id?: string; name?: string; date?: string; amount?: number; currency?: string; type?: string };

function extractJsonArray(content: string): Array<Record<string, unknown>> {
  let s = content.trim();
  const fence = s.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('No JSON array found in the assistant reply.');
  const parsed = JSON.parse(s.slice(start, end + 1));
  return Array.isArray(parsed) ? parsed : [];
}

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
    { error: 'AI categorisation is not configured yet. Set the OPENAI_API_KEY secret for this edge function: supabase secrets set OPENAI_API_KEY=sk-…' },
    503,
  );

  let body: { rows?: Row[]; categories?: string[] };
  try { body = await req.json(); } catch { return json({ error: 'Invalid request body.' }, 400); }

  const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 300);
  const cats = (Array.isArray(body.categories) ? body.categories : [])
    .map(c => String(c).trim())
    .filter(c => c && c !== 'uncategorised');
  if (!rows.length) return json({ error: 'No transactions provided to categorise.' }, 400);
  if (!cats.length) return json({ error: 'No categories provided.' }, 400);

  const allowed = [...cats].sort((a, b) => a.localeCompare(b)).map(c => `"${c.replace(/"/g, '')}"`).join(', ');

  const lines = rows.map((r, i) => {
    const amt = Number(r.amount) || 0;
    const sign = amt < 0 ? 'OUT' : 'IN';
    const desc = String(r.name || 'Unknown').replace(/\s+/g, ' ').trim().slice(0, 160) || 'Unknown';
    return `R${i}: ${sign} ${Math.abs(amt).toFixed(2)} ${String(r.currency || '').toUpperCase()} on ${String(r.date || '?')} — ${desc}`;
  });

  const system = [
    'You classify bank statement lines into spending categories.',
    `The only categories you may use are: ${allowed}, and "uncategorised".`,
    'Rules:',
    '- Use the payee description and the amount sign (money out vs money in) to decide what each transaction is for.',
    '- Money in that is salary, wages, payroll, pension or interest belongs to "Income" when that category is allowed.',
    '- If none of the categories fits clearly, use "uncategorised". Never invent a category.',
    '- Reply with ONLY a valid JSON array, one object per input line, echoing each line\'s R-label exactly:',
    '[{"id":"R0","category":"Groceries"},{"id":"R1","category":"Income"}]',
    '- Include every input line exactly once, and use the exact category names from the allowed list.',
  ].join('\n');

  const baseUrl = (Deno.env.get('OPENAI_BASE_URL') || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = Deno.env.get('OPENAI_MODEL') || 'gpt-4o-mini';

  const payload = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: lines.join('\n') },
    ],
    temperature: 0,
    max_tokens: 4096,
  };

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) return json({ error: `The AI provider returned an error (${resp.status}): ${JSON.stringify(data)}` }, 502);

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) return json({ error: 'The AI provider returned an empty reply.' }, 502);

  let suggestions: Array<{ id: string; category: string }> = [];
  try {
    const raw = extractJsonArray(content);
    suggestions = raw
      .map(item => {
        const id = item?.id;
        const category = String(item?.category || '').trim();
        if (id == null) return null;
        const matched = cats.find(c => c.toLowerCase() === category.toLowerCase());
        return { id: String(id), category: matched || 'uncategorised' };
      })
      .filter((s): s is { id: string; category: string } => s !== null);
  } catch (err) {
    return json({ error: `Could not parse the AI reply: ${err instanceof Error ? err.message : err}` }, 502);
  }

  return json({ suggestions, model, usage: data.usage, submitted: rows.length, matched: suggestions.length });
});