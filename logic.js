// Pure functions with no browser or Firebase dependencies, so they can be tested with `node --test`.

/* ------------------------------------------------------------ amounts */

// Which character is the decimal separator in one unsigned amount?
// Returns '.', ',', '' (no separator) or null when it cannot be known ("1.234").
function decimalSeparator(s) {
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
  if (dot < 0 && comma < 0) return '';
  if (dot >= 0 && comma >= 0) return dot > comma ? '.' : ',';
  const sep = dot >= 0 ? '.' : ',';
  const other = sep === '.' ? ',' : '.';
  const parts = s.split(sep);
  if (parts.length > 2) return other; // repeated, so it separates thousands
  if (parts[1].length !== 3 || !/^[1-9]\d{0,2}$/.test(parts[0])) return sep;
  return null;
}

const bareAmount = v => String(v ?? '').replace(/[^0-9.,+\-]/g, '').replace(/^[+-]/, '');

// The decimal separator a whole column uses, or null when nothing in it settles the question.
export function detectDecimal(values) {
  let dot = 0, comma = 0;
  values.forEach(v => {
    const d = decimalSeparator(bareAmount(v));
    if (d === '.') dot++;
    else if (d === ',') comma++;
  });
  return dot > comma ? '.' : comma > dot ? ',' : null;
}

// `decimal` (from detectDecimal) only settles ambiguous values such as "1.234";
// without it they are read as thousands, because bank amounts rarely have three decimals.
export function toNumber(v, decimal = null) {
  if (v == null) return NaN;
  const raw = String(v);
  const signed = raw.replace(/[^0-9.,+\-]/g, '');
  const s = bareAmount(raw);
  if (!/\d/.test(s)) return NaN;
  let dec = decimalSeparator(s);
  if (dec === null) dec = decimal || (s.includes('.') ? ',' : '.');
  const thousands = dec === ',' ? '.' : ',';
  const whole = dec ? s.split(dec)[0] : s;
  // A repeated separator must form groups of three; anything else is not an amount.
  if (!s.includes(dec || '\0') && s.includes(thousands) && !/^\d{1,3}([.,]\d{3})+$/.test(whole)) return NaN;
  const n = Number(s.split(thousands).join('').replace(dec || '.', '.'));
  if (!Number.isFinite(n)) return NaN;
  return signed[0] === '-' || /\(.*\)/.test(raw) ? -n : n;
}

/* --------------------------------------------------------- categories */

export const parseKeywords = s => String(s || '').split(/[,;]/).map(x => x.trim().toLowerCase()).filter(Boolean);

// Keywords match from the start of a word, so "sainsbury" finds "SAINSBURYS" but "fee" does not find "coffee".
// Keywords of three characters or fewer must be the whole word (a plural "s" is fine).
export function keywordRegex(kw) {
  const literal = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}${kw.length <= 3 ? 's?(?!\\p{L})' : ''}`, 'iu');
}

// categories: [{ name, keywords }] → rules, longest keyword first.
export function buildRules(categories) {
  return categories
    .flatMap(c => parseKeywords(c.keywords).filter(kw => kw.length >= 3).map(kw => ({ kw, name: c.name, re: keywordRegex(kw) })))
    .sort((a, b) => b.kw.length - a.kw.length);
}

export const matchCategory = (rules, desc) => rules.find(r => r.re.test(String(desc || '')))?.name || 'uncategorised';

/* ------------------------------------------------------------- backup */

export const BACKUP_TABLES = ['accounts', 'investments', 'recurring', 'valuations', 'transactions', 'hw_categories'];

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
  return tables;
}
