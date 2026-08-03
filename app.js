import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const modal = document.getElementById('modal');
const formArea = document.getElementById('formArea');
let selected = '';
let supabase;
const money = value => new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 0 }).format(value || 0);
const setText = (id, value) => { document.getElementById(id).textContent = money(value); };
function toast(message) { const el = Object.assign(document.createElement('div'), { className: 'toast', textContent: message }); document.body.append(el); setTimeout(() => el.remove(), 3500); }

function authGate(setup = false) {
  document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card"><a class="brand" href="#"><span class="brand-mark">N</span><span>northstar</span></a>${setup ? '<div class="setup-warning">Set your Supabase URL and publishable key in <code>config.js</code> to enable private, cross-device storage.</div>' : ''}<p class="eyebrow">PRIVATE PERSONAL FINANCE</p><h1>Your money. Your private space.</h1><p>Sign in to securely save your data and access it from your phone or computer.</p><form id="authForm"><label>Email address<input type="email" id="authEmail" autocomplete="email" required placeholder="you@example.com"></label><label>Password<input type="password" id="authPassword" autocomplete="current-password" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Sign in</button></form><button class="auth-switch" id="authSwitch">New here? Create a private account</button><button class="auth-switch" id="authForgot" type="button">Forgot your password?</button><small>Northstar never shares or sells your financial data.</small></section></div>`);
  if (setup) return;
  let signUp = false;
  document.getElementById('authSwitch').onclick = () => { signUp = !signUp; document.querySelector('#authForm button').textContent = signUp ? 'Create account' : 'Sign in'; document.getElementById('authSwitch').textContent = signUp ? 'Already have an account? Sign in' : 'New here? Create a private account'; };
  document.getElementById('authForgot').onclick = passwordResetRequestGate;
  document.getElementById('authForm').onsubmit = async event => { event.preventDefault(); const email = document.getElementById('authEmail').value; const password = document.getElementById('authPassword').value; const { error } = signUp ? await supabase.auth.signUp({ email, password }) : await supabase.auth.signInWithPassword({ email, password }); if (error) return toast(error.message); if (signUp) toast('Check your email to verify your account, then sign in.'); };
}
function replaceAuthScreen(content) { document.querySelector('.auth-screen')?.remove(); document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card">${content}</section></div>`); }
function passwordResetRequestGate() {
  replaceAuthScreen(`<a class="brand" href="#"><span class="brand-mark">N</span><span>northstar</span></a><p class="eyebrow">PASSWORD RECOVERY</p><h1>Reset your password</h1><p>Enter the email address for your account and we’ll send a secure reset link.</p><form id="resetRequestForm"><label>Email address<input type="email" id="resetEmail" autocomplete="email" required placeholder="you@example.com"></label><button class="save-button" type="submit">Send reset link</button></form><button class="auth-switch" id="backToSignIn" type="button">Back to sign in</button></section></div>`);
  document.getElementById('backToSignIn').onclick = authGate;
  document.getElementById('resetRequestForm').onsubmit = async event => { event.preventDefault(); const email = document.getElementById('resetEmail').value; const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin }); if (error) return toast(error.message); toast('If an account exists for that email, a reset link is on its way.'); };
}
function passwordUpdateGate() {
  replaceAuthScreen(`<a class="brand" href="#"><span class="brand-mark">N</span><span>northstar</span></a><p class="eyebrow">PASSWORD RECOVERY</p><h1>Choose a new password</h1><p>Use a strong password you have not used elsewhere.</p><form id="passwordUpdateForm"><label>New password<input type="password" id="newPassword" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Save new password</button></form></section></div>`);
  document.getElementById('passwordUpdateForm').onsubmit = async event => { event.preventDefault(); const { error } = await supabase.auth.updateUser({ password: document.getElementById('newPassword').value }); if (error) return toast(error.message); window.history.replaceState(null, '', window.location.pathname); document.querySelector('.auth-screen')?.remove(); toast('Your password has been updated.'); await refresh(); };
}
function openModal(choice) { modal.classList.add('show'); modal.setAttribute('aria-hidden', 'false'); formArea.classList.remove('show'); if (choice) selectChoice(choice); }
function closeModal() { modal.classList.remove('show'); modal.setAttribute('aria-hidden', 'true'); }
function selectChoice(choice) {
  selected = choice;
  const isAccount = choice === 'Bank account';
  document.getElementById('accountFields').hidden = !isAccount;
  document.getElementById('formLabel').firstChild.textContent = isAccount ? 'Current balance ' : `${choice} amount `;
  formArea.classList.add('show');
  document.getElementById(isAccount ? 'accountName' : 'formInput').focus();
}
function tableFor(choice) { return choice === 'Bank account' ? 'accounts' : choice === 'Investment' ? 'investments' : 'transactions'; }

async function saveDraft() {
  const input = document.getElementById('formInput'); const amount = Number(input.value); if (!selected || input.value === '' || Number.isNaN(amount)) return input.focus();
  const { data: { user } } = await supabase.auth.getUser(); const table = tableFor(selected);
  if (table === 'accounts') {
    const name = document.getElementById('accountName').value.trim();
    if (!name) return document.getElementById('accountName').focus();
    const rate = document.getElementById('accountRate').value;
    const account = { user_id: user.id, name, institution: document.getElementById('accountInstitution').value.trim() || null, balance: amount, currency: 'EUR', annual_interest_rate: rate === '' ? null : Number(rate), rate_type: rate === '' ? null : 'variable', verification_status: 'draft' };
    const { error } = await supabase.from('accounts').insert(account); if (error) return toast(`Could not save: ${error.message}`);
    document.getElementById('modalTitle').textContent = 'Account saved as a draft'; document.querySelector('.modal-intro').textContent = 'Add another account whenever you need. Draft accounts are excluded from calculations until verified.'; formArea.classList.remove('show'); input.value = ''; document.getElementById('accountName').value = ''; document.getElementById('accountInstitution').value = ''; document.getElementById('accountRate').value = ''; return refresh();
  }
  const row = table === 'accounts' ? { user_id: user.id, name: 'New account — needs details', balance: amount, currency: 'EUR', verification_status: 'draft' } : table === 'investments' ? { user_id: user.id, name: 'New investment — needs details', current_value: amount, currency: 'EUR', verification_status: 'draft' } : { user_id: user.id, name: selected, amount, currency: 'EUR', occurred_on: new Date().toISOString().slice(0, 10), transaction_type: selected === 'One-off transaction' ? 'expense' : 'bill', category: 'Uncategorised', verification_status: 'draft' };
  const { error } = await supabase.from(table).insert(row); if (error) return toast(`Could not save: ${error.message}`);
  document.getElementById('modalTitle').textContent = 'Saved as a draft'; document.querySelector('.modal-intro').textContent = 'Saved privately, but excluded from calculations and recommendations until its details are verified.'; formArea.classList.remove('show'); input.value = ''; await refresh();
}
function renderAccounts(accounts) {
  const list = document.getElementById('accountsList'); list.replaceChildren();
  const visible = accounts.filter(account => account.verification_status !== 'archived');
  if (!visible.length) { const empty = document.createElement('p'); empty.className = 'empty-accounts'; empty.textContent = 'No accounts added yet. Add each bank account separately.'; list.append(empty); return; }
  visible.forEach(account => {
    const row = document.createElement('div'); row.className = 'account-row';
    const logo = document.createElement('div'); logo.className = 'bank-logo'; logo.textContent = (account.institution || account.name).slice(0, 1).toUpperCase();
    const copy = document.createElement('div'); const name = document.createElement('strong'); name.textContent = account.name; const details = document.createElement('small'); details.textContent = `${account.institution ? `${account.institution} · ` : ''}€${money(account.balance)}${account.annual_interest_rate != null ? ` · ${Number(account.annual_interest_rate).toFixed(2)}% ${account.rate_type || ''}` : ''}${account.verification_status === 'draft' ? ' · Needs review' : ''}`; copy.append(name, details);
    const balance = document.createElement('span'); balance.textContent = `€${money(account.balance)}`; row.append(logo, copy, balance); list.append(row);
  });
}
async function refresh() {
  const [a, i, t] = await Promise.all([supabase.from('accounts').select('name,institution,balance,currency,annual_interest_rate,rate_type,verification_status'), supabase.from('investments').select('current_value,verification_status'), supabase.from('transactions').select('amount,transaction_type,occurred_on,verification_status')]);
  if (a.error || i.error || t.error) return toast('Saved data could not be refreshed.');
  const verified = rows => rows.filter(x => x.verification_status === 'verified');
  const cash = verified(a.data).reduce((sum, x) => sum + Number(x.balance), 0); const invested = verified(i.data).reduce((sum, x) => sum + Number(x.current_value), 0);
  const month = new Date(); month.setDate(1); month.setHours(0,0,0,0);
  const spent = verified(t.data).filter(x => x.transaction_type !== 'income' && new Date(x.occurred_on) >= month).reduce((sum, x) => sum + Number(x.amount), 0);
  setText('cashTotal', cash); setText('investedTotal', invested); setText('netWorth', cash + invested); setText('monthlySpend', spent);
  const accountCount = a.data.filter(account => account.verification_status !== 'archived').length;
  document.getElementById('cashAccountSummary').textContent = `Across ${accountCount} account${accountCount === 1 ? '' : 's'}`;
  renderAccounts(a.data);
  const drafts = a.data.length + i.data.length + t.data.length - verified(a.data).length - verified(i.data).length - verified(t.data).length;
  if (drafts) document.querySelector('.attention-card p').textContent = `${drafts} saved item${drafts === 1 ? '' : 's'} needs review before inclusion in calculations or recommendations.`;
}
async function init() {
  if (SUPABASE_URL.includes('YOUR_') || SUPABASE_ANON_KEY.includes('YOUR_')) return authGate(true);
  const isRecoveryLink = window.location.hash.includes('type=recovery') || new URLSearchParams(window.location.search).get('type') === 'recovery';
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const { data: { session } } = await supabase.auth.getSession(); if (session && isRecoveryLink) passwordUpdateGate(); else if (session) await refresh(); else authGate();
  supabase.auth.onAuthStateChange(async (event, session) => { if (event === 'PASSWORD_RECOVERY') return passwordUpdateGate(); if (session && document.querySelector('.auth-screen')) { document.querySelector('.auth-screen').remove(); await refresh(); } });
}
openModal.bind(null); document.getElementById('openModal').onclick = () => openModal(); document.getElementById('closeModal').onclick = closeModal; document.getElementById('reviewDetails').onclick = () => openModal('Missing detail'); document.querySelectorAll('[data-choice]').forEach(x => x.onclick = () => selectChoice(x.dataset.choice)); document.querySelectorAll('.ask-button,.fix-button').forEach(x => x.onclick = () => openModal(x.dataset.modal === 'phone' ? 'Phone plan' : 'ISA contribution')); modal.onclick = e => { if(e.target === modal) closeModal(); }; document.getElementById('saveItem').onclick = saveDraft; document.getElementById('resetPassword').onclick = passwordResetRequestGate; document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
document.getElementById('manageAccounts').onclick = () => openModal('Bank account');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
init();
