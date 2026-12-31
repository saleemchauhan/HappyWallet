// Pure functions with no browser or Firebase dependencies, so they can be tested with `node --test`.

/* ------------------------------------------------------------- backup */

export const BACKUP_TABLES = ['accounts', 'investments', 'recurring', 'valuations', 'transactions', 'hw_categories', 'snapshots'];

// Gives every backup row a fresh id and points account_id / entity_id at the new ids.
// Fresh ids mean a restore never overwrites a live record, even one owned by another account.
export function remapBackup(dump, newId) {
  const ids = {};
  const tables = {};
  BACKUP_TABLES.forEach(t => {
    ids[t] = new Map();
    tables[t] = (Array.isArray(dump[t]) ? dump[t] : []).map(row => {
      const id = newId(t);
      if (row.id != null) ids[t].set(row.id, id);
      return { ...row, id };
    });
  });
  const linked = (map, old) => map.get(old) ?? old;
  [...tables.recurring, ...tables.transactions].forEach(r => { if (r.account_id != null) r.account_id = linked(ids.accounts, r.account_id); });
  tables.valuations.forEach(v => {
    if (v.entity_id != null) v.entity_id = linked(v.entity_type === 'investment' ? ids.investments : ids.accounts, v.entity_id);
  });
  tables.snapshots.forEach(s => {
    s.items = s.items.map(i => ({ ...i, entity_id: linked(i.kind === 'account' ? ids.accounts : ids.investments, i.entity_id) }));
  });
  return tables;
}

/* ---------------------------------------------------------- snapshots */

// rates: { eurPerGbp, usdPerGbp }
export const toGbp = (amount, currency, rates) => currency === 'GBP' ? amount : amount / (currency === 'USD' ? rates.usdPerGbp : rates.eurPerGbp);

// Uses the exchange rates stored with the snapshot, so a past total never moves.
export const snapshotTotal = (snapshot, kind = null) => snapshot.items
  .filter(i => !kind || i.kind === kind)
  .reduce((sum, i) => sum + toGbp(i.value, i.currency, snapshot.rates), 0);

// Adds `change` to each item (null when the account was not in the previous snapshot, or changed currency).
export function compareSnapshots(snapshot, previous) {
  const before = new Map((previous ? previous.items : []).map(i => [i.entity_id, i]));
  const now = new Set(snapshot.items.map(i => i.entity_id));
  return {
    items: snapshot.items.map(i => {
      const old = before.get(i.entity_id);
      return { ...i, change: old && old.currency === i.currency ? i.value - old.value : null };
    }),
    removed: [...before.values()].filter(i => !now.has(i.entity_id))
  };
}

// The app never asks for account numbers, but one may have been typed into a name.
export const hideNumbers = text => String(text ?? '')
  .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,}(?: ?[A-Z0-9]{1,4})?\b/g, '[number removed]')
  .replace(/(?<!\d)\d{2}-\d{2}-\d{2}(?!\d)/g, '[number removed]')
  .replace(/\d{6,}/g, '[number removed]');

const money = (n, currency) => new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: 2 }).format(n);
const change = (n, currency) => Math.abs(n) < 0.005 ? 'no change' : (n > 0 ? '+' : '') + money(n, currency);
const cell = text => hideNumbers(text).replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map(r => `| ${r.join(' | ')} |`).join('\n');
const KINDS = { account: 'Bank account', investment: 'Investment', pension: 'Pension' };

// Plain Markdown that any AI chat can read. `snapshots` are oldest first; `live` supplies the value log from before the first one.
export function snapshotDocument(snapshots, live = {}) {
  const latest = snapshots.at(-1), previous = snapshots.at(-2);
  const { items, removed } = compareSnapshots(latest, previous);
  const { rates } = latest;
  const out = [
    `# My finances on ${latest.taken_on}`,
    `Balances I recorded by hand. Dates are year-month-day. Totals are in GBP, converted at ${rates.date ? `the European Central Bank rates of ${rates.date}` : 'approximate rates'}: £1 = €${rates.eurPerGbp}, £1 = $${rates.usdPerGbp}. Older snapshots use the rates from their own day.`,
    '## Totals',
    table(['', 'Value in GBP'], [
      ['Net worth', money(snapshotTotal(latest), 'GBP')],
      ['Bank accounts', money(snapshotTotal(latest, 'account'), 'GBP')],
      ['Investments', money(snapshotTotal(latest, 'investment'), 'GBP')],
      ['Pensions', money(snapshotTotal(latest, 'pension'), 'GBP')]
    ]),
    '## Accounts',
    table(['Name', 'Provider', 'Type', 'Interest rate', 'Value', 'Value in GBP', ...(previous ? [`Change since ${previous.taken_on}`] : [])],
      items.map(i => [cell(i.name), cell(i.provider) || '-', KINDS[i.kind], i.interest_rate == null ? '-' : `${i.interest_rate}%`, money(i.value, i.currency), money(toGbp(i.value, i.currency, rates), 'GBP'),
        ...(previous ? [i.change === null ? 'new' : change(i.change, i.currency)] : [])]))
  ];
  if (removed.length) out.push(`In the previous snapshot but not in this one: ${removed.map(i => `${cell(i.name)} (${money(i.value, i.currency)})`).join(', ')}.`);

  if (previous) {
    out.push('## Net worth over time', table(['Date', 'Net worth in GBP', 'Change'],
      snapshots.map((s, n) => [s.taken_on, money(snapshotTotal(s), 'GBP'), n ? change(snapshotTotal(s) - snapshotTotal(snapshots[n - 1]), 'GBP') : '-'])));
    // Latest details win, and accounts that have since gone are kept.
    const known = new Map();
    snapshots.forEach(s => s.items.forEach(i => known.set(i.entity_id, i)));
    out.push('## Each account over time', table(['Date', ...[...known.values()].map(i => cell(i.provider ? `${i.name} (${i.provider})` : i.name))],
      snapshots.map(s => {
        const values = new Map(s.items.map(i => [i.entity_id, i]));
        return [s.taken_on, ...[...known.keys()].map(id => values.has(id) ? money(values.get(id).value, values.get(id).currency) : '-')];
      })));
  }

  const names = new Map([...(live.accounts || []), ...(live.investments || [])].map(r => [r.id, r]));
  const earlier = (live.valuations || []).filter(v => v.recorded_on < snapshots[0].taken_on && names.has(v.entity_id));
  if (earlier.length) {
    out.push('## Values recorded before my first snapshot', table(['Date', 'Name', 'Value'],
      earlier.map(v => [v.recorded_on, cell(names.get(v.entity_id).name), money(Number(v.value), names.get(v.entity_id).currency)])));
  }
  return out.join('\n\n') + '\n';
}
