import { onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, confirmPasswordReset } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { auth, dbList, dbInsert, dbUpdate, dbDelete, dbBulkDelete, dbNewId, dbBulkSet, dbCommit } from './db.js';
import { remapBackup, BACKUP_TABLES, toGbp as convertToGbp, snapshotTotal, compareSnapshots, snapshotDocument } from './logic.js';

const $ = id => document.getElementById(id);
const sym = c => ({ EUR: '€', GBP: '£', USD: '$' }[c] || c || '');
const fmt = (v, c, dec = 0) => {
  const digits = new Intl.NumberFormat('en-GB', { maximumFractionDigits: dec }).format(Math.abs(Number(v) || 0));
  return `${Number(v) < 0 && /[1-9]/.test(digits) ? '−' : ''}${sym(c)}${digits}`;
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const daysInMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => iso(new Date());
const toast = message => {
  const body = typeof message === 'string' ? message : String(message?.message || message);
  const el = Object.assign(document.createElement('div'), { className: 'toast', textContent: body });
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
};

const DB = { accounts: [], investments: [], recurring: [], valuations: [], snapshots: [] };
let snapshotsLoaded = false;
const FX = { eurPerGbp: 1.132, gbpPerEur: 0.8834, usdPerGbp: 1.28, date: null, live: false };
const projectMonths = 3;
let modalAddKind = 'investment';
let editing = { kind: null, id: null, row: null };
let manageTab = 'accounts';

/* ------------------------------------------------------------------ auth */

function friendlyAuthError(err) {
  const code = err && err.code ? String(err.code) : '';
  const map = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/user-not-found': 'No account exists for that email.',
    'auth/wrong-password': 'Incorrect password.',
    'auth/invalid-email': 'That email address is not valid.',
    'auth/email-already-in-use': 'An account already exists for that email — sign in instead.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts — wait a moment and try again.',
    'auth/network-request-failed': 'Network problem — check your connection.',
  };
  return map[code] || (err && err.message) || 'Could not complete that action.';
}

function authGate(setup = false) {
  document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card"><a class="brand" href="#"><span class="brand-mark">H</span><span>Happy Wallet</span></a>${setup ? '<div class="setup-warning">Set your Firebase config in <code>config.js</code> to enable private, cross-device storage.</div>' : ''}<p class="eyebrow">PRIVATE PERSONAL FINANCE</p><h1>Your money. Your private space.</h1><p>Sign in to securely save your data and access it from your phone or computer.</p><form id="authForm"><label>Email address<input type="email" id="authEmail" autocomplete="email" required placeholder="you@example.com"></label><label>Password<input type="password" id="authPassword" autocomplete="current-password" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Sign in</button></form><button class="auth-switch" id="authSwitch">New here? Create a private account</button><button class="auth-switch" id="authForgot" type="button">Forgot your password?</button><small>Happy Wallet never shares or sells your financial data.</small></section></div>`);
  if (setup) return;
  let signUp = false;
  $('authSwitch').onclick = () => {
    signUp = !signUp;
    document.querySelector('#authForm button').textContent = signUp ? 'Create account' : 'Sign in';
    $('authSwitch').textContent = signUp ? 'Already have an account? Sign in' : 'New here? Create a private account';
  };
  $('authForgot').onclick = passwordResetRequestGate;
  $('authForm').onsubmit = async event => {
    event.preventDefault();
    const email = $('authEmail').value, password = $('authPassword').value;
    try {
      if (signUp) {
        await createUserWithEmailAndPassword(auth, email, password);
        toast('Account created. You can use the verification link from your inbox for extra security.');
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      toast(friendlyAuthError(err));
    }
  };
}
function replaceAuthScreen(content) { document.querySelector('.auth-screen')?.remove(); document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card">${content}</section></div>`); }
function passwordResetRequestGate() {
  replaceAuthScreen(`<a class="brand" href="#"><span class="brand-mark">H</span><span>Happy Wallet</span></a><p class="eyebrow">PASSWORD RECOVERY</p><h1>Reset your password</h1><p>Enter the email address for your account and we’ll send a secure reset link.</p><form id="resetRequestForm"><label>Email address<input type="email" id="resetEmail" autocomplete="email" required placeholder="you@example.com"></label><button class="save-button" type="submit">Send reset link</button></form><button class="auth-switch" id="backToSignIn" type="button">Back to sign in</button></section></div>`);
  $('backToSignIn').onclick = authGate;
  $('resetRequestForm').onsubmit = async event => {
    event.preventDefault();
    try {
      await sendPasswordResetEmail(auth, $('resetEmail').value);
      toast('If an account exists for that email, a reset link is on its way.');
    } catch (err) {
      toast(friendlyAuthError(err));
    }
  };
}
function recoverGate(oobCode) {
  replaceAuthScreen(`<a class="brand" href="#"><span class="brand-mark">H</span><span>Happy Wallet</span></a><p class="eyebrow">PASSWORD RECOVERY</p><h1>Choose a new password</h1><p>Set a strong password you have not used elsewhere.</p><form id="passwordUpdateForm"><label>New password<input type="password" id="newPassword" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Save new password</button></form><button class="auth-switch" id="backToSignIn" type="button">Back to sign in</button></section></div>`);
  $('backToSignIn').onclick = () => { window.history.replaceState(null, '', window.location.pathname); document.querySelector('.auth-screen')?.remove(); authGate(); };
  $('passwordUpdateForm').onsubmit = async event => {
    event.preventDefault();
    try {
      await confirmPasswordReset(auth, oobCode, $('newPassword').value);
      window.history.replaceState(null, '', window.location.pathname);
      document.querySelector('.auth-screen')?.remove();
      toast('Your password has been updated. Sign in with it now.');
      authGate();
    } catch (err) {
      toast(friendlyAuthError(err));
    }
  };
}

/* ------------------------------------------------------------------ data */

async function loadRate() {
  try {
    const r = await (await fetch('https://api.frankfurter.app/latest?from=GBP&to=EUR,USD')).json();
    if (r && r.rates) {
      if (r.rates.EUR) { FX.eurPerGbp = r.rates.EUR; FX.gbpPerEur = Number((1 / FX.eurPerGbp).toFixed(4)); }
      if (r.rates.USD) { FX.usdPerGbp = r.rates.USD; }
      FX.date = r.date || null;
      FX.live = true;
      return;
    }
  } catch { /* offline */ }
  FX.live = false;
}

async function fetchAll() {
  [DB.accounts, DB.investments, DB.recurring, DB.valuations] = await Promise.all(['accounts', 'investments', 'recurring', 'valuations'].map(dbList));
  try {
    DB.snapshots = await dbList('snapshots');
    snapshotsLoaded = true;
  } catch (err) {
    snapshotsLoaded = false;
    toast(`Could not load your snapshots: ${err.message || err}`);
  }
}

function downloadFile(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// Reads every table fresh, including the imported transactions and categories the app no longer shows.
async function exportBackup() {
  const dump = { app: 'happywallet', version: 1, exportedAt: new Date().toISOString(), source: 'backup export' };
  try {
    for (const t of BACKUP_TABLES) dump[t] = (await dbList(t)).map(({ user_id, ...row }) => row);
  } catch (err) {
    return toast(`Could not create the backup: ${err.message || err}`);
  }
  const total = BACKUP_TABLES.reduce((n, t) => n + dump[t].length, 0);
  if (!total) return toast('Nothing to back up yet — add some data first.');
  downloadFile(JSON.stringify(dump, null, 2), `happywallet-backup-${todayISO()}.json`, 'application/json');
  toast(`Backup downloaded (${total} records).`);
}

async function importBackup() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    let dump;
    try { dump = JSON.parse(await f.text()); }
    catch { return toast('That file is not a valid JSON backup.'); }
    if (!dump || dump.app !== 'happywallet') return toast('Not a Happy Wallet backup file.');
    const tables = BACKUP_TABLES;
    const total = tables.reduce((n, t) => n + (Array.isArray(dump[t]) ? dump[t].length : 0), 0);
    if (!total) return toast('The backup file contains no data.');
    if (!confirm(`This will REPLACE all current data on all your devices with the backup (${total} records). Continue?`)) return;
    // Backups made before snapshots existed have none, so keep the current ones and re-link them.
    if (!Array.isArray(dump.snapshots)) {
      try { dump.snapshots = await dbList('snapshots'); }
      catch (err) { return toast(`Restore did not start: ${err.message || err}`); }
    }
    // Write the backup first and remove the old records only once all of it is saved.
    const next = remapBackup(dump, dbNewId);
    const old = {};
    try {
      for (const t of tables) old[t] = (await dbList(t)).map(r => r.id);
      for (const t of tables) await dbBulkSet(t, next[t]);
    } catch (err) {
      let undone = true;
      for (const t of tables) {
        if (!old[t]) continue;
        try {
          const before = new Set(old[t]);
          await dbBulkDelete(t, (await dbList(t)).map(r => r.id).filter(id => !before.has(id)));
        } catch { undone = false; }
      }
      await refresh().catch(() => {});
      return toast(`Restore failed, and your existing data was kept${undone ? '' : ', but some backup records were left alongside it. Run the restore again to clear them'}. ${err.message || err}`);
    }
    try {
      for (const t of tables) await dbBulkDelete(t, old[t]);
    } catch (err) {
      await refresh().catch(() => {});
      return toast('Your backup was restored, but some old records could not be removed. Run the restore again to clear them. ' + (err.message || err));
    }
    toast(`Restored ${total} records from backup.`);
    await refresh();
  };
  inp.click();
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
  try {
    await dbInsert('valuations', { entity_type: type, entity_id: entityId, value: Number(value), recorded_on: recordedOn });
  } catch (err) {
    toast(`Value recorded but log failed: ${err.message || err}`);
  }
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

const toGbp = (amount, c) => convertToGbp(amount, c, FX);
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
  
  // Compare with the snapshot before the latest one, because the latest normally matches today's balances.
  const latest = DB.snapshots.at(-1);
  const prevSnapshot = DB.snapshots.at(-2) || (latest && latest.taken_on < todayISO() ? latest : null);
  const prevNetWorth = prevSnapshot ? snapshotTotal(prevSnapshot) : 0;
  const netWorthDelta = prevSnapshot ? gbpTotal - prevNetWorth : 0;
  const netWorthDeltaPct = prevNetWorth > 0 ? (netWorthDelta / prevNetWorth * 100) : 0;
  const prevIn = (c, isCash) => prevSnapshot ? prevSnapshot.items.filter(i => i.currency === c && (i.kind === 'account') === isCash).reduce((s, i) => s + i.value, 0) : 0;
  renderSnapshotCard();
  
  $('netWorthTotal').hidden = !currencies.size;
  if (currencies.size) {
    const deltaHtml = prevSnapshot ? `<span class="net-delta ${netWorthDelta >= 0 ? 'positive' : 'negative'}">${netWorthDelta >= 0 ? '↑' : '↓'} ${fmt(Math.abs(netWorthDelta), 'GBP', 0)} (${Math.abs(netWorthDeltaPct).toFixed(1)}%) since ${niceDate(prevSnapshot.taken_on)}</span>` : '';
    const perf = DB.investments.filter(i => i.verification_status === 'verified' && Number(i.purchase_value) > 0);
    const retGbp = perf.reduce((s, i) => s + toGbp(Number(i.current_value) - Number(i.purchase_value), i.currency), 0);
    const costGbp = perf.reduce((s, i) => s + toGbp(Number(i.purchase_value), i.currency), 0);
    const retPct = costGbp > 0 ? (retGbp / costGbp) * 100 : 0;
    const retHtml = perf.length ? `<div class="net-return ${retGbp >= 0 ? 'pos' : 'neg'}">Invested growth (cost basis): ${retGbp >= 0 ? '↗' : '↘'} ${fmt(Math.abs(retGbp), 'GBP', 0)} (${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%) all-time</div>` : '';
    $('netWorthTotal').innerHTML = `<div class="net-label">Total net worth <span class="net-conv">converted to £ using ${FX.live ? `ECB rates · ${FX.date}` : 'cached rates (offline)'}</span></div><div class="net-value">${fmt(gbpTotal, 'GBP', 0)}${deltaHtml}</div>${retHtml}`;
  }
  
  $('currencyGrid').replaceChildren();
  [...currencies].forEach(c => {
    const { cash, invested } = perCur[c];
    const total = cash + invested;
    
    const prevCash = prevIn(c, true);
    const prevInvested = prevIn(c, false);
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
    $('attentionText').textContent = `${drafts} saved item${drafts === 1 ? '' : 's'} ${drafts === 1 ? 'is' : 'are'} not counted in your totals yet. Take a snapshot to confirm the balance${drafts === 1 ? '' : 's'}.`;
  } else $('attentionCard').hidden = true;
}

function renderAccountsList() {
  const list = $('accountsList');
  list.replaceChildren();
  const visible = DB.accounts.filter(a => a.verification_status !== 'archived');
  if (!visible.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'No bank accounts yet — add one under Accounts.'; list.append(e); return; }
  visible.forEach(a => {
    const row = document.createElement('div');
    row.className = 'account-row clickable';
    row.onclick = () => openAccountModal(a);
    const logo = document.createElement('div'); logo.className = 'bank-logo'; logo.textContent = (a.institution || a.name).slice(0, 1).toUpperCase();
    const copy = document.createElement('div'); copy.className = 'm-copy';
    const name = document.createElement('strong'); name.textContent = a.name;
    const small = document.createElement('small');
    small.textContent = [a.institution, a.country, a.annual_interest_rate != null ? `${Number(a.annual_interest_rate).toFixed(2)}%${a.rate_type ? ' ' + a.rate_type : ''}` : null, a.verification_status === 'draft' ? 'Not counted yet' : null].filter(Boolean).join(' · ');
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
  if (!rows.length) { const e = document.createElement('p'); e.className = 'empty'; e.textContent = 'No investments or pensions yet — add them under Accounts.'; list.append(e); return; }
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
      const small = document.createElement('small'); small.textContent = `${i.account_type === 'pension' ? 'Pension' : 'Investment'} · ${i.market || '—'}${i.verification_status === 'draft' ? ' · Not counted yet' : ''}`;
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
  
  $('flowSummary').replaceChildren();
  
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

/* ---------------------------------------------------------- snapshots */

const niceDate = d => parseDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const changeHtml = (n, currency) => Math.abs(n) < 0.005 ? '<span class="snap-same">no change</span>' : `<span class="${n > 0 ? 'delta-pos' : 'delta-neg'}">${n > 0 ? '+' : '−'}${fmt(Math.abs(n), currency, 2)}</span>`;

// Everything a snapshot covers, in the order it is shown.
function snapshotRows() {
  const live = r => r.verification_status !== 'archived';
  const investments = DB.investments.filter(live).map(i => ({ row: i, table: 'investments', kind: i.account_type === 'pension' ? 'pension' : 'investment', field: 'current_value', provider: i.provider }));
  return [
    ...DB.accounts.filter(live).map(a => ({ row: a, table: 'accounts', kind: 'account', field: 'balance', provider: a.institution })),
    ...investments.filter(i => i.kind === 'investment'),
    ...investments.filter(i => i.kind === 'pension')
  ];
}

function openSnapshotForm() {
  if (!snapshotsLoaded) return toast('Your snapshots have not loaded. Check your connection and reload the page.');
  if (!snapshotRows().length) { switchView('manage'); return toast('Add your accounts here first, then take a snapshot.'); }
  switchView('snapshots');
  if ($('snapForm').hidden) {
    $('snapFields').replaceChildren();
    $('snapForm').hidden = false;
    renderSnapshotForm();
  }
  $('snapForm').scrollIntoView({ block: 'start' });
}

function closeSnapshotForm() {
  $('snapForm').hidden = true;
  $('snapFields').replaceChildren();
}

function renderSnapshotForm() {
  const rows = snapshotRows();
  if (!rows.length) return closeSnapshotForm();
  // Keep what has been typed so far if the accounts are reloaded while the form is open.
  const typed = new Map([...$('snapFields').querySelectorAll('input')].filter(i => i.value !== i.defaultValue).map(i => [i.dataset.id, i.value]));
  const headings = { account: 'Bank accounts', investment: 'Investments', pension: 'Pensions' };
  $('snapFields').innerHTML = rows.map(({ row, kind, field, provider }, i) => `${i && rows[i - 1].kind === kind ? '' : `<h3 class="snap-group">${headings[kind]}</h3>`}
    <label class="snap-field"><span class="m-copy"><strong>${esc(row.name)}</strong><small>${esc(provider || '')}</small></span>
      <span class="snap-input"><span>${esc(sym(row.currency))}</span><input type="number" step="any" required data-id="${esc(row.id)}" value="${esc(row[field])}" /></span></label>`).join('');
  $('snapFields').querySelectorAll('input').forEach(i => { if (typed.has(i.dataset.id)) i.value = typed.get(i.dataset.id); });
  const today = DB.snapshots.some(s => s.taken_on === todayISO());
  $('snapHint').textContent = `These are your latest balances. Change the ones that moved, then save.${today ? ' You already took a snapshot today, so saving updates it.' : ''}`;
  $('snapSave').textContent = today ? 'Update today’s snapshot' : 'Save snapshot';
  renderSnapshotFormTotal();
}

function readSnapshotForm() {
  const inputs = new Map([...$('snapFields').querySelectorAll('input')].map(i => [i.dataset.id, i]));
  return snapshotRows().map(r => ({ ...r, value: inputs.get(r.row.id)?.valueAsNumber ?? NaN }));
}

function renderSnapshotFormTotal() {
  const total = readSnapshotForm().reduce((s, r) => s + toGbp(r.value || 0, r.row.currency), 0);
  $('snapTotal').textContent = fmt(total, 'GBP', 0);
}

async function saveSnapshot(event) {
  event.preventDefault();
  const btn = $('snapSave');
  if (btn.disabled) return;
  const rows = readSnapshotForm();
  if (rows.some(r => !Number.isFinite(r.value))) return toast('Enter a value for every account. Use 0 if it is empty.');
  btn.disabled = true;
  try {
    await loadRate();
    const today = todayISO();
    const existing = DB.snapshots.find(s => s.taken_on === today);
    const ops = [{ op: 'set', table: 'snapshots', id: existing ? existing.id : dbNewId('snapshots'), data: {
      taken_on: today,
      created_at: new Date().toISOString(),
      rates: { eurPerGbp: FX.eurPerGbp, usdPerGbp: FX.usdPerGbp, date: FX.date },
      items: rows.map(({ row, kind, provider, value }) => ({ entity_id: row.id, kind, name: row.name, provider: provider || null, currency: row.currency, value, interest_rate: row.annual_interest_rate ?? null }))
    } }];
    // The snapshot becomes the current balances, in the same write so the two can never disagree.
    rows.forEach(({ row, table, field, value }) => {
      const changed = Number(row[field]) !== value;
      if (changed || row.verification_status !== 'verified') ops.push({ op: 'update', table, id: row.id, data: { [field]: value, verification_status: 'verified' } });
      if (changed) ops.push({ op: 'set', table: 'valuations', id: dbNewId('valuations'), data: { entity_type: table === 'accounts' ? 'account' : 'investment', entity_id: row.id, value, recorded_on: today, created_at: new Date().toISOString() } });
    });
    await dbCommit(ops);
  } catch (err) {
    return toast(`Could not save the snapshot: ${err.message || err}`);
  } finally {
    btn.disabled = false;
  }
  closeSnapshotForm();
  toast('Snapshot saved.');
  await refresh();
}

async function deleteSnapshot(snapshot) {
  if (!confirm(`Delete the snapshot from ${niceDate(snapshot.taken_on)}? Your current balances stay as they are. This cannot be undone.`)) return;
  try {
    await dbDelete('snapshots', snapshot.id);
  } catch (err) {
    return toast(`Could not delete: ${err.message || err}`);
  }
  toast('Snapshot deleted.');
  await refresh();
}

function downloadSnapshots() {
  const latest = DB.snapshots.at(-1);
  if (!latest) return toast('Take a snapshot first.');
  downloadFile(snapshotDocument(DB.snapshots, DB), `happywallet-snapshot-${latest.taken_on}.md`, 'text/markdown');
}

async function copySnapshots() {
  if (!DB.snapshots.length) return toast('Take a snapshot first.');
  try {
    await navigator.clipboard.writeText(snapshotDocument(DB.snapshots, DB));
    toast('Copied. Paste it into any AI chat.');
  } catch {
    toast('Your browser blocked copying. Use Download instead.');
  }
}

function renderSnapshotCard() {
  const latest = DB.snapshots.at(-1);
  $('snapCardTitle').textContent = latest ? `Last snapshot: ${niceDate(latest.taken_on)}` : 'Take your first snapshot';
  $('snapCardText').textContent = latest
    ? 'Take a new one whenever you like, or download your snapshots to ask any AI for advice.'
    : 'Record what is in each account today. You can then download it and ask any AI for advice.';
  $('snapCardDownload').hidden = !latest;
}

function renderSnapshots() {
  if (!$('snapForm').hidden) renderSnapshotForm();
  $('snapDownloadPanel').hidden = !DB.snapshots.length;
  const list = $('snapHistory');
  list.replaceChildren();
  if (!DB.snapshots.length) {
    list.append(Object.assign(document.createElement('p'), { className: 'empty', textContent: snapshotsLoaded ? 'No snapshots yet.' : 'Your snapshots could not be loaded.' }));
    return;
  }
  for (let n = DB.snapshots.length - 1; n >= 0; n--) {
    const s = DB.snapshots[n], prev = DB.snapshots[n - 1];
    const { items, removed } = compareSnapshots(s, prev);
    const el = document.createElement('details');
    el.className = 'snap-item';
    el.innerHTML = `<summary><strong>${niceDate(s.taken_on)}</strong><span class="snap-change">${prev ? changeHtml(snapshotTotal(s) - snapshotTotal(prev), 'GBP') : 'first snapshot'}</span><b>${fmt(snapshotTotal(s), 'GBP', 0)}</b></summary>
      ${items.map(i => `<div class="snap-line"><span class="m-copy"><strong>${esc(i.name)}</strong><small>${esc(i.provider || '')}</small></span><span class="snap-change">${!prev ? '' : i.change === null ? 'new' : changeHtml(i.change, i.currency)}</span><b>${fmt(i.value, i.currency, 2)}</b></div>`).join('')}
      ${removed.length ? `<p class="snap-removed">No longer included: ${removed.map(i => `${esc(i.name)} (${fmt(i.value, i.currency, 2)})`).join(', ')}</p>` : ''}
      <div class="m-actions"><button class="delete" type="button">Delete snapshot</button></div>`;
    el.querySelector('.delete').onclick = () => deleteSnapshot(s);
    list.append(el);
  }
}

/* ------------------------------------------------------------- manage */

function switchManageTab(tab) {
  manageTab = tab;
  document.querySelectorAll('.manage-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('tab-accounts').hidden = tab !== 'accounts';
  $('tab-investments').hidden = tab !== 'investments';
  $('tab-pensions').hidden = tab !== 'pensions';
  $('tab-backup').hidden = tab !== 'backup';
}

function renderManage() {
  renderManageAccounts();
  renderManageGrouped('manageInvestments', DB.investments.filter(i => i.account_type !== 'pension'));
  renderManageGrouped('managePensions', DB.investments.filter(i => i.account_type === 'pension'));
}

function draftBadge(row) { if (row.verification_status !== 'draft') return []; const el = document.createElement('span'); el.className = 'status-badge draft'; el.textContent = 'not counted yet'; return [el]; }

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
    actions.append(ed);
    if (a.verification_status === 'draft') { const v = document.createElement('button'); v.className = 'verify'; v.textContent = 'Count it'; v.onclick = () => setVerified('account', a); actions.append(v); }
    const del = document.createElement('button'); del.className = 'delete'; del.textContent = 'Delete'; del.onclick = () => deleteRow('account', a);
    actions.append(del);
    row.append(logo, copy, bal, ...draftBadge(a), actions);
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
      if (i.verification_status === 'draft') { const v = document.createElement('button'); v.className = 'verify'; v.textContent = 'Count it'; v.onclick = () => setVerified('investment', i); actions.append(v); }
      const del = document.createElement('button'); del.className = 'delete'; del.textContent = 'Delete'; del.onclick = () => deleteRow('investment', i);
      actions.append(del);
      row.append(copy, bal, ...draftBadge(i), actions);
      g.append(row);
    });
    list.append(g);
  });
}

/* -------------------------------------------------------------- views */

const VIEWS = { overview: 'Overview', snapshots: 'Snapshots', cashflow: 'Cash flow', manage: 'Accounts' };

function switchView(view) {
  Object.keys(VIEWS).forEach(v => { $('view-' + v).hidden = v !== view; });
  document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.getAttribute('data-view') === view));
  $('viewTitle').textContent = VIEWS[view];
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
  if ($('aBalance').value === '' || !Number.isFinite(balance)) return $('aBalance').focus();
  const rate = $('aRate').value;
  const payload = {
    name, institution: $('aInstitution').value.trim() || null,
    country: $('aCountry').value, currency: $('aCurrency').value,
    balance,
    annual_interest_rate: rate === '' ? null : Number(rate),
    rate_type: rate === '' ? null : (editing.row && editing.row.rate_type) || 'variable',
    interest_payout_frequency: $('aFreq').value || null
  };
  let id = editing.id;
  try {
    if (editing.id) {
      await dbUpdate('accounts', editing.id, payload);
    } else {
      id = (await dbInsert('accounts', { ...payload, verification_status: 'verified' })).id;
    }
  } catch (err) {
    return toast(`Could not save account: ${err.message || err}`);
  }
  const prev = latestValuation('account', id);
  const valDate = $('aValueDate').value || todayISO();
  if (!editing.id || !prev || Number(prev.value) !== balance) await recordValuation('account', id, balance, valDate);
  toast(editing.id ? 'Account updated.' : 'Account saved.');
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
  const payload = {
    name,
    provider: provider || null,
    market: $('iMarket').value,
    currency: $('iCurrency').value,
    current_value: value,
    account_type: isPension ? 'pension' : 'investment',
    div_yield: dy === '' ? null : Number(dy),
    purchase_value: pv === '' ? null : Number(pv),
    purchase_date: pd === '' ? null : pd
  };
  let id = editing.id;
  try {
    if (editing.id) {
      await dbUpdate('investments', editing.id, payload);
    } else {
      id = (await dbInsert('investments', { ...payload, verification_status: 'verified' })).id;
    }
  } catch (err) {
    return toast(`Could not save: ${err.message || err}`);
  }
  const prev = latestValuation('investment', id);
  const valDate = $('iValueDate').value || todayISO();
  if (!editing.id || !prev || Number(prev.value) !== value) await recordValuation('investment', id, value, valDate);
  toast(editing.id ? 'Updated.' : (isPension ? 'Pension saved.' : 'Investment saved.'));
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
  try {
    if (editing.id) await dbUpdate('recurring', editing.id, payload);
    else await dbInsert('recurring', payload);
  } catch (err) {
    return toast(`Could not save payment: ${err.message || err}`);
  }
  toast(editing.id ? 'Payment updated.' : 'Payment scheduled.');
  closeModal('recurringModal');
  await refresh();
}

/* ----------------------------------------------------------- actions */

async function setVerified(kind, row) {
  const table = kind === 'account' ? 'accounts' : 'investments';
  try {
    await dbUpdate(table, row.id, { verification_status: 'verified' });
  } catch (err) {
    return toast(`Could not verify: ${err.message || err}`);
  }
  toast('Now counted in your totals.');
  await refresh();
}

async function toggleRecurring(item) {
  try {
    await dbUpdate('recurring', item.id, { active: !item.active });
  } catch (err) {
    return toast(`Could not update: ${err.message || err}`);
  }
  await refresh();
}

async function deleteRow(kind, row) {
  const label = kind === 'account' ? 'account' : kind === 'recurring' ? 'payment' : 'record';
  if (!confirm(`Delete ${label} "${row.name}" permanently? This cannot be undone.`)) return;
  const table = kind === 'recurring' ? 'recurring' : kind === 'account' ? 'accounts' : 'investments';
  try {
    await dbDelete(table, row.id);
  } catch (err) {
    return toast(`Could not delete: ${err.message || err}`);
  }
  toast('Deleted.');
  await refresh();
}

/* -------------------------------------------------------------- render */

function render() {
  renderOverview();
  renderCashflow();
  renderManage();
  renderSnapshots();
}

/* ---------------------------------------------------------------- init */

async function init() {
  const params = new URLSearchParams(window.location.search);
  const oobCode = params.get('oobCode');
  if (oobCode) return recoverGate(oobCode);
  if (auth.currentUser) await refresh();
  else authGate();
  onAuthStateChanged(auth, async (user) => {
    const screen = document.querySelector('.auth-screen');
    if (user) {
      if (screen) { screen.remove(); await refresh(); }
    } else if (!screen) {
      authGate();
    }
  });
}

/* ------------------------------------------------------------- wiring */

document.querySelectorAll('[data-view]').forEach(el => el.onclick = e => {
  e.preventDefault();
  const v = el.getAttribute('data-view');
  switchView(v);
});

$('btnExportBackup').onclick = exportBackup;
$('btnRestoreBackup').onclick = importBackup;

document.querySelectorAll('.manage-tabs button').forEach(b => b.onclick = () => switchManageTab(b.dataset.tab));
$('btnAddAccount').onclick = () => openAccountModal();
$('btnAddInvestment').onclick = () => { modalAddKind = 'investment'; openInvestmentModal(); };
$('btnAddPension').onclick = () => { modalAddKind = 'pension'; openInvestmentModal(); };
$('btnAddRecurring').onclick = () => openRecurringModal();
document.querySelectorAll('[data-new-snapshot]').forEach(b => b.onclick = openSnapshotForm);
document.querySelectorAll('[data-download-snapshot]').forEach(b => b.onclick = downloadSnapshots);
$('btnCopySnapshot').onclick = copySnapshots;
$('snapFields').addEventListener('input', renderSnapshotFormTotal);
$('snapForm').onsubmit = saveSnapshot;
$('snapCancel').onclick = closeSnapshotForm;
$('resetPassword').onclick = passwordResetRequestGate;
$('signOut').onclick = async () => { await signOut(auth); window.location.reload(); };

document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => closeModal(b.dataset.close));
document.querySelectorAll('.modal-backdrop').forEach(m => m.onclick = e => { if (e.target === m) closeModal(m.id); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAllModals(); });

$('saveAccount').onclick = saveAccount;
$('saveInvestment').onclick = saveInvestment;
$('saveRecurring').onclick = saveRecurring;

$('aCountry').onchange = e => { const d = { NL: 'EUR', UK: 'GBP', Other: 'EUR' }[e.target.value]; if (d) $('aCurrency').value = d; };
$('rAccount').onchange = onRecurringAccountChange;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
init();
