import { onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, confirmPasswordReset } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { auth, dbList, dbInsert, dbUpdate, dbDelete, dbBulkDelete, dbNewId, dbBulkSet, dbCommit } from './db.js';
import { remapBackup, BACKUP_TABLES, toGbp as convertToGbp, snapshotTotal, compareSnapshots, lastKnown, resolveSnapshots, snapshotDocument } from './logic.js';

const $ = id => document.getElementById(id);
const sym = c => ({ EUR: '€', GBP: '£', USD: '$' }[c] || c || '');
const fmt = (v, c, dec = 0) => {
  const digits = new Intl.NumberFormat('en-GB', { maximumFractionDigits: dec, minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : dec }).format(Math.abs(Number(v) || 0));
  return `${Number(v) < 0 && /[1-9]/.test(digits) ? '−' : ''}${sym(c)}${digits}`;
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => iso(new Date());
const toast = message => {
  const body = typeof message === 'string' ? message : String(message?.message || message);
  const el = Object.assign(document.createElement('div'), { className: 'toast', textContent: body });
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
};

const DB = { accounts: [], investments: [], valuations: [], snapshots: [] };
let snapshotsLoaded = false;
const FX = { eurPerGbp: 1.132, usdPerGbp: 1.28, date: null, live: false };
let modalAddKind = 'investment';
let editing = { kind: null, id: null, row: null };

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

function authGate() {
  document.querySelector('.auth-screen')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card"><a class="brand" href="#"><span class="brand-mark">H</span><span>Happy Wallet</span></a><p class="eyebrow">PRIVATE PERSONAL FINANCE</p><h1>Your money. Your private space.</h1><p>Sign in to securely save your data and access it from your phone or computer.</p><form id="authForm"><label>Email address<input type="email" id="authEmail" autocomplete="email" required placeholder="you@example.com"></label><label>Password<input type="password" id="authPassword" autocomplete="current-password" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Sign in</button></form><button class="auth-switch" id="authSwitch">New here? Create a private account</button><button class="auth-switch" id="authForgot" type="button">Forgot your password?</button><small>Happy Wallet never shares or sells your financial data.</small></section></div>`);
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
      if (r.rates.EUR) { FX.eurPerGbp = r.rates.EUR; }
      if (r.rates.USD) { FX.usdPerGbp = r.rates.USD; }
      FX.date = r.date || null;
      FX.live = true;
      return;
    }
  } catch { /* offline */ }
  FX.live = false;
}

async function fetchAll() {
  [DB.accounts, DB.investments, DB.valuations] = await Promise.all(['accounts', 'investments', 'valuations'].map(dbList));
  try {
    DB.snapshots = resolveSnapshots(await dbList('snapshots'), DB.valuations);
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

// Reads every table fresh, including what the app no longer shows: imported transactions, categories and Cash flow payments.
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
  return true;
}

function openFreshModal() {
  $('freshGo').disabled = true;
  openModal('freshModal');
}

// Clears the history but keeps every account. Safe to run again if it stops part-way.
async function startFresh() {
  const buttons = [$('freshGo'), $('freshBackup')];
  buttons.forEach(b => { b.disabled = true; });
  try {
    for (const t of BACKUP_TABLES.filter(t => t !== 'accounts' && t !== 'investments')) await dbBulkDelete(t, (await dbList(t)).map(r => r.id));
    // An empty balance (not 0) makes the first new snapshot ask for every value.
    const ops = [
      ...(await dbList('accounts')).map(r => ({ op: 'update', table: 'accounts', id: r.id, data: { balance: null } })),
      ...(await dbList('investments')).map(r => ({ op: 'update', table: 'investments', id: r.id, data: { current_value: null } }))
    ];
    if (ops.length) await dbCommit(ops);
    localStorage.removeItem('hw_snapshots');
  } catch (err) {
    await refresh().catch(() => {});
    $('freshGo').disabled = false;
    return toast(`This stopped before it finished. Press the button again to finish it. ${err.message || err}`);
  } finally {
    $('freshBackup').disabled = false;
  }
  closeModal('freshModal');
  viewedDate = null;
  await refresh();
  switchView('overview');
  toast('Done. Your accounts are still here, ready for a first snapshot.');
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
    .sort((a, b) => a.recorded_on < b.recorded_on ? -1 : a.recorded_on > b.recorded_on ? 1 : (a.created_at || '') < (b.created_at || '') ? -1 : 1);
  return list[list.length - 1] || null;
}

function investmentGain(inv) {
  const cost = Number(inv.purchase_value);
  if (!Number.isFinite(cost) || cost <= 0 || inv.current_value == null) return { has: false };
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
    await dbInsert('valuations', { entity_type: type, entity_id: entityId, value: Number(value), recorded_on: recordedOn, created_at: new Date().toISOString() });
  } catch (err) {
    toast(`Value recorded but log failed: ${err.message || err}`);
  }
}

async function refresh() { await Promise.all([loadRate(), fetchAll()]); render(); }

/* ----------------------------------------------------------- overview */

const niceDate = d => parseDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const longDate = d => parseDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const changeHtml = (n, currency, dec = 2) => Math.abs(n) < 0.005 ? '<span class="snap-same">no change</span>' : `<span class="${n > 0 ? 'delta-pos' : 'delta-neg'}">${n > 0 ? '+' : '−'}${fmt(Math.abs(n), currency, dec)}</span>`;
const KIND_LABELS = { account: 'Bank accounts', investment: 'Investments', pension: 'Pensions' };
let viewedDate = null; // the snapshot on screen; null means the latest

function daysAgo(date) {
  const n = Math.round((startOfToday() - parseDate(date)) / 86400000);
  return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`;
}

// Says which part of a total was not updated on the day. Empty for a full snapshot.
function partialNote(s) {
  const carried = s.items.filter(i => i.carried).length, missing = s.missing.length;
  if (!carried && !missing) return '';
  const all = s.items.length + missing;
  return `<div class="dash-partial">${s.items.length - carried} of ${all} accounts updated.${carried ? ` ${carried} use${carried === 1 ? 's its' : ' their'} last known balance.` : ''}${missing ? ` ${missing} ${missing === 1 ? 'has' : 'have'} no balance yet and ${missing === 1 ? 'is' : 'are'} not in the total.` : ''}</div>`;
}

function viewSnapshot(date) {
  viewedDate = date;
  renderOverview();
}

function renderOverview() {
  const all = DB.snapshots, n = all.length;
  $('dashEmpty').hidden = n > 0;
  $('dash').hidden = !n;
  if (!n) {
    $('dashEmptyText').textContent = snapshotsLoaded
      ? 'Record what is in each account on one day. Every snapshot you add shows up here by date, so you can see how things change.'
      : 'Your snapshots could not be loaded. Check your connection and reload the page.';
    return;
  }
  let at = all.findIndex(s => s.taken_on === viewedDate);
  if (at < 0) at = n - 1;
  const s = all[at], prev = all[at - 1], isLatest = at === n - 1;
  viewedDate = isLatest ? null : s.taken_on;
  const total = snapshotTotal(s), before = prev ? snapshotTotal(prev) : 0;

  $('dashDate').textContent = longDate(s.taken_on);
  $('dashWhen').textContent = `${daysAgo(s.taken_on)} · ${isLatest ? 'your latest snapshot' : `snapshot ${at + 1} of ${n}`}`;
  $('dashLatest').hidden = isLatest;

  const strip = $('dateStrip');
  strip.innerHTML = all.map((x, i) => {
    const d = parseDate(x.taken_on);
    return `<button type="button" class="date-chip" data-date="${esc(x.taken_on)}" aria-label="${esc(longDate(x.taken_on))}"${i === at ? ' aria-current="date"' : ''}><b>${d.getDate()}</b><span>${d.toLocaleDateString('en-GB', { month: 'short' })}</span><small>${d.getFullYear()}</small></button>`;
  }).join('');
  strip.hidden = n < 2;
  const chip = strip.children[at];
  strip.scrollLeft = chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2;

  const pct = before > 0 ? ` (${Math.abs((total - before) / before * 100).toFixed(1)}%)` : '';
  $('dashTotal').innerHTML = `<div class="net-label">Net worth on ${esc(niceDate(s.taken_on))}</div>
    <div class="net-value">${fmt(total, 'GBP', 0)}</div>
    <div class="dash-change">${prev ? `${changeHtml(total - before, 'GBP', 0)}${pct} since ${esc(niceDate(prev.taken_on))}` : 'Your first snapshot'}</div>
    ${partialNote(s)}
    <div class="dash-kinds">${Object.keys(KIND_LABELS).filter(k => s.items.some(i => i.kind === k)).map(k => `<div><span>${KIND_LABELS[k]}</span><b>${fmt(snapshotTotal(s, k), 'GBP', 0)}</b><small>${prev ? changeHtml(snapshotTotal(s, k) - snapshotTotal(prev, k), 'GBP', 0) : ''}</small></div>`).join('')}</div>
    <div class="net-conv">In £ at ${s.rates.date ? `European Central Bank rates from ${esc(niceDate(s.rates.date))}` : 'approximate rates'}: £1 = €${Number(s.rates.eurPerGbp).toFixed(3)}, $${Number(s.rates.usdPerGbp).toFixed(3)}</div>`;

  renderNotices(s, isLatest);
  $('chartPanel').hidden = n < 2;
  if (n > 1) renderChart(at);

  const { items, removed } = compareSnapshots(s, prev);
  const old = new Map((prev ? prev.items : []).map(i => [i.entity_id, i]));
  $('dashAccounts').innerHTML = `<table class="dash-table"><thead><tr><th>Account</th>${prev ? `<th class="num was">${esc(niceDate(prev.taken_on))}</th>` : ''}<th class="num now">${esc(niceDate(s.taken_on))}</th>${prev ? '<th class="num">Change</th>' : ''}</tr></thead>` +
    Object.keys(KIND_LABELS).map(k => {
      const rows = items.filter(i => i.kind === k), missing = s.missing.filter(i => i.kind === k);
      if (!rows.length && !missing.length) return '';
      return `<tbody><tr class="kind"><th colspan="${prev ? 4 : 2}">${KIND_LABELS[k]}</th></tr>${rows.map(i => {
        const was = old.get(i.entity_id);
        return `<tr><td><strong>${esc(i.name)}</strong><small>${esc(i.provider || '')}</small></td>${prev ? `<td class="num was">${was ? fmt(was.value, was.currency, 2) : '–'}</td>` : ''}<td class="num now${i.carried ? ' carried' : ''}">${fmt(i.value, i.currency, 2)}${i.carried ? `<small>from ${i.as_of ? esc(niceDate(i.as_of)) : 'earlier'}</small>` : ''}</td>${prev ? `<td class="num">${i.carried && !i.change ? '<span class="snap-same">not updated</span>' : i.change === null ? '<span class="snap-same">new</span>' : changeHtml(i.change, i.currency)}</td>` : ''}</tr>`;
      }).join('')}${missing.map(i => `<tr><td><strong>${esc(i.name)}</strong><small>${esc(i.provider || '')}</small></td>${prev ? '<td class="num was">–</td>' : ''}<td class="num now carried" colspan="${prev ? 2 : 1}">No balance yet</td></tr>`).join('')}</tbody>`;
    }).join('') + '</table>' +
    (removed.length ? `<p class="snap-removed">In the ${esc(niceDate(prev.taken_on))} snapshot but not this one: ${removed.map(i => `${esc(i.name)} (${fmt(i.value, i.currency, 2)})`).join(', ')}</p>` : '');
  $('dashEdit').onclick = () => openSnapshotForm(s.taken_on);
  $('dashDelete').onclick = () => deleteSnapshot(s);

  $('dashHistory').innerHTML = `<table class="dash-table"><thead><tr><th>Date</th><th class="num now">Net worth</th><th class="num">Change</th></tr></thead><tbody>${all.map((x, i) => `<tr${i === at ? ' class="on"' : ''}><td><button type="button" class="more" data-date="${esc(x.taken_on)}">${esc(niceDate(x.taken_on))}</button></td><td class="num now">${fmt(snapshotTotal(x), 'GBP', 0)}</td><td class="num">${i ? changeHtml(snapshotTotal(x) - snapshotTotal(all[i - 1]), 'GBP', 0) : '<span class="snap-same">first</span>'}</td></tr>`).reverse().join('')}</tbody></table>`;
}

// Things that are about today, so they only show with the latest snapshot.
function renderNotices(latest, isLatest) {
  const box = $('dashNotices');
  box.replaceChildren();
  if (!isLatest) return;
  const add = (text, action, run) => {
    const el = document.createElement('div');
    el.className = 'dash-notice';
    el.append(Object.assign(document.createElement('span'), { textContent: text }), Object.assign(document.createElement('button'), { type: 'button', className: 'more', textContent: action, onclick: run }));
    box.append(el);
  };
  const recorded = new Map(latest.items.map(i => [i.entity_id, i.value]));
  const moved = snapshotRows().filter(r => r.row[r.field] != null && recorded.get(r.row.id) !== Number(r.row[r.field])).length;
  if (moved) add(`${moved} account${moved === 1 ? ' has' : 's have'} been added or changed since this snapshot.`, 'New snapshot →', () => openSnapshotForm());
}

function renderChart(at) {
  const box = $('dashChart');
  const W = box.clientWidth, H = 190, L = 52, R = 16, T = 14, B = 28;
  if (!W) return;
  const points = DB.snapshots.map(s => ({ date: s.taken_on, time: parseDate(s.taken_on).getTime(), value: snapshotTotal(s) }));
  const first = points[0], last = points.at(-1);
  const values = points.map(p => p.value);
  const span = Math.max(...values) - Math.min(...values) || Math.abs(values[0]) * 0.1 || 1;
  const rough = span / 2, mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map(m => m * mag).find(m => m >= rough);
  const lo = Math.floor(Math.min(...values) / step) * step, hi = Math.max(Math.ceil(Math.max(...values) / step) * step, lo + step);
  const x = t => L + (t - first.time) / (last.time - first.time) * (W - L - R);
  const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const compact = v => `${v < 0 ? '−' : ''}£${new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 2 }).format(Math.abs(v))}`;
  const ticks = [];
  for (let k = 0; lo + k * step <= hi + step / 1000; k++) ticks.push(lo + k * step);
  const sel = points[at], sx = x(sel.time);
  const labels = [[first, 'start'], [last, 'end']];
  if (sx - L > 120 && W - R - sx > 120) labels.push([sel, 'middle']);
  box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Net worth from ${esc(niceDate(first.date))} to ${esc(niceDate(last.date))}. The same figures are in the table of all snapshots.">
      ${ticks.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`).join('')}
      <line class="cursor" x1="${sx}" x2="${sx}" y1="${T}" y2="${H - B}"/>
      <polyline points="${points.map(p => `${x(p.time)},${y(p.value)}`).join(' ')}"/>
      ${points.map((p, i) => i === at || points.length <= 24 ? `<circle cx="${x(p.time)}" cy="${y(p.value)}" r="${i === at ? 6 : 4}"${i === at ? ' class="on"' : ''}/>` : '').join('')}
      ${labels.map(([p, anchor]) => `<text x="${anchor === 'start' ? L : anchor === 'end' ? W - R : x(p.time)}" y="${H - 6}" text-anchor="${anchor}"${p === sel ? ' class="on"' : ''}>${esc(niceDate(p.date))}</text>`).join('')}
    </svg><div class="chart-tip" hidden></div>`;
  const tip = box.querySelector('.chart-tip'), cursor = box.querySelector('.cursor');
  const nearest = e => { const px = e.clientX - box.getBoundingClientRect().left; return points.reduce((a, p) => Math.abs(x(p.time) - px) < Math.abs(x(a.time) - px) ? p : a); };
  box.onpointermove = e => {
    const p = nearest(e);
    tip.hidden = false;
    tip.innerHTML = `<b>${fmt(p.value, 'GBP', 0)}</b><span>${esc(niceDate(p.date))}</span>`;
    tip.style.left = `${Math.min(Math.max(x(p.time), 60), W - 60)}px`;
    cursor.setAttribute('x1', x(p.time)); cursor.setAttribute('x2', x(p.time));
  };
  box.onpointerleave = () => { tip.hidden = true; cursor.setAttribute('x1', sx); cursor.setAttribute('x2', sx); };
  box.onclick = e => viewSnapshot(nearest(e).date);
}

/* ----------------------------------------------------- snapshot form */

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

// The rows of the form for one date: what is already saved for it, and the last balance known before it.
function snapshotFormRows(date) {
  const existing = DB.snapshots.find(s => s.taken_on === date);
  const isNewest = !DB.snapshots.some(s => s.taken_on > date);
  const typed = (existing ? existing.items : []).filter(i => !i.carried);
  const live = snapshotRows();
  const ids = new Set(live.map(r => r.row.id));
  // Accounts deleted since then stay in the snapshot when it is edited.
  const gone = (existing ? [...existing.items, ...existing.missing] : []).filter(i => !ids.has(i.entity_id))
    .map(i => ({ row: { id: i.entity_id, name: i.name, currency: i.currency }, table: null, kind: i.kind, provider: i.provider }));
  const order = Object.keys(KIND_LABELS);
  const rows = [...live, ...gone].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map(r => {
    const saved = typed.find(i => i.entity_id === r.row.id);
    const balance = r.table ? r.row[r.field] : null;
    // Balances from before the value log existed have no date.
    const last = lastKnown(r.row.id, date, DB.snapshots, DB.valuations, !!saved)
      || (!saved && balance != null && date === todayISO() ? { value: Number(balance), date: null } : null);
    return { ...r, saved, last };
  });
  return { rows, existing, isNewest };
}

function openSnapshotForm(date = todayISO()) {
  if (!snapshotsLoaded) return toast('Your snapshots have not loaded. Check your connection and reload the page.');
  if (!snapshotRows().length && !DB.snapshots.length) { switchView('manage'); return toast('Add your accounts here first, then take a snapshot.'); }
  $('snapFields').replaceChildren();
  $('snapDate').max = todayISO();
  $('snapDate').value = date;
  switchView('snapshot');
  renderSnapshotForm();
  window.scrollTo(0, 0);
}

function renderSnapshotForm() {
  const date = $('snapDate').value;
  const valid = !!date && date <= todayISO();
  $('snapSave').disabled = !valid;
  if (!valid) { $('snapHint').textContent = 'Choose today or an earlier date.'; return; }
  // Keep what has been typed so far when the date changes or the accounts are reloaded.
  const typed = new Map([...$('snapFields').querySelectorAll('input')].filter(i => i.value !== i.defaultValue).map(i => [i.dataset.id, i.value]));
  const { rows, existing, isNewest } = snapshotFormRows(date);
  $('snapFields').innerHTML = rows.map(({ row, kind, provider, last, saved }, i) => `${i && rows[i - 1].kind === kind ? '' : `<h3 class="snap-group">${KIND_LABELS[kind]}</h3>`}
    <label class="snap-field"><span class="m-copy"><strong>${esc(row.name)}</strong><small>${esc([provider, last ? `Last: ${fmt(last.value, row.currency, 2)}${last.date ? ` on ${niceDate(last.date)}` : ''}` : 'No balance yet'].filter(Boolean).join(' · '))}</small></span>
      <span class="snap-input"><span>${esc(sym(row.currency))}</span><input type="number" step="any" data-id="${esc(row.id)}" value="${esc(saved?.value)}" /></span></label>`).join('');
  $('snapFields').querySelectorAll('input').forEach(i => { if (typed.has(i.dataset.id)) i.value = typed.get(i.dataset.id); });
  $('snapTitle').textContent = `${existing ? 'Edit' : 'New'} snapshot`;
  $('snapHint').textContent = [
    existing ? `You already have a snapshot for ${longDate(date)}. Saving updates it.` : '',
    'Fill in only the accounts you want to update. A blank one keeps its last balance. Enter 0 if an account is empty.',
    isNewest ? '' : 'This is an earlier date, so your current balances stay as they are.'
  ].filter(Boolean).join(' ');
  $('snapSave').textContent = `Save for ${niceDate(date)}`;
  renderSnapshotFormTotal();
}

function readSnapshotForm() {
  const inputs = new Map([...$('snapFields').querySelectorAll('input')].map(i => [i.dataset.id, i]));
  const form = snapshotFormRows($('snapDate').value);
  return { ...form, rows: form.rows.map(r => { const i = inputs.get(r.row.id); return { ...r, value: i ? i.valueAsNumber : NaN, bad: !i || i.validity.badInput }; }) };
}

function renderSnapshotFormTotal() {
  if (!$('snapDate').value) return;
  const { rows, existing } = readSnapshotForm();
  const rates = existing && existing.taken_on !== todayISO() ? existing.rates : FX;
  const value = r => Number.isFinite(r.value) ? r.value : r.last ? r.last.value : 0;
  $('snapTotal').textContent = fmt(rows.reduce((s, r) => s + convertToGbp(value(r), r.row.currency, rates), 0), 'GBP', 0);
  $('snapCount').textContent = `${rows.filter(r => Number.isFinite(r.value)).length} of ${rows.length} filled in`;
}

// Past snapshots use the exchange rates of their own day.
async function ratesFor(date, existing) {
  if (date === todayISO()) await loadRate();
  else if (existing) return existing.rates;
  else {
    try {
      const r = await (await fetch(`https://api.frankfurter.app/${date}?from=GBP&to=EUR,USD`)).json();
      if (r.rates.EUR && r.rates.USD) return { eurPerGbp: r.rates.EUR, usdPerGbp: r.rates.USD, date: r.date };
    } catch { /* offline: use the current rates, marked as approximate */ }
    return { eurPerGbp: FX.eurPerGbp, usdPerGbp: FX.usdPerGbp, date: null };
  }
  return { eurPerGbp: FX.eurPerGbp, usdPerGbp: FX.usdPerGbp, date: FX.date };
}

async function saveSnapshot(event) {
  event.preventDefault();
  const btn = $('snapSave');
  if (btn.disabled) return;
  const date = $('snapDate').value, today = todayISO();
  const { rows, existing, isNewest } = readSnapshotForm();
  if (rows.some(r => r.bad)) return toast('One of the balances is not a number.');
  const filled = rows.filter(r => Number.isFinite(r.value));
  if (!filled.length) return toast('Enter at least one balance.');
  btn.disabled = true;
  try {
    const now = new Date().toISOString();
    const ops = [{ op: 'set', table: 'snapshots', id: existing ? existing.id : dbNewId('snapshots'), data: {
      taken_on: date,
      created_at: existing?.created_at || now,
      updated_at: now,
      rates: await ratesFor(date, existing),
      items: filled.map(({ row, kind, provider, saved, value }) => saved && date !== today ? { ...saved, value }
        : { entity_id: row.id, kind, name: row.name, provider: provider || null, currency: row.currency, value, interest_rate: row.annual_interest_rate ?? null }),
      skipped: rows.filter(r => !Number.isFinite(r.value)).map(({ row, kind, provider, last }) => ({ entity_id: row.id, kind, name: row.name, provider: provider || null, currency: row.currency, interest_rate: row.annual_interest_rate ?? null, last: last && !last.date ? last : null }))
    } }];
    // The newest snapshot also becomes the current balances, in the same write, unless a balance was edited after that date.
    if (isNewest) filled.filter(r => r.table).forEach(({ row, table, field, value }) => {
      const type = table === 'accounts' ? 'account' : 'investment';
      if (date !== today && latestValuation(type, row.id)?.recorded_on > date) return;
      const changed = row[field] == null || Number(row[field]) !== value;
      if (changed || row.verification_status !== 'verified') ops.push({ op: 'update', table, id: row.id, data: { [field]: value, verification_status: 'verified' } });
      if (changed) ops.push({ op: 'set', table: 'valuations', id: dbNewId('valuations'), data: { entity_type: type, entity_id: row.id, value, recorded_on: date, created_at: now } });
    });
    // Blanking a balance saved earlier for this date takes it back out of the current balances and the value log too.
    if (isNewest) rows.filter(r => r.table && r.saved && !Number.isFinite(r.value)).forEach(({ row, table, field, saved, last }) => {
      DB.valuations.filter(v => v.entity_id === row.id && v.recorded_on === date && Number(v.value) === saved.value).forEach(v => ops.push({ op: 'delete', table: 'valuations', id: v.id }));
      if (row[field] === saved.value) ops.push({ op: 'update', table, id: row.id, data: { [field]: last ? last.value : null } });
    });
    await dbCommit(ops);
  } catch (err) {
    return toast(`Could not save the snapshot: ${err.message || err}`);
  } finally {
    btn.disabled = false;
  }
  $('snapFields').replaceChildren();
  toast(`Snapshot saved for ${niceDate(date)}.`);
  await refresh();
  viewedDate = date;
  switchView('overview');
}

async function deleteSnapshot(snapshot) {
  if (!confirm(`Delete the snapshot from ${niceDate(snapshot.taken_on)}? Your current balances and other snapshots stay as they are. This cannot be undone.`)) return;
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

/* ------------------------------------------------------------- manage */

function switchManageTab(tab) {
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
    small.textContent = [a.institution, a.country, a.currency, a.annual_interest_rate != null ? `${Number(a.annual_interest_rate).toFixed(2)}%` : null, lv ? `updated ${lv.recorded_on}` : null].filter(Boolean).join(' · ');
    copy.append(strong, small);
    const bal = document.createElement('span'); bal.className = 'm-balance'; bal.textContent = a.balance == null ? 'No balance yet' : fmt(a.balance, a.currency);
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
      const bal = document.createElement('span'); bal.className = 'm-balance'; bal.innerHTML = i.current_value == null ? 'No balance yet' : `${fmt(i.current_value, i.currency)}${gainHtml(i)}`;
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

const VIEWS = { overview: 'Overview', snapshot: 'Snapshot', manage: 'Accounts' };

function switchView(view) {
  Object.keys(VIEWS).forEach(v => { $('view-' + v).hidden = v !== view; });
  document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.getAttribute('data-view') === view));
  $('viewTitle').textContent = VIEWS[view];
  if (view === 'overview') renderOverview();
}

/* ------------------------------------------------------------- modals */

function openModal(id) { $(id).classList.add('show'); $(id).setAttribute('aria-hidden', 'false'); }
function closeModal(id) { $(id).classList.remove('show'); $(id).setAttribute('aria-hidden', 'true'); }
function closeAllModals() { ['accountModal', 'investmentModal', 'freshModal'].forEach(closeModal); }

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
    rate_type: rate === '' ? null : (editing.row && editing.row.rate_type) || 'variable'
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

async function deleteRow(kind, row) {
  const label = kind === 'account' ? 'account' : 'record';
  if (!confirm(`Delete ${label} "${row.name}" permanently? This cannot be undone.`)) return;
  const table = kind === 'account' ? 'accounts' : 'investments';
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
  renderManage();
  if (!$('view-snapshot').hidden) renderSnapshotForm();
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
$('btnStartFresh').onclick = openFreshModal;
$('freshBackup').onclick = async () => { if (await exportBackup() === true) $('freshGo').disabled = false; };
$('freshGo').onclick = startFresh;
$('btnRestoreBackup').onclick = importBackup;

document.querySelectorAll('.manage-tabs button').forEach(b => b.onclick = () => switchManageTab(b.dataset.tab));
$('btnAddAccount').onclick = () => openAccountModal();
$('btnAddInvestment').onclick = () => { modalAddKind = 'investment'; openInvestmentModal(); };
$('btnAddPension').onclick = () => { modalAddKind = 'pension'; openInvestmentModal(); };
document.querySelectorAll('[data-new-snapshot]').forEach(b => b.onclick = () => openSnapshotForm());
document.querySelectorAll('[data-download-snapshot]').forEach(b => b.onclick = downloadSnapshots);
$('btnCopySnapshot').onclick = copySnapshots;
$('snapFields').addEventListener('input', renderSnapshotFormTotal);
// Balances change only by typing: number fields otherwise step on the arrow keys and the scroll wheel.
$('snapFields').addEventListener('keydown', e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault(); });
$('snapFields').addEventListener('wheel', e => { if (e.target === document.activeElement) e.target.blur(); }, { passive: true });
$('snapForm').onsubmit = saveSnapshot;
$('snapDate').onchange = renderSnapshotForm;
$('snapCancel').onclick = () => switchView('overview');
$('dashLatest').onclick = () => viewSnapshot(null);
['dateStrip', 'dashHistory'].forEach(id => $(id).addEventListener('click', e => { const b = e.target.closest('[data-date]'); if (b) viewSnapshot(b.dataset.date); }));
let chartWidth = 0;
new ResizeObserver(([e]) => { if (e.contentRect.width !== chartWidth) { chartWidth = e.contentRect.width; if (chartWidth && DB.snapshots.length > 1) renderOverview(); } }).observe($('dashChart'));
$('resetPassword').onclick = passwordResetRequestGate;
$('signOut').onclick = async () => { await signOut(auth); window.location.reload(); };

document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => closeModal(b.dataset.close));
document.querySelectorAll('.modal-backdrop').forEach(m => m.onclick = e => { if (e.target === m) closeModal(m.id); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAllModals(); });

$('saveAccount').onclick = saveAccount;
$('saveInvestment').onclick = saveInvestment;

$('aCountry').onchange = e => { const d = { NL: 'EUR', UK: 'GBP', Other: 'EUR' }[e.target.value]; if (d) $('aCurrency').value = d; };

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
init();
