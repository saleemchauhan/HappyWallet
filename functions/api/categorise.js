import { verifyIdToken, jsonHeaders } from './_fb-auth.js';

function extractJsonArray(content) {
  let s = content.trim();
  const fence = s.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('No JSON array found in the assistant reply.');
  const parsed = JSON.parse(s.slice(start, end + 1));
  return Array.isArray(parsed) ? parsed : [];
}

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
  if (!apiKey) return json(503, { error: 'AI categorisation is not configured yet. Set the OPENAI_API_KEY environment variable in Cloudflare: Pages project → Settings → Environment variables.' });

  let body;
  try { body = await request.json(); }
  catch { return json(400, { error: 'Invalid request body.' }); }

  const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 300);
  const cats = (Array.isArray(body.categories) ? body.categories : [])
    .map(c => String(c).trim())
    .filter(c => c && c !== 'uncategorised');
  if (!rows.length) return json(400, { error: 'No transactions provided to categorise.' });
  if (!cats.length) return json(400, { error: 'No categories provided.' });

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

  const baseUrl = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = env.OPENAI_MODEL || 'gpt-4o-mini';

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
  if (!resp.ok) return json(502, { error: `The AI provider returned an error (${resp.status}): ${JSON.stringify(data)}` });

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) return json(502, { error: 'The AI provider returned an empty reply.' });

  let suggestions = [];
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
      .filter(s => s !== null);
  } catch (err) {
    return json(502, { error: `Could not parse the AI reply: ${err instanceof Error ? err.message : err}` });
  }

  return json(200, { suggestions, model, usage: data.usage, submitted: rows.length, matched: suggestions.length });
}