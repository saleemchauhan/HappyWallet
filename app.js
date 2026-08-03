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
  document.body.insertAdjacentHTML('beforeend', `<div class="auth-screen"><section class="auth-card"><a class="brand" href="#"><span class="brand-mark">N</span><span>northstar</span></a>${setup ? '<div class="setup-warning">Set your Supabase URL and publishable key in <code>config.js</code> to enable private, cross-device storage.</div>' : ''}<p class="eyebrow">PRIVATE PERSONAL FINANCE</p><h1>Your money. Your private space.</h1><p>Sign in to securely save your data and access it from your phone or computer.</p><form id="authForm"><label>Email address<input type="email" id="authEmail" autocomplete="email" required placeholder="you@example.com"></label><label>Password<input type="password" id="authPassword" autocomplete="current-password" required placeholder="At least 8 characters"></label><button class="save-button" type="submit">Sign in</button></form><button class="auth-switch" id="authSwitch">New here? Create a private account</button><small>Northstar never shares or sells your financial data.</small></section></div>`);
  if (setup) return;
  let signUp = false;
  document.getElementById('authSwitch').onclick = () => { signUp = !signUp; document.querySelector('#authForm button').textContent = signUp ? 'Create account' : 'Sign in'; document.getElementById('authSwitch').textContent = signUp ? 'Already have an account? Sign in' : 'New here? Create a private account'; };
  document.getElementById('authForm').onsubmit = async event => { event.preventDefault(); const email = document.getElementById('authEmail').value; const password = document.getElementById('authPassword').value; const { error } = signUp ? await supabase.auth.signUp({ email, password }) : await supabase.auth.signInWithPassword({ email, password }); if (error) return toast(error.message); if (signUp) toast('Check your email to verify your account, then sign in.'); };
}
function openModal(choice) { modal.classList.add('show'); modal.setAttribute('aria-hidden', 'false'); formArea.classList.remove('show'); if (choice) selectChoice(choice); }
function closeModal() { modal.classList.remove('show'); modal.setAttribute('aria-hidden', 'true'); }
function selectChoice(choice) { selected = choice; document.getElementById('formLabel').firstChild.textContent = `${choice} amount `; formArea.classList.add('show'); document.getElementById('formInput').focus(); }
function tableFor(choice) { return choice === 'Bank account' ? 'accounts' : choice === 'Investment' ? 'investments' : 'transactions'; }

async function saveDraft() {
  const input = document.getElementById('formInput'); const amount = Number(input.value); if (!amount || !selected) return input.focus();
  const { data: { user } } = await supabase.auth.getUser(); const table = tableFor(selected);
  const row = table === 'accounts' ? { user_id: user.id, name: 'New account — needs details', balance: amount, currency: 'EUR', verification_status: 'draft' } : table === 'investments' ? { user_id: user.id, name: 'New investment — needs details', current_value: amount, currency: 'EUR', verification_status: 'draft' } : { user_id: user.id, name: selected, amount, currency: 'EUR', occurred_on: new Date().toISOString().slice(0, 10), transaction_type: selected === 'One-off transaction' ? 'expense' : 'bill', category: 'Uncategorised', verification_status: 'draft' };
  const { error } = await supabase.from(table).insert(row); if (error) return toast(`Could not save: ${error.message}`);
  document.getElementById('modalTitle').textContent = 'Saved as a draft'; document.querySelector('.modal-intro').textContent = 'Saved privately, but excluded from calculations and recommendations until its details are verified.'; formArea.classList.remove('show'); input.value = ''; await refresh();
}
async function refresh() {
  const [a, i, t] = await Promise.all([supabase.from('accounts').select('balance,verification_status'), supabase.from('investments').select('current_value,verification_status'), supabase.from('transactions').select('amount,transaction_type,occurred_on,verification_status')]);
  if (a.error || i.error || t.error) return toast('Saved data could not be refreshed.');
  const verified = rows => rows.filter(x => x.verification_status === 'verified');
  const cash = verified(a.data).reduce((sum, x) => sum + Number(x.balance), 0); const invested = verified(i.data).reduce((sum, x) => sum + Number(x.current_value), 0);
  const month = new Date(); month.setDate(1); month.setHours(0,0,0,0);
  const spent = verified(t.data).filter(x => x.transaction_type !== 'income' && new Date(x.occurred_on) >= month).reduce((sum, x) => sum + Number(x.amount), 0);
  setText('cashTotal', cash); setText('investedTotal', invested); setText('netWorth', cash + invested); setText('monthlySpend', spent);
  const drafts = a.data.length + i.data.length + t.data.length - verified(a.data).length - verified(i.data).length - verified(t.data).length;
  if (drafts) document.querySelector('.attention-card p').textContent = `${drafts} saved item${drafts === 1 ? '' : 's'} needs review before inclusion in calculations or recommendations.`;
}
async function init() {
  if (SUPABASE_URL.includes('YOUR_') || SUPABASE_ANON_KEY.includes('YOUR_')) return authGate(true);
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const { data: { session } } = await supabase.auth.getSession(); if (session) await refresh(); else authGate();
  supabase.auth.onAuthStateChange(async (_event, session) => { if (session && document.querySelector('.auth-screen')) { document.querySelector('.auth-screen').remove(); await refresh(); } });
}
openModal.bind(null); document.getElementById('openModal').onclick = () => openModal(); document.getElementById('closeModal').onclick = closeModal; document.getElementById('reviewDetails').onclick = () => openModal('Missing detail'); document.querySelectorAll('[data-choice]').forEach(x => x.onclick = () => selectChoice(x.dataset.choice)); document.querySelectorAll('.ask-button,.fix-button').forEach(x => x.onclick = () => openModal(x.dataset.modal === 'phone' ? 'Phone plan' : 'ISA contribution')); modal.onclick = e => { if(e.target === modal) closeModal(); }; document.getElementById('saveItem').onclick = saveDraft; document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
init();
