import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const $ = id => document.getElementById(id);
let supabase;
const sym = c => ({ EUR: '€', GBP: '£', USD: '$' }[c] || c || '');
const fmt = (v, c, dec = 0) => `${sym(c)}${new Intl.NumberFormat('en-GB', { maximumFractionDigits: dec }).format(Number(v) || 0)}`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const daysInMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => iso(new Date());
const toast = message => {
  const body = typeof message === 'string' ? message : String(message?.message || message);
  const hint = /schema cache|could not load|unknown column|relation [a-z_.]+ does not exist|column [a-z_.]+ does not exist/i.test(body)
    ? ' → Run supabase/migration-repair.sql in your Supabase SQL editor, then retry.'
    : '';
  const el = Object.assign(document.createElement('div'), { className: 'toast', textContent: body + hint });
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
};

const DB = { accounts: [], investments: [], recurring: [] };
let investmentPerfAvailable = false;
const FX = { eurPerGbp: 1.132, gbpPerEur: 0.8834, usdPerGbp: 1.28, gbpPerUsd: 0.7813, date: null, live: false };
const horizon = 30;
const projectMonths = 3;
let modalAddKind = 'investment';
let editing = { kind: null, id: null, row: null };
let manageTab = 'accounts';

/* ------------------------------------------------------------------ auth */

function authGate(setup = false) {
  document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card"><a class="brand" href="#"><span class="brand-mark">H</span><span>Happy Wallet</span></a>${setup ? '<div class="setup-warning">Set your Supabase URL and publishable key in <code>config.js</code> to enable private, cross-device storage.</div>' : ''}<p class="eyebrow">PRIVATE PERSONAL FINANCE</p><h1>Your money. Your private space.</h1><p>Sign in to securely save your data and access it from your phone or computer.</p><button class="google-button" id="authGoogle" type="button">Continue with Google</button><div class="auth-or"><span>or use email</span></div><form id="authForm"><label>Email address<input type="email" id="authEmail" autocomplete="email" required placeholder="you@example.com"></label><label>Password<input type="password" id="authPassword" autocomplete="current-password" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Sign in</button></form><button class="auth-switch" id="authSwitch">New here? Create a private account</button><button class="auth-switch" id="authForgot" type="button">Forgot your password?</button><small>Happy Wallet never shares or sells your financial data.</small></section></div>`);
  if (setup) return;
  let signUp = false;
  $('authGoogle').onclick = async () => {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    if (error) toast(error.message);
  };
  $('authSwitch').onclick = () => { signUp = !signUp; document.querySelector('#authForm button').textContent = signUp ? 'Create account' : 'Sign in'; $('authSwitch').textContent = signUp ? 'Already have an account? Sign in' : 'New here? Create a private account'; };
  $('authForgot').onclick = passwordResetRequestGate;
  $('authForm').onsubmit = async event => {
    event.preventDefault();
    const email = $('authEmail').value, password = $('authPassword').value;
    const { error } = signUp ? await supabase.auth.signUp({ email, password }) : await supabase.auth.signInWithPassword({ email, password });
    if (error) return toast(error.message);
    if (signUp) toast('Check your email to verify your account, then sign in.');
  };
}
function replaceAuthScreen(content) { document.querySelector('.auth-screen')?.remove(); document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card">${content}</section></div>`); }
function passwordResetRequestGate() {
  replaceAuthScreen(`<a class="brand" href="#"><span class="brand-mark">H</span><span>Happy Wallet</span></a><p class="eyebrow">PASSWORD RECOVERY</p><h1>Reset your password</h1><p>Enter the email address for your account and we’ll send a secure reset link.</p><form id="resetRequestForm"><label>Email address<input type="email" id="resetEmail" autocomplete="email" required placeholder="you@example.com"></label><button class="save-button" type="submit">Send reset link</button></form><button class="auth-switch" id="backToSignIn" type="button">Back to sign in</button></section></div>`);
  $('backToSignIn').onclick = authGate;
  $('resetRequestForm').onsubmit = async event => {
    event.preventDefault();
    const { error } = await supabase.auth.resetPasswordForEmail($('resetEmail').value, { redirectTo: window.location.origin });
    if (error) return toast(error.message);
    toast('If an account exists for that email, a reset link is on its way.');
  };
}
function passwordUpdateGate() {
  replaceAuthScreen(`<a class="brand" href="#"><span class="brand-mark">H</span><span>Happy Wallet</span></a><p class="eyebrow">PASSWORD RECOVERY</p><h1>Choose a new password</h1><p>Use a strong password you have not used elsewhere.</p><form id="passwordUpdateForm"><label>New password<input type="password" id="newPassword" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Save new password</button></form></section></div>`);
  $('passwordUpdateForm').onsubmit = async event => {
    event.preventDefault();
    const { error } = await supabase.auth.updateUser({ password: $('newPassword').value });
    if (error) return toast(error.message);
    window.history.replaceState(null, '', window.location.pathname);
    document.querySelector('.auth-screen')?.remove();
    toast('Your password has been updated.');
    await refresh();
  };
}

/* ------------------------------------------------------------------ data */

async function loadRate() {
  try {
    const r = await (await fetch('https://api.frankfurter.app/latest?from=GBP&to=EUR,USD')).json();
    if (r && r.rates) {
      if (r.rates.EUR) { FX.eurPerGbp = r.rates.EUR; FX.gbpPerEur = Number((1 / FX.eurPerGbp).toFixed(4)); }
      if (r.rates.USD) { FX.usdPerGbp = r.rates.USD; FX.gbpPerUsd = Number((1 / FX.usdPerGbp).toFixed(4)); }
      FX.date = r.date || null;
      FX.live = true;
      return;
    }
  } catch { /* offline */ }
  FX.live = false;
}

async function fetchAll() {
  const q = async (table, cols, order) => { const { data, error } = await supabase.from(table).select(cols).order(order); if (error) toast(`Could not load ${table}: ${error.message}`); return data || []; };
  DB.accounts = await q('accounts', 'id,name,institution,balance,country,currency,annual_interest_rate,rate_type,interest_payout_frequency,verification_status,created_at', 'created_at');
  const invCols = 'id,name,provider,market,currency,current_value,purchase_value,purchase_date,account_type,div_yield,verification_status,created_at';
  const baseInvCols = 'id,name,provider,market,currency,current_value,account_type,div_yield,verification_status,created_at';
  const invRes = await supabase.from('investments').select(invCols).order('created_at');
  if (invRes.error && /purchase_value|purchase_date/.test(invRes.error.message)) {
    investmentPerfAvailable = false;
    const fallback = await supabase.from('investments').select(baseInvCols).order('created_at');
    if (fallback.error) toast(`Could not load investments: ${fallback.error.message}`);
    DB.investments = fallback.data || [];
  } else {
    investmentPerfAvailable = !invRes.error;
    if (invRes.error) toast(`Could not load investments: ${invRes.error.message}`);
    DB.investments = invRes.data || [];
  }
  DB.recurring = await q('recurring', 'id,name,kind,amount,currency,frequency,day_of_month,next_due_date,account_id,active,notes,created_at', 'created_at');
  DB.valuations = await q('valuations', 'id,entity_type,entity_id,value,recorded_on,created_at', 'recorded_on');
  DB.transactions = await q('transactions', 'id,account_id,name,amount,currency,transaction_type,category,occurred_on,is_imported', 'occurred_on');
  await loadCategories();
}

function exportBackup() {
  const parts = ['accounts', 'investments', 'recurring', 'valuations', 'transactions', 'hw_categories'];
  const total = parts.reduce((n, k) => n + (DB[k] || []).length, 0);
  if (!total) return toast('Nothing to back up yet — add some data first.');
  const dump = {
    app: 'happywallet',
    version: 1,
    exportedAt: new Date().toISOString(),
    source: 'backup export',
  };
  parts.forEach(k => { dump[k] = (DB[k] || []).map(r => { const o = { ...r }; delete o.user_id; return o; }); });
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `happywallet-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast(`Backup downloaded (${total} records).`);
}

function latestValuation(type, id) {
  const list = DB.valuations
    .filter(v => v.entity_type === type && v.entity_id === id)
    .sort((a, b) => a.recorded_on < b.recorded_on ? -1 : a.recorded_on > b.recorded_on ? 1 : a.created_at < b.created_at ? -1 : 1);
  return list[list.length - 1] || null;
}

function investmentGain(inv) {
  const cost = Number(inv.purchase_value);
  if (!Number.isFinite(cost) || cost <= 0) return { has: false };
  const gain = Number(inv.current_value) - cost;
  return { has: true, gain, pct: (gain / cost) * 100 };
}

function gainHtml(inv) {
  const g = investmentGain(inv);
  if (!g.has) return '';
  const cls = g.gain >= 0 ? 'pos' : 'neg';
  const arrow = g.gain >= 0 ? '↗' : '↘';
  return `<span class="inv-gain ${cls}">${arrow} ${fmt(Math.abs(g.gain), inv.currency, 0)} (${g.pct >= 0 ? '+' : ''}${g.pct.toFixed(1)}%)</span>`;
}

async function recordValuation(type, entityId, value, recordedOn) {
  const { error } = await supabase.from('valuations').insert({
    user_id: (await supabase.auth.getUser()).data.user.id,
    entity_type: type, entity_id: entityId,
    value: Number(value), recorded_on: recordedOn
  });
  if (error) toast(`Value recorded but log failed: ${error.message}`);
}

async function refresh() { await Promise.all([loadRate(), fetchAll()]); render(); }

/* ------------------------------------------------------- projections */

function occurrencesBetween(item, from, days) {
  const out = [];
  const end = addDays(from, days).getTime();
  const f = item.frequency;
  if (f === 'custom') {
    if (item.next_due_date) { const d = parseDate(item.next_due_date); if (d >= from && d.getTime() < end) out.push(d); }
    return out;
  }
  if (f === 'monthly') {
    const anchor = item.day_of_month || (item.next_due_date ? Number(item.next_due_date.slice(8, 10)) : 1);
    if (!anchor) return out;
    for (let k = 0; k < days; k++) { const d = addDays(from, k); if (Math.min(anchor, daysInMonth(d)) === d.getDate()) out.push(d); }
    return out;
  }
  const seed = item.next_due_date ? parseDate(item.next_due_date) : null;
  if (!seed) return out;
  const step = f === 'weekly' ? 7 : f === 'yearly' ? 365 : 0;
  if (!step) return out;
  let t = new Date(seed);
  while (t.getTime() < end) { if (t >= from) out.push(new Date(t)); t = addDays(t, step); }
  return out;
}

function interestEvents(account, from, days) {
  const out = [];
  const pct = Number(account.annual_interest_rate || 0) / 100;
  const freq = account.interest_payout_frequency;
  if (!pct || !freq) return out;
  const bal = Number(account.balance);
  if (freq === 'daily') {
    const amt = bal * pct / 365;
    for (let k = 0; k < days; k++) if (amt > 0.005) out.push({ date: addDays(from, k), amount: amt, sign: 1, label: 'Interest' });
  } else if (freq === 'weekly') {
    const sd = parseDate(iso(new Date(account.created_at)).slice(0, 10));
    const offset = (sd.getDay() + 7 - from.getDay()) % 7;
    const amt = bal * pct / 52;
    if (amt > 0.005) for (let k = offset; k < days; k += 7) out.push({ date: addDays(from, k), amount: amt, sign: 1, label: 'Interest' });
  } else if (freq === 'monthly') {
    const amt = bal * pct / 12;
    for (let k = 1; k < days; k++) { const d = addDays(from, k); if (amt > 0.005 && d.getMonth() !== addDays(d, 1).getMonth()) out.push({ date: d, amount: amt, sign: 1, label: 'Interest' }); }
  } else if (freq === 'yearly') {
    const sd = parseDate(iso(new Date(account.created_at)).slice(0, 10));
    for (let k = 0; k < days; k++) { const d = addDays(from, k); if (d.getMonth() === sd.getMonth() && d.getDate() === sd.getDate()) { const amt = bal * pct; if (amt > 0.005) out.push({ date: d, amount: amt, sign: 1, label: 'Interest' }); } }
  }
  return out;
}

function eventsFor(account, from, days) {
  const ev = [];
  DB.recurring.filter(r => r.active && r.account_id === account.id && r.currency === account.currency).forEach(r => {
    const sign = r.kind === 'salary' ? 1 : -1;
    occurrencesBetween(r, from, days).forEach(d => ev.push({ date: d, amount: Number(r.amount), sign, label: r.name }));
  });
  interestEvents(account, from, days).forEach(e => ev.push(e));
  return ev;
}

function currencyFlow(currency, days) {
  let inT = 0, outT = 0;
  DB.accounts.filter(a => a.currency === currency && a.verification_status !== 'archived').forEach(a => eventsFor(a, startOfToday(), days).forEach(e => e.sign > 0 ? inT += e.amount : outT += e.amount));
  return { in: inT, out: outT, net: inT - outT };
}

const toGbp = (amount, c) => c === 'GBP' ? amount : c === 'USD' ? amount * FX.gbpPerUsd : amount * FX.gbpPerEur;
const monthLabel = k => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1).toLocaleString('en-GB', { month: 'short' });

function monthlyBuckets(account, months) {
  const start = startOfToday();
  const buckets = [];
  let bal = Number(account.balance);
  for (let m = 0; m < months; m++) {
    const first = new Date(start.getFullYear(), start.getMonth() + m, 1);
    const from = m === 0 ? start : first;
    const dim = daysInMonth(first);
    const days = m === 0 ? dim - start.getDate() + 1 : dim;
    const byDay = new Map();
    eventsFor(account, from, days).forEach(e => {
      const k = iso(e.date);
      byDay.set(k, (byDay.get(k) || 0) + e.sign * e.amount);
    });
    const net = [...byDay.values()].reduce((s, n) => s + n, 0);
    let running = bal, min = bal;
    [...byDay.keys()].sort().forEach(k => { running += byDay.get(k); min = Math.min(min, running); });
    bal += net;
    buckets.push({ key: `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`, label: m === 0 ? 'This month' : monthLabel(`${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`), net, min, end: bal });
  }
  return buckets;
}

/* ----------------------------------------------------------- overview */

function getSnapshot() {
  const currencies = new Set();
  DB.accounts.filter(a => a.verification_status !== 'archived').forEach(a => currencies.add(a.currency));
  DB.investments.filter(i => i.verification_status !== 'archived').forEach(i => currencies.add(i.currency));
  
  const perCur = {};
  [...currencies].forEach(c => {
    perCur[c] = {
      cash: DB.accounts.filter(a => a.verification_status === 'verified' && a.currency === c).reduce((s, a) => s + Number(a.balance), 0),
      invested: DB.investments.filter(i => i.verification_status === 'verified' && i.currency === c).reduce((s, i) => s + Number(i.current_value), 0)
    };
  });
  
  const gbpTotal = [...currencies].reduce((s, c) => s + toGbp(perCur[c].cash + perCur[c].invested, c), 0);
  
  return {
    date: todayISO(),
    netWorth: gbpTotal,
    perCurrency: perCur
  };
}

function getPreviousSnapshot() {
  try {
    const stored = localStorage.getItem('hw_snapshots');
    if (!stored) return null;
    const snapshots = JSON.parse(stored);
    const thirtyDaysAgo = iso(addDays(startOfToday(), -30));
    const closest = snapshots.filter(s => s.date <= thirtyDaysAgo).sort((a, b) => b.date.localeCompare(a.date))[0];
    return closest || null;
  } catch { return null; }
}

function saveSnapshot(snapshot) {
  try {
    const stored = localStorage.getItem('hw_snapshots');
    let snapshots = stored ? JSON.parse(stored) : [];
    snapshots = snapshots.filter(s => s.date !== snapshot.date);
    snapshots.push(snapshot);
    snapshots = snapshots.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 90);
    localStorage.setItem('hw_snapshots', JSON.stringify(snapshots));
  } catch {}
}

function renderOverview() {
  const currencies = new Set();
  DB.accounts.filter(a => a.verification_status !== 'archived').forEach(a => currencies.add(a.currency));
  DB.investments.filter(i => i.verification_status !== 'archived').forEach(i => currencies.add(i.currency));

  const fxParts = [];
  if (currencies.size) {
    if (currencies.has('GBP') && currencies.has('EUR')) fxParts.push(`£1 = €${FX.eurPerGbp.toFixed(4)}`, `€1 = £${FX.gbpPerEur.toFixed(4)}`);
    else if (currencies.has('EUR')) fxParts.push(`€1 = £${FX.gbpPerEur.toFixed(4)}`);
    else if (currencies.has('GBP')) fxParts.push(`£1 = €${FX.eurPerGbp.toFixed(4)}`);
    if (currencies.has('USD')) fxParts.push(`£1 = $${FX.usdPerGbp.toFixed(4)}`);
  }
  $('fxStrip').innerHTML = fxParts.length
    ? `<span class="fx-pair">${fxParts.join('</span><span class="fx-pair">')}</span><span class="fx-note">ECB reference${FX.live ? '' : ' (offline, cached rate)'} · ${FX.date || '—'}</span>`
    : '<span class="fx-note">Add an account to see currencies.</span>';
  $('fxNote').textContent = FX.live ? `Reference rate (ECB) · ${FX.date}` : 'Reference rate unavailable offline — using a cached rate.';

  const perCur = {};
  [...currencies].forEach(c => {
    perCur[c] = {
      cash: DB.accounts.filter(a => a.verification_status === 'verified' && a.currency === c).reduce((s, a) => s + Number(a.balance), 0),
      invested: DB.investments.filter(i => i.verification_status === 'verified' && i.currency === c).reduce((s, i) => s + Number(i.current_value), 0)
    };
  });
  const gbpTotal = [...currencies].reduce((s, c) => s + toGbp(perCur[c].cash + perCur[c].invested, c), 0);
  
  const currentSnapshot = getSnapshot();
  const prevSnapshot = getPreviousSnapshot();
  
  const netWorthDelta = prevSnapshot ? gbpTotal - prevSnapshot.netWorth : 0;
  const netWorthDeltaPct = prevSnapshot && prevSnapshot.netWorth > 0 ? (netWorthDelta / prevSnapshot.netWorth * 100) : 0;
  
  $('netWorthTotal').hidden = !currencies.size;
  if (currencies.size) {
    const deltaHtml = prevSnapshot ? `<span class="net-delta ${netWorthDelta >= 0 ? 'positive' : 'negative'}">${netWorthDelta >= 0 ? '↑' : '↓'} ${fmt(Math.abs(netWorthDelta), 'GBP', 0)} (${Math.abs(netWorthDeltaPct).toFixed(1)}%) vs last month</span>` : '';
    const perf = DB.investments.filter(i => i.verification_status === 'verified' && Number(i.purchase_value) > 0);
    const retGbp = perf.reduce((s, i) => s + toGbp(Number(i.current_value) - Number(i.purchase_value), i.currency), 0);
    const costGbp = perf.reduce((s, i) => s + toGbp(Number(i.purchase_value), i.currency), 0);
    const retPct = costGbp > 0 ? (retGbp / costGbp) * 100 : 0;
    const retHtml = perf.length ? `<div class="net-return ${retGbp >= 0 ? 'pos' : 'neg'}">Invested growth (cost basis): ${retGbp >= 0 ? '↗' : '↘'} ${fmt(Math.abs(retGbp), 'GBP', 0)} (${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%) all-time</div>` : '';
    $('netWorthTotal').innerHTML = `<div class="net-label">Total net worth <span class="net-conv">converted to £ using ${FX.live ? `ECB rates · ${FX.date}` : 'cached rates (offline)'}</span></div><div class="net-value">${fmt(gbpTotal, 'GBP', 0)}${deltaHtml}</div>${retHtml}`;
  }
  
  saveSnapshot(currentSnapshot);
  
  $('currencyGrid').replaceChildren();
  [...currencies].forEach(c => {
    const { cash, invested } = perCur[c];
    const total = cash + invested;
    
    const prevCash = prevSnapshot && prevSnapshot.perCurrency[c] ? prevSnapshot.perCurrency[c].cash : 0;
    const prevInvested = prevSnapshot && prevSnapshot.perCurrency[c] ? prevSnapshot.perCurrency[c].invested : 0;
    const prevTotal = prevCash + prevInvested;
    
    const cashDelta = cash - prevCash;
    const investedDelta = invested - prevInvested;
    const totalDelta = total - prevTotal;
    
    const card = document.createElement('article');
    card.className = 'currency-card' + (c === 'EUR' ? ' primary' : '');
    card.innerHTML = `<div class="currency-head"><span class="cc-flag">${c}</span><span class="cc-name">${esc(c === 'EUR' ? 'Euro' : c === 'GBP' ? 'Pound sterling' : c)}</span></div><div class="cc-net">${fmt(total, c)}${prevSnapshot && totalDelta !== 0 ? ` <span class="cc-delta ${totalDelta >= 0 ? 'pos' : 'neg'}">${totalDelta >= 0 ? '↑' : '↓'}${fmt(Math.abs(totalDelta), c, 0)}</span>` : ''}<small>net worth</small></div><div class="cc-lines"><span>Cash & equivalents</span><b>${fmt(cash, c)}${prevSnapshot && cashDelta !== 0 ? ` <small class="${cashDelta >= 0 ? 'delta-pos' : 'delta-neg'}">${cashDelta >= 0 ? '+' : ''}${fmt(cashDelta, c, 0)}</small>` : ''}</b></div><div class="cc-lines"><span>Invested & pensions</span><b>${fmt(invested, c)}${prevSnapshot && investedDelta !== 0 ? ` <small class="${investedDelta >= 0 ? 'delta-pos' : 'delta-neg'}">${investedDelta >= 0 ? '+' : ''}${fmt(investedDelta, c, 0)}</small>` : ''}</b></div>`;
    $('currencyGrid').append(card);
  });

  const flagged = DB.accounts.filter(a => a.verification_status !== 'archived' && monthlyBuckets(a, projectMonths + 1).some(x => x.min < -0.005 || x.end < -0.005));
  const flows = [...currencies].map(c => ({ c, ...currencyFlow(c, 90) }));
  $('cashflowStrip').innerHTML = `<div class="summary-head"><h3>Next ${projectMonths} months</h3><span class="fx-note">Recurring payments & interest</span></div>` +
    flows.map(f => `<div class="flow-line"><span>${f.c}</span><span class="in">+${fmt(f.in)} in</span><span class="out">−${fmt(f.out)} out</span><b>net ${fmt(f.net, f.c)}</b></div>`).join('') +
    (flagged.length ? `<div class="flow-warn">⚠ ${flagged.length} account${flagged.length === 1 ? '' : 's'} could dip below zero in the next ${projectMonths} months — <button class="more" data-view="cashflow">see full projection</button></div>` : '');

  renderAccountsList();
  renderProvidersList();

  const drafts = DB.accounts.length + DB.investments.length
    - DB.accounts.filter(a => a.verification_status === 'verified').length
    - DB.investments.filter(i => i.verification_status === 'verified').length;
  if (drafts) {
    $('attentionCard').hidden = false;
    $('attentionText').textContent = `${drafts} saved item${drafts === 1 ? '' : 's'} need${drafts === 1 ? 's' : ''} review before inclusion in totals.`;
  } else $('attentionCard').hidden = true;
}

function renderAccountsList() {
  const list = $('accountsList');
  list.replaceChildren();
  const visible = DB.accounts.filter(a => a.verification_status !== 'archived');
  if (!visible.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'No bank accounts yet — add one in Manage.'; list.append(e); return; }
  visible.forEach(a => {
    const row = document.createElement('div');
    row.className = 'account-row clickable';
    row.onclick = () => openAccountModal(a);
    const logo = document.createElement('div'); logo.className = 'bank-logo'; logo.textContent = (a.institution || a.name).slice(0, 1).toUpperCase();
    const copy = document.createElement('div'); copy.className = 'm-copy';
    const name = document.createElement('strong'); name.textContent = a.name;
    const small = document.createElement('small');
    small.textContent = [a.institution, a.country, a.annual_interest_rate != null ? `${Number(a.annual_interest_rate).toFixed(2)}%${a.rate_type ? ' ' + a.rate_type : ''}` : null, a.verification_status === 'draft' ? 'Needs review' : null].filter(Boolean).join(' · ');
    copy.append(name, small);
    const bal = document.createElement('span'); bal.className = 'm-balance'; bal.textContent = fmt(a.balance, a.currency);
    row.append(logo, copy, bal);
    list.append(row);
  });
}

function renderProvidersList() {
  const list = $('providersList');
  list.replaceChildren();
  const rows = DB.investments.filter(i => i.verification_status !== 'archived');
  if (!rows.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'No investments or pensions yet — add them in Manage.'; list.append(e); return; }
  const groups = new Map();
  rows.forEach(i => { const k = i.provider || '—'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
  groups.forEach((items, provider) => {
    const sums = new Map();
    items.forEach(i => sums.set(i.currency, (sums.get(i.currency) || 0) + Number(i.current_value)));
    const total = [...sums].map(([c, v]) => fmt(v, c)).join(' + ');
    const g = document.createElement('div'); g.className = 'provider-group';
    g.innerHTML = `<div class="provider-head"><span class="provider-name">${esc(provider)}</span><small>${items.length} · ${esc(total)}</small></div>`;
    const inner = document.createElement('div');
    items.forEach(i => {
      const r = document.createElement('div'); r.className = 'manage-row clickable';
      r.onclick = () => openInvestmentModal(i);
      const copy = document.createElement('div'); copy.className = 'm-copy';
      const strong = document.createElement('strong'); strong.textContent = i.name;
      const small = document.createElement('small'); small.textContent = `${i.account_type === 'pension' ? 'Pension' : 'Investment'} · ${i.market || '—'}${i.verification_status === 'draft' ? ' · Needs review' : ''}`;
      copy.append(strong, small);
      const bal = document.createElement('span'); bal.className = 'm-balance'; bal.innerHTML = `${fmt(i.current_value, i.currency)}${gainHtml(i)}`;
      r.append(copy, bal);
      inner.append(r);
    });
    g.append(inner);
    list.append(g);
  });
}

/* ----------------------------------------------------------- cashflow */

function renderCashflow() {
  const currencies = new Set(DB.accounts.filter(a => a.verification_status !== 'archived').map(a => a.currency));
  
  // Calculate savings metrics for the header
  const last30Data = getSpendingData(30);
  const savingsRate = last30Data.totalIncome > 0 ? ((last30Data.totalIncome - last30Data.totalExpense) / last30Data.totalIncome * 100) : 0;
  const liquidCash = DB.accounts.filter(a => a.verification_status === 'verified' && a.type === 'CHECKING').reduce((s, a) => toGbp(Number(a.balance), a.currency), 0);
  const monthlyExpense = last30Data.totalExpense;
  const emergencyMonths = monthlyExpense > 0 ? liquidCash / monthlyExpense : 0;
  
  $('flowSummary').replaceChildren();
  
  // Add savings metrics card first
  if (last30Data.totalIncome > 0 || last30Data.totalExpense > 0) {
    const metricsCard = document.createElement('article');
    metricsCard.className = 'currency-card metrics-card';
    metricsCard.innerHTML = `
      <div class="currency-head"><span class="cc-flag">📊</span><span class="cc-name">Financial health</span></div>
      <div class="cc-lines"><span>Savings rate (last 30 days)</span><b class="${savingsRate < 10 ? 'warn' : savingsRate < 20 ? '' : 'good'}">${savingsRate.toFixed(1)}%</b></div>
      <div class="cc-lines"><span>Emergency fund coverage</span><b class="${emergencyMonths < 3 ? 'warn' : emergencyMonths < 6 ? '' : 'good'}">${emergencyMonths.toFixed(1)} months</b></div>
      <small class="metrics-hint">${
        savingsRate < 10 ? 'Aim to save 10-20% of income. ' : 
        savingsRate < 20 ? 'Good progress! ' : 
        'Excellent savings rate! '
      }${
        emergencyMonths < 3 ? 'Build 3-6 months of expenses in liquid cash.' :
        emergencyMonths < 6 ? 'Good emergency fund. Consider 6 months coverage.' :
        'Strong emergency fund.'
      }</small>
    `;
    $('flowSummary').append(metricsCard);
  }
  
  [...currencies].forEach(c => {
    const f = currencyFlow(c, 90);
    const card = document.createElement('article'); card.className = 'currency-card';
    card.innerHTML = `<div class="currency-head"><span class="cc-flag">${c}</span><span class="cc-name">Next ${projectMonths} months</span></div><div class="cc-net">${fmt(f.net, c, 2)}<small>projected net</small></div><div class="cc-lines"><span>Incoming</span><b class='in'>+${fmt(f.in, c, 2)}</b></div><div class="cc-lines"><span>Outgoing</span><b>−${fmt(f.out, c, 2)}</b></div>`;
    $('flowSummary').append(card);
  });
  if (!currencies.size) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'Add a bank account to start projecting cash flow.'; $('flowSummary').append(e); }

  const proj = $('projectionsList');
  proj.replaceChildren();
  const accounts = DB.accounts.filter(a => a.verification_status !== 'archived');
  if (!accounts.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'No accounts to project.'; proj.append(e); }
  accounts.forEach(a => {
    const b = monthlyBuckets(a, projectMonths);
    const row = document.createElement('div'); row.className = 'proj-row';
    const copy = document.createElement('div'); copy.className = 'm-copy';
    const strong = document.createElement('strong'); strong.textContent = a.name;
    const small = document.createElement('small'); small.textContent = `${fmt(a.balance, a.currency)} today`;
    copy.append(strong, small);
    row.append(copy);
    b.forEach(x => {
      const cell = document.createElement('div'); cell.className = 'proj-cell' + (x.min < -0.005 || x.end < -0.005 ? ' warn' : '');
      const bb = document.createElement('b'); bb.textContent = x.label;
      const s = document.createElement('span'); s.textContent = `${x.net > 0 ? '+' : ''}${fmt(x.net, a.currency, 0)} · ${fmt(x.end, a.currency, 0)}`;
      cell.append(bb, s);
      row.append(cell);
    });
    const neg = b.filter(x => x.min < -0.005 || x.end < -0.005);
    const flag = document.createElement('span');
    flag.className = neg.length ? 'proj-flag' : 'proj-flag good';
    flag.textContent = neg.length ? `⚠ ${neg.length} month${neg.length === 1 ? '' : 's'} < 0` : 'OK';
    row.append(flag);
    proj.append(row);
  });

  const rec = $('recurringList');
  rec.replaceChildren();
  const items = [...DB.recurring].sort((a, b) => (a.kind === 'salary' ? -1 : 1) - (b.kind === 'salary' ? -1 : 1));
  if (!items.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'Nothing scheduled yet. Add your salary or a direct debit.'; rec.append(e); }
  items.forEach(r => {
    const acc = DB.accounts.find(a => a.id === r.account_id);
    const row = document.createElement('div'); row.className = 'rec-row' + (r.active ? '' : ' off');
    const chip = document.createElement('span'); chip.className = 'rec-kind ' + r.kind + (r.active ? '' : ' off'); chip.textContent = r.kind.replace('_', ' ');
    const copy = document.createElement('div'); copy.className = 'm-copy';
    const strong = document.createElement('strong'); strong.textContent = r.name;
    const small = document.createElement('small'); small.textContent = `monthly · ${acc ? acc.name : '—'}${r.active ? '' : ' · paused'}`;
    copy.append(strong, small);
    const amt = document.createElement('span'); amt.className = 'm-balance' + (r.kind === 'salary' ? ' income' : ''); amt.textContent = `${r.kind === 'salary' ? '+' : '−'}${fmt(r.amount, r.currency)}`;
    const actions = document.createElement('div'); actions.className = 'm-actions';
    const ed = document.createElement('button'); ed.textContent = 'Edit'; ed.onclick = () => openRecurringModal(r);
    const tg = document.createElement('button'); tg.textContent = r.active ? 'Pause' : 'Resume'; tg.onclick = () => toggleRecurring(r);
    const del = document.createElement('button'); del.className = 'delete'; del.textContent = 'Delete'; del.onclick = () => deleteRow('recurring', r);
    actions.append(ed, tg, del);
    row.append(chip, copy, amt, actions);
    rec.append(row);
  });
}

/* ----------------------------------------------------------- spending */

let spendingPeriod = 30;

function getSpendingData(days) {
  const cutoff = addDays(startOfToday(), -days);
  const txs = DB.transactions.filter(t => parseDate(t.occurred_on) >= cutoff);
  
  const expenses = txs.filter(t => t.transaction_type === 'expense');
  const income = txs.filter(t => t.transaction_type === 'income');
  
  const byCategory = {};
  expenses.forEach(t => {
    const cat = t.category || 'uncategorised';
    if (!byCategory[cat]) byCategory[cat] = { total: 0, count: 0, transactions: [] };
    byCategory[cat].total += Number(t.amount);
    byCategory[cat].count++;
    byCategory[cat].transactions.push(t);
  });
  
  const totalExpense = expenses.reduce((s, t) => s + Number(t.amount), 0);
  const totalIncome = income.reduce((s, t) => s + Number(t.amount), 0);
  
  return { expenses, income, byCategory, totalExpense, totalIncome, txs };
}

function renderSpending() {
  const data = getSpendingData(spendingPeriod);
  const prevData = getSpendingData(spendingPeriod * 2);
  const prevPeriodExpense = prevData.expenses.filter(t => parseDate(t.occurred_on) < addDays(startOfToday(), -spendingPeriod)).reduce((s, t) => s + Number(t.amount), 0);
  
  const savingsRate = data.totalIncome > 0 ? ((data.totalIncome - data.totalExpense) / data.totalIncome * 100) : 0;
  const expenseChange = prevPeriodExpense > 0 ? ((data.totalExpense - prevPeriodExpense) / prevPeriodExpense * 100) : 0;
  
  const avgDailyExpense = data.totalExpense / spendingPeriod;
  
  // Calculate emergency fund coverage
  const liquidCash = DB.accounts.filter(a => a.verification_status === 'verified' && a.type === 'CHECKING').reduce((s, a) => toGbp(Number(a.balance), a.currency), 0);
  const monthlyExpense = getSpendingData(30).totalExpense;
  const emergencyMonths = monthlyExpense > 0 ? liquidCash / monthlyExpense : 0;
  
  const summary = $('spendingSummary');
  summary.innerHTML = `
    <div class="spending-cards">
      <div class="spending-card">
        <div class="sc-label">Total spending</div>
        <div class="sc-value">£${data.totalExpense.toFixed(0)}</div>
        <div class="sc-delta ${expenseChange > 0 ? 'negative' : 'positive'}">${expenseChange > 0 ? '↑' : '↓'} ${Math.abs(expenseChange).toFixed(1)}% vs previous period</div>
      </div>
      <div class="spending-card">
        <div class="sc-label">Savings rate</div>
        <div class="sc-value">${savingsRate.toFixed(1)}%</div>
        <div class="sc-meta">${savingsRate < 10 ? 'Aim for 10-20%' : savingsRate < 20 ? 'Good progress' : 'Excellent'}</div>
      </div>
      <div class="spending-card">
        <div class="sc-label">Daily average</div>
        <div class="sc-value">£${avgDailyExpense.toFixed(0)}</div>
        <div class="sc-meta">£${(avgDailyExpense * 7).toFixed(0)}/week · £${(avgDailyExpense * 30).toFixed(0)}/month</div>
      </div>
      <div class="spending-card ${emergencyMonths < 3 ? 'warning' : ''}">
        <div class="sc-label">Emergency fund</div>
        <div class="sc-value">${emergencyMonths.toFixed(1)} months</div>
        <div class="sc-meta">${emergencyMonths < 3 ? 'Aim for 3-6 months' : 'Well covered'}</div>
      </div>
    </div>
  `;
  
  const breakdown = $('categoryBreakdown');
  breakdown.replaceChildren();
  const categories = Object.entries(data.byCategory).sort((a, b) => b[1].total - a[1].total);
  
  if (!categories.length) {
    const e = document.createElement('p');
    e.className = 'empty';
    e.textContent = 'No spending data yet. Import statements to see your spending breakdown.';
    breakdown.append(e);
  } else {
    categories.forEach(([cat, info]) => {
      const pct = data.totalExpense > 0 ? (info.total / data.totalExpense * 100) : 0;
      const row = document.createElement('div');
      row.className = 'category-row';
      row.innerHTML = `
        <div class="cat-info">
          <strong>${esc(cat)}</strong>
          <small>${info.count} transaction${info.count === 1 ? '' : 's'}</small>
        </div>
        <div class="cat-bar">
          <div class="cat-fill" style="width: ${pct}%"></div>
        </div>
        <div class="cat-amount">
          <b>£${info.total.toFixed(0)}</b>
          <small>${pct.toFixed(1)}%</small>
        </div>
      `;
      breakdown.append(row);
    });
  }
  
  const topExp = $('topExpenses');
  topExp.replaceChildren();
  const topTxs = [...data.expenses].sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 10);
  
  if (!topTxs.length) {
    const e = document.createElement('p');
    e.className = 'empty';
    e.textContent = 'No expenses yet.';
    topExp.append(e);
  } else {
    topTxs.forEach(t => {
      const acc = DB.accounts.find(a => a.id === t.account_id);
      const row = document.createElement('div');
      row.className = 'top-expense-row';
      row.innerHTML = `
        <div class="te-date">${t.occurred_on}</div>
        <div class="te-info">
          <strong>${esc(t.name)}</strong>
          <small>${acc ? acc.name : '—'} · ${t.category || 'uncategorised'}</small>
        </div>
        <div class="te-amount">£${Number(t.amount).toFixed(2)}</div>
      `;
      topExp.append(row);
    });
  }
  
  const trends = $('spendingTrends');
  const last30 = getSpendingData(30).totalExpense;
  const prev30 = getSpendingData(60).expenses.filter(t => parseDate(t.occurred_on) < addDays(startOfToday(), -30)).reduce((s, t) => s + Number(t.amount), 0);
  const prev60 = getSpendingData(90).expenses.filter(t => parseDate(t.occurred_on) < addDays(startOfToday(), -60)).reduce((s, t) => s + Number(t.amount), 0);
  
  trends.innerHTML = `
    <div class="trend-comparison">
      <div class="trend-bar">
        <div class="trend-label">Last 30 days</div>
        <div class="trend-visual">
          <div class="trend-fill" style="width: 100%"></div>
          <span>£${last30.toFixed(0)}</span>
        </div>
      </div>
      <div class="trend-bar">
        <div class="trend-label">Previous 30 days</div>
        <div class="trend-visual">
          <div class="trend-fill" style="width: ${prev30 > 0 ? (prev30 / last30 * 100) : 0}%"></div>
          <span>£${prev30.toFixed(0)}</span>
        </div>
      </div>
      <div class="trend-bar">
        <div class="trend-label">30 days before that</div>
        <div class="trend-visual">
          <div class="trend-fill" style="width: ${prev60 > 0 && last30 > 0 ? (prev60 / last30 * 100) : 0}%"></div>
          <span>£${prev60.toFixed(0)}</span>
        </div>
      </div>
    </div>
    <p class="trend-insight">${
      last30 > prev30 * 1.1 ? `Your spending increased by ${((last30 - prev30) / prev30 * 100).toFixed(1)}% compared to the previous period.` :
      last30 < prev30 * 0.9 ? `Great! You reduced spending by ${((prev30 - last30) / prev30 * 100).toFixed(1)}% compared to the previous period.` :
      'Your spending is relatively stable compared to the previous period.'
    }</p>
  `;
}

/* ------------------------------------------------------------- manage */

function switchManageTab(tab) {
  manageTab = tab;
  document.querySelectorAll('.manage-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('tab-accounts').hidden = tab !== 'accounts';
  $('tab-investments').hidden = tab !== 'investments';
  $('tab-pensions').hidden = tab !== 'pensions';
  $('tab-categories').hidden = tab !== 'categories';
}

function renderManage() {
  renderManageAccounts();
  renderManageGrouped('manageInvestments', DB.investments.filter(i => i.account_type !== 'pension'));
  renderManageGrouped('managePensions', DB.investments.filter(i => i.account_type === 'pension'));
  renderCategories();
}

function groupBadge(status) { const el = document.createElement('span'); el.className = `status-badge ${status}`; el.textContent = status; return el; }

function renderManageAccounts() {
  const list = $('manageAccounts'); list.replaceChildren();
  if (!DB.accounts.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'No bank accounts yet.'; list.append(e); return; }
  DB.accounts.forEach(a => {
    const row = document.createElement('div'); row.className = 'manage-row';
    const logo = document.createElement('div'); logo.className = 'bank-logo'; logo.textContent = (a.institution || a.name).slice(0, 1).toUpperCase();
    const copy = document.createElement('div'); copy.className = 'm-copy';
    const strong = document.createElement('strong'); strong.textContent = a.name;
    const small = document.createElement('small');
    const lv = latestValuation('account', a.id);
    small.textContent = [a.institution, a.country, a.currency, a.annual_interest_rate != null ? `${Number(a.annual_interest_rate).toFixed(2)}%` : null, a.interest_payout_frequency ? `interest ${a.interest_payout_frequency}` : null, lv ? `updated ${lv.recorded_on}` : null].filter(Boolean).join(' · ');
    copy.append(strong, small);
    const bal = document.createElement('span'); bal.className = 'm-balance'; bal.textContent = fmt(a.balance, a.currency);
    const actions = document.createElement('div'); actions.className = 'm-actions';
    const ed = document.createElement('button'); ed.textContent = 'Edit'; ed.onclick = () => openAccountModal(a);
    const st = document.createElement('button'); st.textContent = 'Statement'; st.onclick = () => openStatementsPage(a);
    actions.append(ed, st);
    if (a.verification_status === 'draft') { const v = document.createElement('button'); v.className = 'verify'; v.textContent = 'Verify'; v.onclick = () => setVerified('account', a); actions.append(v); }
    const del = document.createElement('button'); del.className = 'delete'; del.textContent = 'Delete'; del.onclick = () => deleteRow('account', a);
    actions.append(del);
    row.append(logo, copy, bal, groupBadge(a.verification_status), actions);
    list.append(row);
  });
}

function renderManageGrouped(containerId, rows) {
  const list = $(containerId); list.replaceChildren();
  if (!rows.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = containerId === 'managePensions' ? 'No pensions yet.' : 'No investments yet.'; list.append(e); return; }
  const groups = new Map();
  rows.forEach(i => { const k = i.provider || '—'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
  groups.forEach((items, provider) => {
    const g = document.createElement('div'); g.className = 'provider-group';
    const head = document.createElement('div'); head.className = 'provider-head';
    const span = document.createElement('span'); span.className = 'provider-name'; span.textContent = provider;
    head.append(span);
    g.append(head);
    items.forEach(i => {
      const row = document.createElement('div'); row.className = 'manage-row';
      const copy = document.createElement('div'); copy.className = 'm-copy';
      const strong = document.createElement('strong'); strong.textContent = i.name;
      const small = document.createElement('small');
      const lv = latestValuation('investment', i.id);
      small.textContent = [i.market || '—', i.currency, i.div_yield != null ? `yield ${Number(i.div_yield).toFixed(2)}%` : null, lv ? `updated ${lv.recorded_on}` : null].filter(Boolean).join(' · ');
      copy.append(strong, small);
      const bal = document.createElement('span'); bal.className = 'm-balance'; bal.innerHTML = `${fmt(i.current_value, i.currency)}${gainHtml(i)}`;
      const actions = document.createElement('div'); actions.className = 'm-actions';
      const ed = document.createElement('button'); ed.textContent = 'Edit'; ed.onclick = () => openInvestmentModal(i);
      actions.append(ed);
      if (i.verification_status === 'draft') { const v = document.createElement('button'); v.className = 'verify'; v.textContent = 'Verify'; v.onclick = () => setVerified('investment', i); actions.append(v); }
      const del = document.createElement('button'); del.className = 'delete'; del.textContent = 'Delete'; del.onclick = () => deleteRow('investment', i);
      actions.append(del);
      row.append(copy, bal, groupBadge(i.verification_status), actions);
      g.append(row);
    });
    list.append(g);
  });
}

/* ------------------------------------------------------------- advice */

const adviceState = { messages: [], snapshot: '', busy: false };

function buildSnapshot() {
  const L = [];
  const today = todayISO();
  const accs = DB.accounts.filter(a => a.verification_status !== 'archived');
  const invs = DB.investments.filter(i => i.verification_status !== 'archived');
  const recs = DB.recurring.filter(r => r.active);
  L.push('Compiled in the user\'s browser on ' + today + '. Values are the latest known/recorded. Draft and archived records are excluded from totals.');
  const curr = new Set([...accs.map(a => a.currency), ...invs.map(i => i.currency)]);
  if (curr.size) {
    L.push('');
    L.push('REFERENCE RATES: ' + [`£1 = €${FX.eurPerGbp}`, `€1 = £${FX.gbpPerEur}`].concat(FX.usdPerGbp ? [`£1 = $${FX.usdPerGbp}`] : []).join(' · ') + (FX.date ? ` as of ${FX.date}` : ' (offline cached)'));
    L.push('');
    let gbp = 0;
    L.push('NET WORTH BY CURRENCY (verified only):');
    curr.forEach(c => {
      const cash = accs.filter(a => a.verification_status === 'verified' && a.currency === c).reduce((s, a) => s + Number(a.balance), 0);
      const inv = invs.filter(i => i.verification_status === 'verified' && i.currency === c).reduce((s, i) => s + Number(i.current_value), 0);
      L.push('  ' + c + ': cash ' + fmt(cash, c, 0) + ' + invested ' + fmt(inv, c, 0));
      gbp += toGbp(cash + inv, c);
    });
    L.push('  Combined total ≈ ' + fmt(gbp, 'GBP', 0) + ' (converted at reference rate)');
  }
  if (accs.length) {
    L.push('');
    L.push('ACCOUNTS:');
    accs.forEach(a => L.push('  • ' + a.name + ' [' + a.verification_status + ']' + (a.institution ? ' · ' + a.institution : '') + ' ' + (a.country || '') + ' ' + a.currency + ': ' + fmt(a.balance, a.currency, 0) + (a.annual_interest_rate != null ? ' · interest ' + Number(a.annual_interest_rate).toFixed(2) + '%' + (a.interest_payout_frequency ? ' paid ' + a.interest_payout_frequency : '') : '')));
  }
  if (invs.length) {
    L.push('');
    L.push('INVESTMENTS / PENSIONS:');
    invs.forEach(i => L.push('  • ' + i.name + ' (' + i.account_type + ') via ' + (i.provider || '—') + (i.market ? ', ' + i.market : '') + ' · ' + i.currency + ': ' + fmt(i.current_value, i.currency, 0) + (i.div_yield != null ? ' · dividend yield ' + Number(i.div_yield).toFixed(2) + '%' : '')));
  }
  if (recs.length) {
    L.push('');
    L.push('RECURRING (monthly, projected):');
    recs.forEach(r => L.push('  ' + (r.kind === 'salary' ? '+' : '−') + ' ' + r.name + ' (' + r.kind + ') ' + fmt(r.amount, r.currency, 0) + ' → ' + (accountById(r.account_id)?.name || 'unknown account')));
  }
  if (accs.length) {
    L.push('');
    L.push('3-MONTH PROJECTION (monthly roll-up):');
    accs.forEach(a => {
      const b = monthlyBuckets(a, 3);
      const bad = b.some(x => x.min < -0.005 || x.end < -0.005);
      L.push('  • ' + a.name + ': ' + b.map(x => x.label + ' ' + (x.net > 0 ? '+' : '') + fmt(x.net, a.currency, 0) + '/end ' + fmt(x.end, a.currency, 0)).join(', ') + (bad ? '   ⚠ MAY GO NEGATIVE' : ''));
    });
  }
  const txn = DB.transactions || [];
  if (txn.length) {
    const cats = new Map();
    txn.forEach(t => {
      const k = t.category || 'uncategorised';
      const v = cats.get(k) || { in: 0, out: 0 };
      const val = toGbp(Number(t.amount), t.currency);
      if (t.transaction_type === 'income') v.in += val; else v.out += val;
      cats.set(k, v);
    });
    L.push('');
    L.push('SPENDING & INCOME BY CATEGORY (imported statements, approx. GBP):');
    [...cats.entries()].sort((x, y) => (y[1].out + y[1].in) - (x[1].out + x[1].in)).slice(0, 12).forEach(([k, v]) => L.push('  • ' + k + ': in ' + (v.in ? fmt(v.in, 'GBP', 0) : '—') + ', out ' + (v.out ? fmt(v.out, 'GBP', 0) : '—')));
  }
  return L.join('\n');
}

function renderAdviceBody(text) {
  const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const withBold = s => escape(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const out = document.createElement('div');
  let list = null;
  const close = () => { if (list) { out.append(list); list = null; } };
  String(text).split('\n').forEach(line => {
    const t = line.trim();
    if (/^[-•*]\s+/.test(t)) {
      if (!list) { list = document.createElement('ul'); }
      const li = document.createElement('li'); li.innerHTML = withBold(t.replace(/^[-•*]\s+/, '')); list.append(li);
    } else if (/^\d+[.)]\s+/.test(t)) {
      if (!list) { list = document.createElement('ol'); }
      const li = document.createElement('li'); li.innerHTML = withBold(t.replace(/^\d+[.)]\s+/, '')); list.append(li);
    } else {
      close();
      if (!t) return;
      const p = document.createElement('p'); p.innerHTML = withBold(t); out.append(p);
    }
  });
  close();
  return out;
}

function appendAdviceMsg(role, text) {
  const box = $('adviceMessages');
  const wrap = document.createElement('div'); wrap.className = 'chat-msg ' + role;
  const bubble = document.createElement('div'); bubble.className = 'bubble';
  if (role === 'user') bubble.textContent = text;
  else bubble.append(renderAdviceBody(text));
  wrap.append(bubble);
  box.append(wrap);
  box.scrollTop = box.scrollHeight;
}

function setAdviceBusy(busy) {
  adviceState.busy = busy;
  $('adviceSend').disabled = busy;
  $('adviceInput').disabled = busy;
  $('adviceBusy').hidden = !busy;
}

async function sendAdvice(forcedText) {
  const text = (forcedText != null ? forcedText : $('adviceInput').value).trim();
  if (!text || adviceState.busy) return;
  appendAdviceMsg('user', text);
  adviceState.messages.push({ role: 'user', content: text });
  $('adviceInput').value = '';
  setAdviceBusy(true);
  try {
    const { data, error } = await supabase.functions.invoke('advice', {
      body: { messages: adviceState.messages.slice(-12), snapshot: adviceState.snapshot }
    });
    if (error) {
      let detail = error.message || 'Unknown error';
      try {
        if (error.context && typeof error.context.json === 'function') {
          const body = await error.context.json();
          if (body && typeof body.error === 'string') {
            detail = body.error;
            detail += ' (HTTP ' + error.context.status + ')';
          }
        }
      } catch (_) { /* keep generic message */ }
      throw new Error(detail);
    }
    if (data && data.error) throw new Error(typeof data.error === 'string' ? data.error : 'The AI assistant errored.');
    const reply = data && data.reply ? data.reply : '(no reply received)';
    adviceState.messages.push({ role: 'assistant', content: reply });
    appendAdviceMsg('assistant', reply);
  } catch (err) {
    toast('AI advice failed: ' + (err.message || err));
  } finally {
    setAdviceBusy(false);
  }
}

async function startAdvice() {
  if (adviceState.busy) return;
  adviceState.messages = [];
  adviceState.snapshot = buildSnapshot();
  $('adviceIntro').hidden = true;
  $('adviceChat').hidden = false;
  await sendAdvice('Analyse my whole financial picture and give me a prioritised plain-English assessment: anything worth flagging first (including projected negative months), a sensible emergency buffer, and the 2–3 most impactful next steps. Reference the actual numbers.');
}

/* -------------------------------------------------------------- views */

function switchView(view) {
  ['overview', 'spending', 'cashflow', 'manage', 'statements', 'advice', 'more'].forEach(v => { $('view-' + v).hidden = v !== view; });
  document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.getAttribute('data-view') === view));
  $('viewTitle').textContent = view[0].toUpperCase() + view.slice(1);
}

/* ------------------------------------------------------------- modals */

function openModal(id) { $(id).classList.add('show'); $(id).setAttribute('aria-hidden', 'false'); }
function closeModal(id) { $(id).classList.remove('show'); $(id).setAttribute('aria-hidden', 'true'); }
function closeAllModals() { ['accountModal', 'investmentModal', 'recurringModal'].forEach(closeModal); }

function accountOptions(selectedId) {
  return DB.accounts.filter(a => a.verification_status !== 'archived')
    .map(a => `<option value="${a.id}"${a.id === selectedId ? ' selected' : ''}>${esc(a.name)} · ${fmt(a.balance, a.currency)}</option>`).join('');
}

function openAccountModal(account = null) {
  editing = account ? { kind: 'account', id: account.id, row: account } : { kind: null, id: null, row: null };
  $('accountModalTitle').textContent = account ? 'Edit bank account' : 'Add bank account';
  $('aName').value = account ? account.name : '';
  $('aInstitution').value = account ? (account.institution || '') : '';
  $('aCountry').value = account ? (account.country || 'NL') : 'NL';
  $('aCurrency').value = account ? (account.currency || 'EUR') : 'EUR';
  $('aBalance').value = account ? account.balance : '';
  $('aValueDate').value = todayISO();
  $('aRate').value = account && account.annual_interest_rate != null ? account.annual_interest_rate : '';
  $('aFreq').value = account ? (account.interest_payout_frequency || '') : '';
  openModal('accountModal');
}

function openInvestmentModal(inv = null) {
  editing = inv ? { kind: 'investment', id: inv.id, row: inv } : { kind: null, id: null, row: null };
  const isPension = inv ? inv.account_type === 'pension' : modalAddKind === 'pension';
  $('investmentModalTitle').textContent = isPension ? (inv ? 'Edit pension' : 'Add pension') : inv ? 'Edit investment' : 'Add investment';
  $('lInvProvider').firstChild.textContent = isPension ? 'Pension provider ' : 'Platform ';
  $('iProvider').placeholder = isPension ? 'e.g. Legal & General' : 'e.g. Freetrade';
  $('iProvider').value = inv ? (inv.provider || '') : '';
  $('iName').value = inv ? inv.name : '';
  $('iMarket').value = inv ? (inv.market || 'UK') : 'UK';
  $('iCurrency').value = inv ? (inv.currency || 'EUR') : 'EUR';
  $('iValue').value = inv ? inv.current_value : '';
  $('iValueDate').value = todayISO();
  $('iDivYield').value = inv ? (inv.div_yield ?? '') : '';
  $('iPurchaseValue').value = inv && inv.purchase_value != null ? inv.purchase_value : '';
  $('iPurchaseDate').value = inv ? (inv.purchase_date || '') : '';
  $('lInvPurchaseValue').hidden = !investmentPerfAvailable;
  $('lInvPurchaseDate').hidden = !investmentPerfAvailable;
  openModal('investmentModal');
}

function openRecurringModal(item = null) {
  editing = item ? { kind: 'recurring', id: item.id, row: item } : { kind: null, id: null, row: null };
  $('recurringModalTitle').textContent = item ? 'Edit scheduled payment' : 'Add scheduled payment';
  $('rName').value = item ? item.name : '';
  $('rKind').value = item ? item.kind : 'salary';
  $('rAmount').value = item ? item.amount : '';
  $('rCurrency').innerHTML = '<option value="EUR">EUR (€)</option><option value="GBP">GBP (£)</option><option value="USD">USD ($)</option>';
  $('rCurrency').value = item ? (item.currency || 'EUR') : 'EUR';
  $('rAccount').innerHTML = accountOptions(item ? item.account_id : '');
  $('rAccount').value = item && item.account_id ? item.account_id : (DB.accounts.find(a => a.verification_status !== 'archived')?.id || '');
  $('rNotes').value = item ? (item.notes || '') : '';
  $('rActive').checked = item ? item.active : true;
  onRecurringAccountChange();
  openModal('recurringModal');
}

function accountById(id) { return DB.accounts.find(a => a.id === id); }

function onRecurringAccountChange() {
  const acc = accountById($('rAccount').value);
  if (acc && (['EUR', 'GBP', 'USD'].includes(acc.currency))) $('rCurrency').value = acc.currency;
}

/* -------------------------------------------------------------- save */

async function saveAccount() {
  const name = $('aName').value.trim();
  const balance = Number($('aBalance').value);
  if (!name) return $('aName').focus();
  if (!Number.isFinite(balance) || balance < 0) return $('aBalance').focus();
  const rate = $('aRate').value;
  const payload = {
    name, institution: $('aInstitution').value.trim() || null,
    country: $('aCountry').value, currency: $('aCurrency').value,
    balance,
    annual_interest_rate: rate === '' ? null : Number(rate),
    rate_type: rate === '' ? null : (editing.row && editing.row.rate_type) || 'variable',
    interest_payout_frequency: $('aFreq').value || null
  };
  const result = editing.id
    ? await supabase.from('accounts').update(payload).eq('id', editing.id).select()
    : await supabase.from('accounts').insert({ ...payload, verification_status: 'draft', user_id: (await supabase.auth.getUser()).data.user.id }).select();
  if (result.error) return toast(`Could not save account: ${result.error.message}`);
  const id = result.data?.[0]?.id ?? editing.id;
  const prev = latestValuation('account', id);
  const valDate = $('aValueDate').value || todayISO();
  if (!editing.id || !prev || Number(prev.value) !== balance) await recordValuation('account', id, balance, valDate);
  toast(editing.id ? 'Account updated.' : 'Account saved (draft).');
  closeModal('accountModal');
  await refresh();
}

async function saveInvestment() {
  const provider = $('iProvider').value.trim();
  const name = $('iName').value.trim();
  const value = Number($('iValue').value);
  if (!name) return $('iName').focus();
  if (!Number.isFinite(value) || value < 0) return $('iValue').focus();
  const isPension = editing.row ? editing.row.account_type === 'pension' : modalAddKind === 'pension';
  const dy = $('iDivYield').value;
  const pv = $('iPurchaseValue').value;
  const pd = $('iPurchaseDate').value;
  const wantsPurchase = pv !== '' || pd !== '';
  if (wantsPurchase && !investmentPerfAvailable) return toast('Purchase tracking needs the migration — run supabase/investment-performance.sql first.');
  const payload = {
    name,
    provider: provider || null,
    market: $('iMarket').value,
    currency: $('iCurrency').value,
    current_value: value,
    account_type: isPension ? 'pension' : 'investment',
    div_yield: dy === '' ? null : Number(dy),
    verification_status: 'draft',
    ...(investmentPerfAvailable ? { purchase_value: pv === '' ? null : Number(pv), purchase_date: pd === '' ? null : pd } : null)
  };
  const result = editing.id
    ? await supabase.from('investments').update(payload).eq('id', editing.id).select()
    : await supabase.from('investments').insert({ ...payload, user_id: (await supabase.auth.getUser()).data.user.id }).select();
  if (result.error) return toast(`Could not save: ${result.error.message}`);
  const id = result.data?.[0]?.id ?? editing.id;
  const prev = latestValuation('investment', id);
  const valDate = $('iValueDate').value || todayISO();
  if (!editing.id || !prev || Number(prev.value) !== value) await recordValuation('investment', id, value, valDate);
  toast(editing.id ? 'Updated.' : (isPension ? 'Pension saved (draft).' : 'Investment saved (draft).'));
  closeModal('investmentModal');
  await refresh();
}

async function saveRecurring() {
  const name = $('rName').value.trim();
  const amount = Number($('rAmount').value);
  const accountId = $('rAccount').value;
  if (!name) return $('rName').focus();
  if (!Number.isFinite(amount) || amount <= 0) return $('rAmount').focus();
  if (!accountId) { toast('Choose an account.'); return; }
  const payload = {
    name, kind: $('rKind').value, amount, currency: $('rCurrency').value,
    frequency: 'monthly',
    day_of_month: 1,
    next_due_date: null,
    account_id: accountId,
    active: $('rActive').checked,
    notes: $('rNotes').value.trim() || null
  };
  const result = editing.id
    ? await supabase.from('recurring').update(payload).eq('id', editing.id)
    : await supabase.from('recurring').insert({ ...payload, user_id: (await supabase.auth.getUser()).data.user.id });
  if (result.error) return toast(`Could not save payment: ${result.error.message}`);
  toast(editing.id ? 'Payment updated.' : 'Payment scheduled.');
  closeModal('recurringModal');
  await refresh();
}

/* --------------------------------------------------------- statements */

let statementAccount = null;
let sCsvText = '';
let stmtPreview = null;
let stmtCats = [];
let stmtKeep = [];
let histSort = { key: 'date', dir: 1 };
let histQ = '';
let histAccount = 'all';
let histCategory = 'all';
let histDupOnly = false;
let histSel = new Set();
let histBulkCat = '';

const normPayee = s => String(s || '').toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.,'";:-]+$/g, '').trim();

const DEFAULT_CATEGORIES = ['Groceries', 'Dining & takeaways', 'Subscriptions', 'Transport', 'Shopping', 'Bills & utilities', 'Housing', 'Health & fitness', 'Healthcare', 'Leisure', 'Income', 'Cash & transfers', 'Bank fees & charges', 'uncategorised'];

let CATEGORIES = [...DEFAULT_CATEGORIES];
let categoriesDbAvailable = false;
let categoryKeywords = {};
let KEYWORD_RULES = [];

const DEFAULT_RULES = [
  [/tesco|sainsbury|asda|aldi|lidl|morrisons|waitrose|co-op|coop|iceland|supermarkt|jumbo|albert heijn|delhaize|avondwinkel|bazaar/i, 'Groceries'],
  [/pret|starbucks|costa|cafe|restaurant|diner|deliveroo|just eat|ubereats|uber eats|takeaway|domino|mcdonald|kfc|subway|bakery|nando|greggs|wetherspoon|supper|brunch/i, 'Dining & takeaways'],
  [/netflix|spotify|apple\.com|apple music|disney\+|prime video|youtube|now tv|audible|paramount|hbo|pixvault/i, 'Subscriptions'],
  [/shell|esso|bp|texaco|petrol|fuel|station|trainline|ov-chipkaart|rail|bus|uber|bolt|taxi|expedia|ryanair|easyjet|klm|national express|deutsche bahn|parking|tfl|engine|garage/i, 'Transport'],
  [/amazon|ebay|argos|ikea|zalando|asos|next|h&m|dixons|currys|department|retail|clothing|shoes|homebase|b&q|furniture|jewellery|giftshop/i, 'Shopping'],
  [/water|electric|gas|edf|e\.on|british gas|bulb|octopus|essent|nuon|vandebron|etna|energy|broadband|virgin media|sky|ee |vodafone|three|o2|council|council tax|utilit|wifi|internet|dns/i, 'Bills & utilities'],
  [/rent|lease|landlord|tenan|mortgage|housing|service charge|homeserve|maintenance|flat/i, 'Housing'],
  [/gym|fitness|peloton|strava|sport|trampoline|yoga|league/i, 'Health & fitness'],
  [/pharmac|chemist|boots|nhs|dentist|optician|hospital|surgery|physio|doctor|clinic|medicin/i, 'Healthcare'],
  [/gift|donation|charity|cineworld|cinema|hobby|leisure|museum|ticketmaster|eventbrite|bowling|theatre/i, 'Leisure'],
  [/fee|charge|interest|kosten|admin|advies|abo/i, 'Bank fees & charges'],
  [/salary|wage|payroll|salaris|loon|income|pensioen/i, 'Income'],
  [/transfer|contant|atm|cash|withdrawal|pin|overtime|spaar/i, 'Cash & transfers']
];

const parseKeywordsVal = s => String(s || '').split(/[,;]/).map(x => x.trim().toLowerCase()).filter(Boolean).join(', ');

function buildKeywordRules() {
  KEYWORD_RULES = [];
  Object.entries(categoryKeywords).forEach(([name, kws]) => kws.forEach(kw => { if (kw.length >= 3) KEYWORD_RULES.push({ kw, name }); }));
  KEYWORD_RULES.sort((a, b) => b.kw.length - a.kw.length);
}

function applyCategoryRows(rows) {
  DB.categories = rows.slice().sort((a, b) => a.name.localeCompare(b.name));
  CATEGORIES = DB.categories.map(c => c.name);
  if (!CATEGORIES.includes('uncategorised')) CATEGORIES.push('uncategorised');
  categoryKeywords = {};
  DB.categories.forEach(c => { categoryKeywords[c.name] = parseKeywordsVal(c.keywords).split(',').filter(Boolean); });
  buildKeywordRules();
}

async function seedDefaultCategories() {
  const uid = (await supabase.auth.getUser()).data.user?.id;
  if (!uid) return;
  const seeded = [
    ['Groceries', 'tesco, sainsbury, asda, aldi, lidl, morrisons, waitrose, co-op, coop, iceland, supermarkt, jumbo, albert heijn, delhaize, avondwinkel, bazaar'],
    ['Dining & takeaways', 'pret, starbucks, costa, cafe, restaurant, diner, deliveroo, just eat, ubereats, uber eats, takeaway, domino, mcdonald, kfc, subway, bakery, nando, greggs, wetherspoon, supper, brunch'],
    ['Subscriptions', 'netflix, spotify, apple.com, apple music, disney+, prime video, youtube, now tv, audible, paramount, hbo, pixvault'],
    ['Transport', 'shell, esso, texaco, petrol, fuel, trainline, ov-chipkaart, rail, uber, bolt, taxi, expedia, ryanair, easyjet, klm, national express, deutsche bahn, parking, tfl, engine, garage'],
    ['Shopping', 'amazon, ebay, argos, ikea, zalando, asos, next, h&m, dixons, currys, department, retail, clothing, shoes, homebase, b&q, furniture, jewellery, giftshop'],
    ['Bills & utilities', 'water, electric, british gas, bulb, octopus, essent, nuon, vandebron, etna, energy, broadband, virgin media, sky, vodafone, three, council, council tax, utilit, wifi, internet, dns'],
    ['Housing', 'rent, lease, landlord, tenan, mortgage, housing, service charge, homeserve, maintenance, flat'],
    ['Health & fitness', 'gym, fitness, peloton, strava, sport, trampoline, yoga, league'],
    ['Healthcare', 'pharmac, chemist, boots, nhs, dentist, optician, hospital, surgery, physio, doctor, clinic, medicin'],
    ['Leisure', 'gift, donation, charity, cineworld, cinema, hobby, leisure, museum, ticketmaster, eventbrite, bowling, theatre'],
    ['Income', 'salary, wage, payroll, salaris, loon, income, pensioen'],
    ['Cash & transfers', 'transfer, contant, atm, cash, withdrawal, overtime, spaar'],
    ['Bank fees & charges', 'fee, charge, interest, kosten, admin, advies, abo'],
    ['uncategorised', '']
  ];
  try { await supabase.from('hw_categories').insert(seeded.map(([name, keywords]) => ({ user_id: uid, name, keywords }))); }
  catch (e) { toast('Could not seed categories: ' + e.message); }
}

async function loadCategories() {
  const res = await supabase.from('hw_categories').select('id,name,keywords').order('name');
  if (res.error) {
    categoriesDbAvailable = false;
    if (!/hw_categories/.test(res.error.message)) toast('Could not load categories: ' + res.error.message);
    return;
  }
  categoriesDbAvailable = true;
  let rows = res.data || [];
  if (!rows.length) {
    await seedDefaultCategories();
    const again = await supabase.from('hw_categories').select('id,name,keywords').order('name');
    if (!again.error) rows = again.data || [];
  }
  applyCategoryRows(rows);
}

async function reloadCategories() {
  if (!categoriesDbAvailable) return;
  const res = await supabase.from('hw_categories').select('id,name,keywords').order('name');
  if (res.error) { categoriesDbAvailable = false; toast('Could not reload categories: ' + res.error.message); return; }
  applyCategoryRows(res.data || []);
  renderManage();
}

const categorise = desc => {
  const s = String(desc || '').toLowerCase();
  if (categoriesDbAvailable) {
    for (const r of KEYWORD_RULES) if (s.includes(r.kw)) return r.name;
    return 'uncategorised';
  }
  for (const [re, cat] of DEFAULT_RULES) if (re.test(s)) return cat;
  return 'uncategorised';
};

const categoryOptions = selected => CATEGORIES.map(c => `<option value="${esc(c)}"${c === selected ? ' selected' : ''}>${esc(c)}</option>`).join('');

async function saveCategoryRecord(row, nameRaw, kwsRaw) {
  const name = String(nameRaw || '').trim();
  const kws = parseKeywordsVal(kwsRaw);
  const clash = (DB.categories || []).some(c => c.name.toLowerCase() === name.toLowerCase());
  if (!name) return toast('Give the category a name.');
  if (!row) {
    if (clash) return toast('That category already exists.');
    const uid = (await supabase.auth.getUser()).data.user?.id;
    const { error } = await supabase.from('hw_categories').insert({ user_id: uid, name, keywords: kws });
    if (error) return toast('Could not add category: ' + error.message);
    toast(`Added category "${name}".`);
    return reloadCategories();
  }
  if (name !== row.name) {
    if (row.name === 'uncategorised') return toast('"uncategorised" cannot be renamed.');
    if (clash) return toast('Another category already uses that name.');
    const oldName = row.name;
    const affected = (DB.transactions || []).filter(t => t.category === oldName);
    const { error } = await supabase.from('hw_categories').update({ name, keywords: kws }).eq('id', row.id);
    if (error) return toast('Could not rename category: ' + error.message);
    if (affected.length) {
      const { error: e2 } = await supabase.from('transactions').update({ category: name }).eq('category', oldName);
      if (e2) toast('Transactions not re-labelled: ' + e2.message);
      else toast(`Renamed to "${name}" and re-labelled ${affected.length} transaction${affected.length === 1 ? '' : 's'}.`);
    } else toast(`Renamed to "${name}".`);
    return reloadCategories();
  }
  if (parseKeywordsVal(row.keywords) !== kws) {
    const { error } = await supabase.from('hw_categories').update({ keywords: kws }).eq('id', row.id);
    if (error) return toast('Could not save keywords: ' + error.message);
    toast(row.name === 'uncategorised' ? '"uncategorised" keywords saved.' : 'Keywords saved.');
    return reloadCategories();
  }
  toast('Nothing changed.');
}

async function deleteCategory(cat) {
  if (cat.name === 'uncategorised') return;
  const affected = (DB.transactions || []).filter(t => t.category === cat.name);
  const n = affected.length;
  if (!confirm(`Delete category "${cat.name}"${n ? ` and re-label ${n} transaction${n === 1 ? '' : 's'} to "uncategorised"` : ''}? This cannot be undone.`)) return;
  const { error } = await supabase.from('hw_categories').delete().eq('id', cat.id);
  if (error) return toast('Could not delete category: ' + error.message);
  if (n) {
    const { error: e2 } = await supabase.from('transactions').update({ category: 'uncategorised' }).eq('category', cat.name);
    if (e2) toast('Transactions could not be re-labelled: ' + e2.message);
  }
  toast(`Deleted category "${cat.name}".`);
  await reloadCategories();
}

function renderCategoryEditor(row) {
  const list = $('manageCategories');
  document.querySelectorAll('#manageCategories .cat-edit').forEach(el => el.remove());
  const wrap = document.createElement('div');
  wrap.className = 'cat-edit';
  wrap.innerHTML = `<div class="cat-edit-fields">
      <input id="ceName" type="text" maxlength="60" placeholder="Category name" aria-label="Category name" value="${esc(row && row.name !== 'uncategorised' ? row.name : '')}" />
      <input id="ceKws" type="text" placeholder="Classify via keywords: comma separated, e.g. tesco, albert heijn" aria-label="Classification keywords" value="${esc(row ? (row.keywords || '') : '')}" />
    </div>
    <p class="imp-hint">Keywords match against imported statement descriptions (case-insensitive, longer matches win). No keywords means imports of it fall back to "uncategorised".</p>
    <div class="m-actions">
      <button class="save-button" data-ce-save type="button">${row ? 'Save' : 'Add'}</button>
      <button class="ghost-button" data-ce-cancel type="button">Cancel</button>
    </div>`;
  wrap.querySelector('[data-ce-save]').onclick = async () => {
    wrap.querySelector('[data-ce-save]').disabled = true;
    await saveCategoryRecord(row, wrap.querySelector('#ceName').value, wrap.querySelector('#ceKws').value);
  };
  wrap.querySelector('[data-ce-cancel]').onclick = () => { renderCategories(); };
  list.prepend(wrap);
  wrap.querySelector('#ceName').focus();
}

function renderCategories() {
  const list = $('manageCategories');
  const hint = $('categoriesHint');
  if (!categoriesDbAvailable) {
    hint.hidden = false;
    hint.textContent = 'Category management needs the "hw_categories" table. Run supabase/categories.sql in the Supabase SQL Editor to enable it. The built-in default list is in use meanwhile.';
    list.replaceChildren();
    return;
  }
  hint.hidden = true;
  list.replaceChildren();
  const usage = {};
  (DB.transactions || []).forEach(t => { usage[t.category || 'uncategorised'] = (usage[t.category || 'uncategorised'] || 0) + 1; });
  (DB.categories || []).forEach(c => {
    const row = document.createElement('div'); row.className = 'manage-row';
    const logo = document.createElement('div'); logo.className = 'bank-logo'; logo.textContent = c.name.charAt(0).toUpperCase();
    const copy = document.createElement('div'); copy.className = 'm-copy';
    const strong = document.createElement('strong'); strong.textContent = c.name;
    const small = document.createElement('small'); small.textContent = c.keywords ? `classify: ${parseKeywordsVal(c.keywords)}` : (c.name === 'uncategorised' ? 'catch-all for unmatched imports' : 'no keywords — unmatched');
    copy.append(strong, small);
    const bal = document.createElement('span'); bal.className = 'm-balance'; bal.innerHTML = `<small>${usage[c.name] || 0} tx</small>`;
    const actions = document.createElement('div'); actions.className = 'm-actions';
    const ed = document.createElement('button'); ed.textContent = 'Edit'; ed.onclick = () => renderCategoryEditor(c);
    actions.append(ed);
    if (c.name !== 'uncategorised') {
      const del = document.createElement('button'); del.className = 'delete'; del.textContent = 'Delete';
      del.onclick = () => deleteCategory(c).then(() => renderCategories());
      actions.append(del);
    }
    row.append(logo, copy, bal, actions);
    list.append(row);
  });
  if (!list.children.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'No categories yet — add one above.'; list.append(e); }
}

async function updateCategory(id, category) {
  const { error } = await supabase.from('transactions').update({ category }).eq('id', id);
  if (error) return toast('Could not update category: ' + error.message);
  toast('Category updated.');
}
const median = arr => { const s = [...arr].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const stdev = arr => { const mu = arr.reduce((a, b) => a + b, 0) / arr.length; return Math.sqrt(arr.reduce((a, b) => a + (b - mu) ** 2, 0) / arr.length); };

function parseCsv(text) {
  const delim = text.includes(';') ? ';' : text.includes('\t') ? '\t' : ',';
  const rows = [];
  let cur = [], field = '', inQ = false;
  const push = () => { cur.push(field); field = ''; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) push();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      push(); if (cur.some(c => c.trim() !== '')) rows.push(cur); cur = []; field = '';
    } else field += ch;
  }
  push(); if (cur.some(c => c.trim() !== '')) rows.push(cur);
  return rows;
}

function toNumber(v) {
  if (v == null) return NaN;
  const raw = String(v);
  let s = raw.replace(/[^0-9.,+\-]/g, '').trim();
  if (!s) return NaN;
  let neg = false;
  if (s[0] === '-' || s[0] === '+') { neg = s[0] === '-'; s = s.slice(1); }
  const hasComma = s.includes(','), hasDot = s.includes('.');
  let n;
  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) n = Number(s.replace(/\./g, '').replace(',', '.'));
    else n = Number(s.replace(/,/g, ''));
  } else if (hasComma) {
    const tail = s.slice(s.lastIndexOf(',') + 1);
    n = /^\d{2}$/.test(tail) ? Number(s.replace(',', '.')) : Number(s.replace(/,/g, ''));
  } else if (hasDot) {
    const tail = s.slice(s.lastIndexOf('.') + 1);
    n = /^\d{2}$/.test(tail) ? Number(s) : Number(s.replace(/\./g, ''));
  } else n = Number(s);
  if (/\(.*\)/.test(raw)) n = -Math.abs(n);
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
}

function toIsoDate(v) {
  const s0 = String(v || '').trim();
  if (!s0) return null;
  const dateTok = s0.split(/[\sT]/)[0];
  for (const s of dateTok && dateTok !== s0 ? [s0, dateTok] : [s0]) {
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/);
    if (m) return `20${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    const months = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
    m = s.match(/^(\d{1,2})[.\s-]([a-zA-Z]{3,9})[.\s-](\d{2,4})$/);
    if (m) {
      const mo = months[String(m[2]).toLowerCase().slice(0, 3)];
      if (mo) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${mo}-${m[1].padStart(2, '0')}`;
    }
  }
  return null;
}

function csvIndexes(headers) {
  const cols = headers.map(h => String(h || '').replace(/["']/g, '').toLowerCase().replace(/\s+/g, ' ').trim());
  const find = re => cols.findIndex(c => re.test(c));
  return {
    cols,
    dateCol: find(/^(datum|transactiedatum|valutadatum|date|transaction date|posted|book(ing)? date|date of posting)(\s*\(.*\))?$/),
    descCol: find(/^(omschrijving|beschrijving|naam \/ omschrijving|description|transaction description|narration|payee|naam|tegenpartij|counter party|counterparty|details|reference|ref|name)$/),
    amountCol: find(/^(bedrag|amount|value)(\s*\(.*\))?$/),
    debitCol: find(/^(debit|debit amount|af|af bedrag)$/),
    creditCol: find(/^(credit|credit amount|bij|bij bedrag)$/),
    afbijCol: find(/^af.?bij(\s*\(.*\))?$/)
  };
}

function rowAmount(row, x) {
  if (x.debitCol >= 0 && x.creditCol >= 0) {
    const d = toNumber(row[x.debitCol]), c = toNumber(row[x.creditCol]);
    if (!Number.isNaN(d) && d !== 0) return -Math.abs(d);
    if (!Number.isNaN(c) && c !== 0) return Math.abs(c);
  }
  if (x.amountCol >= 0) {
    const a = toNumber(row[x.amountCol]);
    if (!Number.isNaN(a)) {
      if (x.afbijCol >= 0 && /^af/i.test(String(row[x.afbijCol]))) return -Math.abs(a);
      return a;
    }
  }
  return NaN;
}

function readStatementRows(text, account) {
  const cells = parseCsv(text);
  let header = null;
  for (const r of cells) if (r.some(c => /^(datum|transactiedatum|valutadatum|date|transaction date|posted|booking|amount|bedrag|omschrijving|description|debit|credit)$/i.test(String(c).trim()))) { header = r; break; }
  let skipped = 0;
  const rows = [];
  const x = header ? csvIndexes(header) : null;
  if (!x || x.dateCol < 0 || (x.amountCol < 0 && x.debitCol < 0 && x.creditCol < 0 && x.afbijCol < 0)) return { rows: [], skipped: cells.length };
  cells.forEach(r => {
    if (header && r === header) return;
    const date = toIsoDate(r[x.dateCol]);
    const amount = rowAmount(r, x);
    if (!date || Number.isNaN(amount)) { skipped++; return; }
    rows.push({ date, amount, payee: String(r[x.descCol >= 0 ? x.descCol : 0] || 'Unknown').replace(/^"|"$/g, '').trim().slice(0, 200) || 'Unknown' });
  });
  return { rows, skipped };
}

function detectRecurring(txs, account) {
  const groups = new Map();
  txs.forEach(t => { const k = `${normPayee(t.payee)}|${Math.abs(t.amount).toFixed(2)}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
  const tracked = new Set(DB.recurring.filter(r => r.currency === account.currency).map(r => `${normPayee(r.name)}|${Math.abs(Number(r.amount)).toFixed(2)}`));
  const suggested = [];
  groups.forEach(list => {
    if (list.length < 2) return;
    list.sort((a, b) => a.date < b.date ? -1 : 1);
    const gaps = [];
    for (let i = 1; i < list.length; i++) gaps.push((parseDate(list[i].date) - parseDate(list[i - 1].date)) / 86400000);
    const med = median(gaps), reg = list.length === 2 ? 1 : 1 - Math.min(1, stdev(gaps) / med);
    const cadence = med >= 27 && med <= 31 ? 'monthly' : med >= 6 && med <= 8 ? 'weekly' : med >= 340 && med <= 380 ? 'yearly' : null;
    if (!cadence || reg < 0.5) return;
    const last = list[list.length - 1];
    const amount = Math.abs(last.amount);
    if (tracked.has(`${normPayee(last.payee)}|${amount.toFixed(2)}`)) return;
    suggested.push({
      payee: last.payee, amount,
      kind: last.amount > 0 ? 'salary' : 'direct_debit',
      cadence,
      day: Number(last.date.slice(8, 10)),
      nextDue: iso(addDays(parseDate(last.date), Math.round(med))),
      count: list.length, regularity: reg
    });
  });
  suggested.sort((a, b) => b.count - a.count || b.regularity - a.regularity);
  return suggested;
}

function detectAnomalies(txs, account) {
  const anom = [];
  const prevPayees = new Set(DB.transactions.filter(t => t.account_id === account.id).map(t => normPayee(t.name)));
  const outs = txs.filter(t => t.amount < 0 && Math.abs(t.amount) >= 5);
  const med = median(outs.length ? outs.map(o => Math.abs(o.amount)) : [0]);
  outs.forEach(o => {
    const a = Math.abs(o.amount);
    if (a >= Math.max(med * 4, 250)) {
      const hint = med > 0 ? `about ${Math.round(a / med)}× your typical outgoings` : 'an unusually large outgoing';
      anom.push({ tag: 'Unusual amount', text: `${fmt(a, account.currency)} paid to "${o.payee}" on ${o.date} (${hint}).` });
    }
  });
  const seenNow = new Set();
  txs.forEach(t => {
    const k = normPayee(t.payee);
    if (!k) return;
    if (!prevPayees.has(k) && !seenNow.has(k)) anom.push({ tag: 'New payee', text: `"${t.payee}" did not appear in earlier statements for ${account.name} (${fmt(Math.abs(t.amount), account.currency)} on ${t.date}).` });
    seenNow.add(k);
  });
  const groups = new Map();
  txs.forEach(t => { const k = `${normPayee(t.payee)}|${Math.abs(t.amount).toFixed(2)}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
  groups.forEach(list => {
    if (list.length < 3) return;
    list.sort((a, b) => a.date < b.date ? -1 : 1);
    const gaps = [];
    for (let i = 1; i < list.length; i++) gaps.push((parseDate(list[i].date) - parseDate(list[i - 1].date)) / 86400000);
    const med = median(gaps);
    const cad = med >= 27 && med <= 31 ? 'monthly' : med >= 6 && med <= 8 ? 'weekly' : med >= 340 && med <= 380 ? 'yearly' : null;
    if (!cad) return;
    gaps.forEach((g, i) => { if (g > med * 1.5 + 3) anom.push({ tag: 'Irregular', text: `"${list[0].payee}" (${fmt(Math.abs(list[0].amount), account.currency)}) had a gap between ${list[i].date} and ${list[i + 1].date} — expected roughly every ${Math.round(med)} days.` }); });
  });
  return anom;
}

function renderStmtAccountOptions(selectedId) {
  const sel = $('sAccountSel');
  const list = DB.accounts || [];
  sel.innerHTML = list.map(a => `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(a.currency)}</option>`).join('');
  sel.value = selectedId || (list[0] && list[0].id) || '';
}

function applyStmtAccountState() {
  $('sNoAcc').hidden = !!statementAccount;
  $('sZone').classList.toggle('off', !statementAccount);
}

function openStatementsPage(account) {
  renderStmtAccountOptions(account ? account.id : (statementAccount ? statementAccount.id : ''));
  statementAccount = (DB.accounts || []).find(a => a.id === $('sAccountSel').value) || null;
  applyStmtAccountState();
  switchStmtTab('import');
  $('stmtStage').hidden = false;
  resetStatementPage();
  switchView('statements');
}

function switchStmtTab(tab) {
  document.querySelectorAll('[data-stmt-tab]').forEach(b => b.classList.toggle('active', b.dataset.stmtTab === tab));
  $('stmtImportPanel').hidden = tab !== 'import';
  $('stmtHistoryPanel').hidden = tab !== 'history';
  if (tab === 'history') renderStatementHistory();
}

function resetStatementPage() {
  sCsvText = '';
  stmtPreview = null;
  stmtCats = [];
  stmtKeep = [];
  const file = $('sFile');
  if (file) file.value = '';
  $('sZone').classList.remove('done');
  $('sFileMain').textContent = 'Choose a CSV statement file';
  $('sFileMeta').textContent = 'or drag & drop it here — CSV with headers: Date, Description, Amount';
  $('sPreview').innerHTML = '';
}

const sizeText = b => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;

const txKey = (date, signedAmount, name) => `${date}|${Math.round(signedAmount * 100)}|${normPayee(name)}`;

function existingTxSet() {
  const s = new Set();
  (DB.transactions || []).forEach(t => s.add(txKey(t.occurred_on, t.transaction_type === 'expense' ? -Number(t.amount) : Number(t.amount), t.name)));
  return s;
}

function stmtSaveLabel() {
  const kept = stmtPreview && stmtPreview.rows.filter((r, i) => stmtKeep[i] && stmtKeep[i].keep).length;
  const btn = $('sSave');
  if (btn && kept != null) btn.textContent = `Save ${kept} transaction${kept === 1 ? '' : 's'} →`;
}

function renderStatementPreview(text, name, size) {
  const pane = $('sPreview');
  const { rows, skipped } = readStatementRows(text, statementAccount);
  $('sFileMain').textContent = name;
  $('sFileMeta').textContent = `${sizeText(size)} · parsed ${rows.length} transaction${rows.length === 1 ? '' : 's'}`;
  $('sZone').classList.add('done');
  if (!rows.length) {
    stmtPreview = null;
    stmtCats = [];
    stmtKeep = [];
    pane.innerHTML = '<div class="preview-warn">No transactions could be read. Expected CSV columns: <b>Date, Description, Amount</b> — one row per transaction, <b>Amount</b> signed (negative = debits, positive = credits). Debit/Credit column layouts, Dutch (Af/Bij, €) and semicolon-separated exports are understood too.</div>';
    return;
  }
  stmtPreview = { rows, skipped };
  stmtCats = rows.map(() => '');
  const existing = existingTxSet();
  const keys = rows.map(r => txKey(r.date, r.amount, r.payee));
  const counts = {};
  keys.forEach(k => { counts[k] = (counts[k] || 0) + 1; });
  stmtKeep = rows.map((r, i) => {
    r._i = i;
    const dx = keys[i];
    const dup = existing.has(dx) || counts[dx] > 1;
    return { keep: !existing.has(dx), dup, repeat: !existing.has(dx) && counts[dx] > 1 };
  });
  rows.forEach((r, i) => r._i = i);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const nDup = stmtKeep.filter(x => x.dup).length;
  const nNew = rows.length - nDup;
  const body = rows.map((r, i) => `
    <tr${stmtKeep[i].dup ? ' class="dup-row"' : ''}>
      <td class="cell-keep"><input type="checkbox" data-keep="${i}" aria-label="Save ${esc(r.payee)}"${stmtKeep[i].keep ? ' checked' : ''} /></td>
      <td class="nowrap">${esc(r.date)}</td>
      <td>${esc(r.payee)}${stmtKeep[i].repeat ? '<span class="dup-tag repeat">repeated in file</span>' : stmtKeep[i].dup ? '<span class="dup-tag">already imported</span>' : '<span class="dup-tag new">new</span>'}</td>
      <td class="num">${fmt(r.amount, statementAccount.currency, 2)}</td>
      <td class="cat"><select class="cat-select" data-idx="${i}" aria-label="Category for ${esc(r.payee)}">${categoryOptions(categorise(r.payee))}</select></td>
    </tr>`).join('');
  pane.innerHTML = `
    <div class="preview-chips">
      <span class="preview-chip">Period <b>${rows[0].date} → ${rows[rows.length - 1].date}</b></span>
      <span class="preview-chip">Net <b>${fmt(total, statementAccount.currency)}</b></span>
      <span class="preview-chip">${rows.length} read</span>
      ${nDup ? `<span class="preview-chip warn">${nDup} duplicate${nDup === 1 ? '' : 's'} unselected — ${nNew} will be added</span>` : `<span class="preview-chip">${nNew} new</span>`}
      ${skipped ? `<span class="preview-chip warn">${skipped} row${skipped === 1 ? '' : 's'} skipped</span>` : ''}
    </div>
    <p class="imp-hint">Duplicate rows (same date, amount and description — already in your data or repeated in this file) are unselected by default. Tick any row you still want to add; untick to exclude.</p>
    <div class="preview-table-wrap"><table class="preview-table"><thead><tr><th class="cell-keep">Save?</th><th>Date</th><th>Description</th><th class="num">Amount</th><th>Category</th></tr></thead><tbody>${body}</tbody></table></div>
    <div class="stmt-actions">
      <button class="save-button" id="sSave" disabled></button>
      <button class="ghost-button" id="sReset" type="button">Clear</button>
    </div>`;
  pane.querySelectorAll('[data-idx]').forEach(sel => sel.onchange = () => { stmtCats[Number(sel.dataset.idx)] = sel.value; });
  pane.querySelectorAll('[data-keep]').forEach(cb => cb.onchange = () => {
    stmtKeep[Number(cb.dataset.keep)].keep = cb.checked;
    stmtSaveLabel();
  });
  $('sSave').disabled = false;
  stmtSaveLabel();
  $('sSave').onclick = runStatementAnalysis;
  $('sReset').onclick = resetStatementPage;
}

async function runStatementAnalysis() {
  const btn = $('sSave');
  if (!statementAccount || !stmtPreview || !stmtPreview.rows.length) return toast('Choose a CSV statement file first.');
  const kept = stmtPreview.rows.filter((r, i) => stmtKeep[i] && stmtKeep[i].keep);
  const excluded = stmtPreview.rows.length - kept.length;
  if (!kept.length) return toast('No rows are selected to save — tick the ones to import.');
  const { skipped } = stmtPreview;
  kept.sort((a, b) => a.date < b.date ? -1 : 1);
  const suggestions = detectRecurring(kept, statementAccount);
  const anomalies = detectAnomalies(kept, statementAccount);
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = 'Saving…';
  try {
    const user = (await supabase.auth.getUser()).data.user.id;
    const batch = kept.map(r => ({
      user_id: user, account_id: statementAccount.id,
      name: r.payee.slice(0, 200),
      amount: Math.abs(r.amount),
      currency: statementAccount.currency,
      transaction_type: r.amount < 0 ? 'expense' : 'income',
      category: stmtCats[r._i] || categorise(r.payee),
      occurred_on: r.date,
      is_imported: true,
      verification_status: 'verified'
    }));
    const { data: saved, error } = await supabase.from('transactions').insert(batch).select('id,name,amount,currency,category,occurred_on,transaction_type');
    if (error) return toast(`Could not save statement transactions: ${error.message}`);
    stmtPreview = null;
    stmtCats = [];
    stmtKeep = [];
    $('stmtStage').hidden = true;
    toast(`Imported ${kept.length} transaction${kept.length === 1 ? '' : 's'}${excluded ? ` · ${excluded} duplicate${excluded === 1 ? '' : 's'} skipped` : ''}${skipped ? ` · ${skipped} row${skipped === 1 ? '' : 's'} skipped` : ''}.`);
    await refresh();
    renderStatementResults({ rows: kept, skipped, excluded, suggestions, anomalies });
  } finally {
    if (stmtPreview) { btn.disabled = false; btn.textContent = orig; }
  }
}

function renderStatementResults({ rows, skipped, excluded, suggestions, anomalies }) {
  const first = rows[0].date, last = rows[rows.length - 1].date;
  const total = rows.reduce((a, r) => a + r.amount, 0);
  
  // Calculate spending breakdown by category
  const byCategory = {};
  rows.forEach(r => {
    const cat = stmtCats[r._i] || categorise(r.payee);
    if (r.amount < 0) {
      if (!byCategory[cat]) byCategory[cat] = { total: 0, count: 0 };
      byCategory[cat].total += Math.abs(r.amount);
      byCategory[cat].count++;
    }
  });
  
  const catBreakdown = Object.entries(byCategory).sort((a, b) => b[1].total - a[1].total).slice(0, 5);
  const catHtml = catBreakdown.length ? catBreakdown.map(([cat, info]) => 
    `<div class="imp-cat-row"><strong>${esc(cat)}</strong><span>${fmt(info.total, statementAccount.currency)} · ${info.count} transaction${info.count === 1 ? '' : 's'}</span></div>`
  ).join('') : '<p class="imp-hint">No expenses in this statement.</p>';
  
  const sugHtml = suggestions.length
    ? suggestions.map((s, i) => `
      <div class="imp-item">
        <div><b>${esc(s.payee)}</b><small> · ${s.count} occurrence${s.count === 1 ? '' : 's'} · ${Math.round(s.regularity * 100)}% regular</small></div>
        <span class="imp-tag ${s.kind}">${s.kind === 'salary' ? 'Salary' : 'Debit'}</span>
        <span class="imp-tag ${s.cadence}">${s.cadence}</span>
        <span class="imp-hint">${fmt(s.amount, statementAccount.currency)} · next ~${s.nextDue}</span>
        <button class="add-mini" data-add-sug="${i}">Review ➜</button>
      </div>`).join('')
    : '<p class="imp-hint">No regular patterns found. Detection needs at least 2 occurrences of the same payee + amount at a steady cadence (weekly / monthly / yearly).</p>';
  const anomHtml = anomalies.length
    ? anomalies.map(a => `<div class="imp-item"><span class="imp-tag bad">${esc(a.tag)}</span><div style="flex:1">${esc(a.text)}</div></div>`).join('')
    : '<p class="imp-hint">No anomalies detected in this statement.</p>';
  $('sPreview').innerHTML = `
    <div class="preview-ok">✓ Saved — ${rows.length} transaction${rows.length === 1 ? '' : 's'} imported into ${esc(statementAccount.name)}${excluded ? ` · ${excluded} duplicate${excluded === 1 ? '' : 's'} skipped` : ''}.</div>
    <div class="imp-summary">
      <div class="imp-stat"><b>${rows.length}</b><span>Transactions</span></div>
      <div class="imp-stat"><b>${first} → ${last}</b><span>Period</span></div>
      <div class="imp-stat"><b>${fmt(total, statementAccount.currency)}</b><span>Net movement</span></div>
      <div class="imp-stat"><b>${skipped + excluded}</b><span>Not added</span></div>
    </div>
    <div class="imp-block"><h4>Spending breakdown</h4>${catHtml}</div>
    <div class="stmt-done">
      <button class="ghost-button" id="sAgain" type="button">Import another statement</button>
      <button class="save-button" id="sDone" type="button">Back to accounts →</button>
    </div>
    <div class="imp-block"><h4>Suggested recurring payments</h4>${sugHtml}</div>
    <div class="imp-block"><h4>Anomalies flagged</h4>${anomHtml}</div>`;
  $('sPreview').querySelectorAll('[data-add-sug]').forEach(btn => btn.onclick = () => {
    const s = suggestions[Number(btn.dataset.addSug)];
    if (s) addSuggestionToRecurring(s, statementAccount);
  });
  $('sAgain').onclick = () => { $('stmtStage').hidden = false; resetStatementPage(); };
  $('sDone').onclick = () => switchView('manage');
}

/* --------------------------- statement history --------------------------- */

function histRows() {
  const accName = new Map((DB.accounts || []).map(a => [a.id, a.name]));
  return (DB.transactions || [])
    .filter(t => t.is_imported)
    .map(t => ({
      id: t.id,
      date: t.occurred_on,
      name: t.name,
      amount: Number(t.amount),
      type: t.transaction_type,
      currency: t.currency,
      category: t.category || 'uncategorised',
      accountId: t.account_id,
      account: accName.get(t.account_id) || '—'
    }));
}

function histMatches(t) {
  if (histAccount !== 'all' && t.accountId !== histAccount) return false;
  if (histCategory !== 'all' && t.category !== histCategory) return false;
  if (histQ) {
    const hay = [t.name, t.date, t.category, t.account, t.amount.toFixed(2), t.type].join(' ').toLowerCase();
    if (!hay.includes(histQ)) return false;
  }
  return true;
}

function histCompare(a, b) {
  const k = histSort.key;
  let x = a[k], y = b[k];
  if (k === 'amount') { x = a.type === 'expense' ? -x : +x; y = b.type === 'expense' ? -y : +y; }
  else { x = String(x).toLowerCase(); y = String(y).toLowerCase(); }
  return x < y ? -histSort.dir : x > y ? histSort.dir : 0;
}

function renderStatementHistory() {
  const all = histRows();
  const dupCount = new Map();
  all.forEach(r => { const k = txKey(r.date, r.type === 'expense' ? -r.amount : r.amount, r.name); dupCount.set(k, (dupCount.get(k) || 0) + 1); });
  let rows = all.filter(histMatches);
  if (histDupOnly) rows = rows.filter(r => dupCount.get(txKey(r.date, r.type === 'expense' ? -r.amount : r.amount, r.name)) > 1);
  rows = rows.sort(histCompare);
  const pos = $('histWrap') ? $('histWrap').scrollTop : 0;

  const accSel = $('hAccount'), catSel = $('hCategory');
  accSel.innerHTML = '<option value="all">All accounts</option>' + (DB.accounts || []).map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
  accSel.value = histAccount;
  if (accSel.value !== histAccount) { histAccount = 'all'; accSel.value = 'all'; }
  catSel.innerHTML = '<option value="all">All categories</option>' + CATEGORIES.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  catSel.value = histCategory;
  if (catSel.value !== histCategory) { histCategory = 'all'; catSel.value = 'all'; }

  if ($('hBulkCat')) histBulkCat = $('hBulkCat').value;
  const arrow = k => (histSort.key === k ? (histSort.dir > 0 ? ' ▲' : ' ▼') : '');
  const sortBtn = (k, label) => `<button class="sort-btn" data-sort="${k}" type="button">${label}${arrow(k)}</button>`;
  $('histHead').innerHTML = `<tr>
    <th class="col-check"><input type="checkbox" id="hSelAll" data-selall aria-label="Select all rows"${rows.length && rows.every(r => histSel.has(r.id)) ? ' checked' : ''} /></th>
    <th>${sortBtn('date', 'Date')}</th>
    <th>${sortBtn('name', 'Description')}</th>
    <th class="num">${sortBtn('amount', 'Amount')}</th>
    <th>${sortBtn('category', 'Category')}</th>
    <th>${sortBtn('account', 'Account')}</th>
  </tr>`;
  $('histBody').innerHTML = rows.length
    ? rows.map(t => `<tr ${histSel.has(t.id) ? 'class="sel"' : ''}>
      <td class="col-check"><input type="checkbox" data-sel="${t.id}" aria-label="Select ${esc(t.name)}"${histSel.has(t.id) ? ' checked' : ''} /></td>
      <td class="nowrap">${esc(t.date)}</td>
      <td>${esc(t.name)}${dupCount.get(txKey(t.date, t.type === 'expense' ? -t.amount : t.amount, t.name)) > 1 ? ' <span class="dup-tag">duplicate</span>' : ''}</td>
      <td class="num">${fmt(t.type === 'expense' ? -t.amount : t.amount, t.currency, 2)}</td>
      <td class="cat"><select class="cat-select" data-cat-id="${t.id}" aria-label="Category for ${esc(t.name)}">${categoryOptions(t.category)}</select></td>
      <td>${esc(t.account)}</td>
    </tr>`).join('')
    : `<tr><td colspan="6" class="imp-hint">${all.length ? 'No transactions match the current filters.' : 'No imported statements yet — use “Import new statement” above.'}</td></tr>`;
  $('hDupOnly').checked = histDupOnly;

  const selN = [...histSel].filter(id => all.some(r => r.id === id)).length;
  $('histToolbar').hidden = selN === 0;
  if (selN > 0) {
    $('histToolbar').innerHTML = `<span class="imp-hint"><b>${selN}</b> selected</span>
      <select class="cat-select" id="hBulkCat" aria-label="Category for selected rows">${categoryOptions(histBulkCat)}</select>
      <button class="save-button" data-bulk-apply type="button">Apply</button>
      <button class="ghost-button danger" data-del type="button">Delete</button>
      <button class="ghost-button" data-bulk-clear type="button">Clear selection</button>`;
  }
  $('histCount').textContent = `Showing ${rows.length} of ${all.length} imported transaction${all.length === 1 ? '' : 's'}. Click a column header to sort or pick rows to bulk-update their category or delete them.`;
  $('histWrap').scrollTop = pos;
}

async function saveCategory(id, cat) {
  const row = (DB.transactions || []).find(t => t.id === id);
  if (!row || row.category === cat) return;
  const { error } = await supabase.from('transactions').update({ category: cat }).eq('id', id);
  if (error) return toast('Could not update category: ' + error.message);
  row.category = cat;
  toast('Category updated.');
  renderStatementHistory();
}

/* ------------------------------------- AI category suggestions */

let aiCat = { busy: false, note: '', rows: [] };

async function invokeFn(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let detail = error.message || 'Unknown error';
    try {
      if (error.context && typeof error.context.json === 'function') {
        const b = await error.context.json();
        if (b && typeof b.error === 'string') detail = b.error + ' (HTTP ' + error.context.status + ')';
      }
    } catch (_) { /* keep generic message */ }
    throw new Error(detail);
  }
  return data;
}

const AI_CAT_CAP = 150;

function aiCatSigned(t) { return t.type === 'expense' ? -t.amount : t.amount; }

async function runAISuggestions() {
  if (aiCat.busy) return;
  let candidates = histRows().filter(histMatches);
  if (histDupOnly) {
    const dupCount = new Map();
    histRows().forEach(r => { const k = txKey(r.date, r.type === 'expense' ? -r.amount : r.amount, r.name); dupCount.set(k, (dupCount.get(k) || 0) + 1); });
    candidates = candidates.filter(r => dupCount.get(txKey(r.date, r.type === 'expense' ? -r.amount : r.amount, r.name)) > 1);
  }
  if (!candidates.length) return toast('No transactions match the current filters — adjust the filters or search first.');
  const send = candidates.slice(0, AI_CAT_CAP).map((t, i) => ({
    label: 'R' + i, id: t.id, name: t.name, date: t.date,
    amount: aiCatSigned(t), currency: t.currency, account: t.account
  }));
  const btn = $('btnAISuggest');
  btn.disabled = true;
  btn.textContent = 'Thinking…';
  aiCat.busy = true;
  try {
    const data = await invokeFn('categorise', { rows: send, categories: CATEGORIES });
    const byLabel = new Map((data.suggestions || []).map(s => [s.id, s.category]));
    aiCat.rows = send.map(s => ({
      ...s,
      current: (DB.transactions || []).find(x => x.id === s.id)?.category || 'uncategorised',
      suggested: byLabel.get(s.label) || null
    }));
    const note = data.submitted < candidates.length
      ? `You have ${candidates.length} matching transactions — suggestions cover the first ${data.submitted}. Narrow the filters (e.g. category = uncategorised) to review the rest.`
      : `${data.matched} of ${data.submitted} lines classified. Payee names and amounts were sent to your configured AI provider.`;
    renderAICatPanel(note);
  } catch (err) {
    toast('AI suggestions failed: ' + (err.message || err));
  } finally {
    aiCat.busy = false;
    btn.disabled = false;
    btn.textContent = '✦ AI suggest categories';
  }
}

function aiCatRowHtml(r) {
  const changed = r.suggested && r.suggested !== r.current;
  const tag = changed
    ? `<span class="imp-tag new">suggest ${esc(r.suggested)}</span>`
    : r.suggested === r.current
      ? '<span class="imp-tag">matches</span>'
      : '<span class="imp-tag">no suggestion</span>';
  return `<div class="cat-row ai-cat-row">
      ${tag}
      <div class="cat-meta">
        <b>${esc(r.name)}</b>
        <small>${esc(r.date)} · ${fmt(aiCatSigned(r), r.currency, 2)} · ${esc(r.account)} · was <b>${esc(r.current)}</b></small>
      </div>
      <select class="cat-select" data-ai-cat="${r.id}" aria-label="Category for ${esc(r.name)}">${categoryOptions(r.suggested || r.current)}</select>
      <div class="m-actions">
        <button class="save-button" data-ai-apply="${r.id}">Apply</button>
        <button class="ghost-button" data-ai-drop="${r.id}" title="Remove from list">✕</button>
      </div>
    </div>`;
}

function renderAICatPanel(note) {
  const panel = $('aiCatPanel');
  if (!aiCat.rows.length) { panel.hidden = true; panel.innerHTML = ''; return; }
  aiCat.note = note != null ? note : aiCat.note;
  const changed = aiCat.rows.filter(r => r.suggested && r.suggested !== r.current).length;
  panel.hidden = false;
  panel.innerHTML = `
    <div class="ai-cat-head">
      <div>
        <b>AI category suggestions · review before applying</b>
        <p class="imp-hint">${esc(aiCat.note)} Each row has a suggestion in the dropdown — you can adjust it. Nothing is saved until you press Apply.</p>
      </div>
      <div class="m-actions">
        <button class="save-button" data-ai-apply-all>Apply all${changed ? ` (${changed})` : ''}</button>
        <button class="ghost-button danger" data-ai-discard>Discard</button>
      </div>
    </div>
    <div class="cat-review">${aiCat.rows.map(aiCatRowHtml).join('')}</div>`;
  panel.querySelectorAll('[data-ai-apply]').forEach(b => b.onclick = () => applyAICategory(b.dataset.aiApply));
  panel.querySelectorAll('[data-ai-drop]').forEach(b => b.onclick = () => dropAICategory(b.dataset.aiDrop));
  if (panel.querySelector('[data-ai-apply-all]')) panel.querySelector('[data-ai-apply-all]').onclick = applyAllAICategories;
  panel.querySelector('[data-ai-discard]').onclick = () => { aiCat.rows = []; renderAICatPanel(); };
}

async function applyAICategory(id) {
  const sel = $('aiCatPanel').querySelector(`[data-ai-cat="${id}"]`);
  const cat = sel ? sel.value : null;
  if (!cat) return toast('Pick a category first.');
  const { error } = await supabase.from('transactions').update({ category: cat }).eq('id', id);
  if (error) return toast('Could not update category: ' + error.message);
  const t = (DB.transactions || []).find(x => x.id === id);
  if (t) t.category = cat;
  aiCat.rows = aiCat.rows.filter(r => r.id !== id);
  toast(`Category updated → ${cat}.`);
  renderAICatPanel();
  renderStatementHistory();
}

function dropAICategory(id) {
  aiCat.rows = aiCat.rows.filter(r => r.id !== id);
  renderAICatPanel();
}

async function applyAllAICategories() {
  const rows = aiCat.rows;
  if (!rows.length) return;
  const picks = rows.map(r => {
    const sel = $('aiCatPanel').querySelector(`[data-ai-cat="${r.id}"]`);
    return { id: r.id, cat: sel ? sel.value : r.current };
  });
  const changed = picks.filter(p => p.cat !== ((DB.transactions || []).find(x => x.id === p.id)?.category || 'uncategorised'));
  if (!changed.length) return toast('Nothing to apply — the suggested categories match what is already saved.');
  let ok = 0;
  await Promise.all(changed.map(async p => {
    const { error } = await supabase.from('transactions').update({ category: p.cat }).eq('id', p.id);
    if (!error) {
      const t = (DB.transactions || []).find(x => x.id === p.id);
      if (t) t.category = p.cat;
      ok++;
    }
  }));
  toast(`Applied suggestions to ${ok} transaction${ok === 1 ? '' : 's'}.`);
  aiCat.rows = [];
  renderAICatPanel();
  renderStatementHistory();
}

async function applyBulkCategory() {
  const cat = $('hBulkCat') ? $('hBulkCat').value : '';
  const ids = [...histSel];
  if (!ids.length) return;
  if (!cat) return toast('Pick a category first.');
  const { error } = await supabase.from('transactions').update({ category: cat }).in('id', ids);
  if (error) return toast('Bulk update failed: ' + error.message);
  toast(`Updated ${ids.length} transaction${ids.length === 1 ? '' : 's'} to ${cat}.`);
  histSel.clear();
  await refresh();
  renderStatementHistory();
}

async function applyBulkDelete() {
  const ids = [...histSel];
  if (!ids.length) return;
  const n = ids.length;
  if (!confirm(`Delete ${n} imported transaction${n === 1 ? '' : 's'} permanently? This cannot be undone.`)) return;
  const { error } = await supabase.from('transactions').delete().in('id', ids);
  if (error) return toast('Delete failed: ' + error.message);
  toast(`Deleted ${n} transaction${n === 1 ? '' : 's'}.`);
  histSel.clear();
  await refresh();
  renderStatementHistory();
}

function addSuggestionToRecurring(sug, account) {
  editing = { kind: null, id: null, row: null };
  $('recurringModalTitle').textContent = 'Add scheduled payment (from statement)';
  $('rName').value = sug.payee;
  $('rKind').value = sug.kind;
  $('rAmount').value = sug.amount.toFixed(2);
  $('rCurrency').innerHTML = '<option value="EUR">EUR (€)</option><option value="GBP">GBP (£)</option><option value="USD">USD ($)</option>';
  $('rCurrency').value = account.currency;
  $('rAccount').innerHTML = accountOptions(account.id);
  $('rAccount').value = account.id;
  $('rNotes').value = `Suggested from a statement import · detected ${sug.cadence === 'monthly' ? 'monthly' : `${sug.cadence} (kept as monthly)`}`;
  $('rActive').checked = true;
  onRecurringAccountChange();
  openModal('recurringModal');
}

/* ----------------------------------------------------------- actions */

async function setVerified(kind, row) {
  const table = kind === 'account' ? 'accounts' : 'investments';
  const { error } = await supabase.from(table).update({ verification_status: 'verified' }).eq('id', row.id);
  if (error) return toast(`Could not verify: ${error.message}`);
  toast('Marked as verified.');
  await refresh();
}

async function toggleRecurring(item) {
  const { error } = await supabase.from('recurring').update({ active: !item.active }).eq('id', item.id);
  if (error) return toast(`Could not update: ${error.message}`);
  await refresh();
}

async function deleteRow(kind, row) {
  const label = kind === 'account' ? 'account' : kind === 'recurring' ? 'payment' : 'record';
  if (!confirm(`Delete ${label} "${row.name}" permanently? This cannot be undone.`)) return;
  const table = kind === 'recurring' ? 'recurring' : kind === 'account' ? 'accounts' : 'investments';
  const { error } = await supabase.from(table).delete().eq('id', row.id);
  if (error) return toast(`Could not delete: ${error.message}`);
  toast('Deleted.');
  await refresh();
}

/* -------------------------------------------------------------- render */

function render() {
  renderOverview();
  renderCashflow();
  renderManage();
  if (DB.transactions && DB.transactions.length) renderSpending();
}

/* ---------------------------------------------------------------- init */

async function init() {
  if (SUPABASE_URL.includes('YOUR_') || SUPABASE_ANON_KEY.includes('YOUR_')) return authGate(true);
  const isRecoveryLink = window.location.hash.includes('type=recovery') || new URLSearchParams(window.location.search).get('type') === 'recovery';
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const { data: { session } } = await supabase.auth.getSession();
  if (session && isRecoveryLink) passwordUpdateGate();
  else if (session) await refresh();
  else authGate();
  supabase.auth.onAuthStateChange(async (event, session) => {
    if (event === 'PASSWORD_RECOVERY') return passwordUpdateGate();
    if (session && document.querySelector('.auth-screen')) { document.querySelector('.auth-screen').remove(); await refresh(); }
  });
}

/* ------------------------------------------------------------- wiring */

document.querySelectorAll('[data-view]').forEach(el => el.onclick = e => {
  e.preventDefault();
  const v = el.getAttribute('data-view');
  if (v === 'statements') { openStatementsPage(); return; }
  if (v === 'spending') { renderSpending(); }
  switchView(v === 'cashflow' && el.tagName === 'BUTTON' ? 'cashflow' : v);
});

document.querySelectorAll('.period-btn').forEach(btn => btn.onclick = () => {
  spendingPeriod = Number(btn.dataset.period);
  document.querySelectorAll('.period-btn').forEach(b => b.classList.toggle('active', b === btn));
  renderSpending();
});

document.querySelectorAll('[data-more-nav]').forEach(btn => btn.onclick = () => {
  const target = btn.dataset.moreNav;
  if (target === 'statements') openStatementsPage();
  else if (target === 'advice') switchView('advice');
});
$('btnExportBackup').onclick = exportBackup;

document.querySelectorAll('.manage-tabs button').forEach(b => b.onclick = () => switchManageTab(b.dataset.tab));
$('btnAddAccount').onclick = () => openAccountModal();
$('btnAddInvestment').onclick = () => { modalAddKind = 'investment'; openInvestmentModal(); };
$('btnAddPension').onclick = () => { modalAddKind = 'pension'; openInvestmentModal(); };
$('btnAddCategory').onclick = () => renderCategoryEditor(null);
$('btnAddRecurring').onclick = () => openRecurringModal();
$('btnAddRecurringTop').onclick = () => openRecurringModal();
$('btnReview').onclick = () => switchView('manage');
$('resetPassword').onclick = passwordResetRequestGate;
$('signOut').onclick = async () => { await supabase.auth.signOut(); window.location.reload(); };

document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => closeModal(b.dataset.close));
document.querySelectorAll('.modal-backdrop').forEach(m => m.onclick = e => { if (e.target === m) closeModal(m.id); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAllModals(); });

$('saveAccount').onclick = saveAccount;
$('saveInvestment').onclick = saveInvestment;
$('saveRecurring').onclick = saveRecurring;

$('aCountry').onchange = e => { const d = { NL: 'EUR', UK: 'GBP', Other: 'EUR' }[e.target.value]; if (d) $('aCurrency').value = d; };
$('rAccount').onchange = onRecurringAccountChange;
$('sFile').onchange = e => {
  const f = e.target.files && e.target.files[0];
  if (!f || !statementAccount) return;
  const reader = new FileReader();
  reader.onload = () => {
    sCsvText = String(reader.result || '');
    renderStatementPreview(sCsvText, f.name, f.size);
  };
  reader.readAsText(f);
};
(async () => {
  const zone = $('sZone');
  if (!zone || !window.DataTransfer) return;
  const mark = on => zone.classList.toggle('dragover', on);
  zone.addEventListener('dragover', e => { e.preventDefault(); mark(true); });
  zone.addEventListener('dragleave', () => mark(false));
  zone.addEventListener('drop', e => {
    e.preventDefault();
    mark(false);
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    try {
      const dt = new DataTransfer();
      dt.items.add(f);
      $('sFile').files = dt.files;
      $('sFile').dispatchEvent(new Event('change'));
    } catch (_) { /* browser without DataTransfer — picker only */ }
  });
})();
$('sBack').onclick = () => switchView('manage');
$('sAccountSel').onchange = e => {
  statementAccount = (DB.accounts || []).find(a => a.id === e.target.value) || null;
  applyStmtAccountState();
  if (stmtPreview) resetStatementPage();
};
$('hDupOnly').onchange = e => { histDupOnly = e.target.checked; renderStatementHistory(); };
$('btnAISuggest').onclick = runAISuggestions;
document.querySelectorAll('[data-stmt-tab]').forEach(b => b.onclick = () => switchStmtTab(b.dataset.stmtTab));
$('hSearch').oninput = e => { histQ = (e.target.value || '').trim().toLowerCase(); renderStatementHistory(); };
$('hAccount').onchange = e => { histAccount = e.target.value; renderStatementHistory(); };
$('hCategory').onchange = e => { histCategory = e.target.value; renderStatementHistory(); };
$('stmtHistoryPanel').addEventListener('change', e => {
  if (e.target.matches('[data-sel]')) {
    if (e.target.checked) histSel.add(e.target.dataset.sel); else histSel.delete(e.target.dataset.sel);
    renderStatementHistory();
  } else if (e.target.matches('[data-cat-id]')) {
    saveCategory(e.target.dataset.catId, e.target.value);
  }
});
$('stmtHistoryPanel').addEventListener('click', e => {
  if (e.target.matches('[data-sort]')) {
    const key = e.target.dataset.sort;
    if (histSort.key === key) histSort.dir = -histSort.dir; else { histSort.key = key; histSort.dir = 1; }
    renderStatementHistory();
  } else if (e.target.matches('[data-selall]')) {
    const on = e.target.checked;
    histRows().filter(histMatches).forEach(r => (on ? histSel.add(r.id) : histSel.delete(r.id)));
    renderStatementHistory();
  } else if (e.target.matches('[data-bulk-apply]')) {
    applyBulkCategory();
  } else if (e.target.matches('[data-bulk-clear]')) {
    histSel.clear();
    renderStatementHistory();
  } else if (e.target.matches('[data-del]')) {
    applyBulkDelete();
  }
});

$('adviceAnalyse').onclick = startAdvice;
$('adviceSend').onclick = () => sendAdvice();
$('adviceInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendAdvice(); });
$('adviceRestart').onclick = () => { $('adviceMessages').replaceChildren(); startAdvice(); };

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
init();
