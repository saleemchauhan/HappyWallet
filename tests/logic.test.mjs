import test from 'node:test';
import assert from 'node:assert/strict';
import { remapBackup, snapshotTotal, compareSnapshots, snapshotDocument, hideNumbers } from '../logic.js';

test('restore keeps the links between records', () => {
  let n = 0;
  const dump = {
    accounts: [{ id: 'a1', name: 'Current' }], investments: [{ id: 'i1' }],
    recurring: [{ id: 'r1', account_id: 'a1' }], transactions: [{ id: 't1', account_id: 'a1' }, { id: 't2', account_id: 'gone' }],
    valuations: [{ id: 'v1', entity_type: 'account', entity_id: 'a1' }, { id: 'v2', entity_type: 'investment', entity_id: 'i1' }],
    snapshots: [{ id: 's1', items: [{ entity_id: 'a1', kind: 'account' }, { entity_id: 'i1', kind: 'pension' }] }],
  };
  const out = remapBackup(dump, () => 'new' + (++n));
  const account = out.accounts[0].id;
  assert.notEqual(account, 'a1');
  assert.equal(out.recurring[0].account_id, account);
  assert.deepEqual(out.transactions.map(t => t.account_id), [account, 'gone']);
  assert.deepEqual(out.valuations.map(v => v.entity_id), [account, out.investments[0].id]);
  assert.deepEqual(out.snapshots[0].items.map(i => i.entity_id), [account, out.investments[0].id]);
  assert.equal(dump.snapshots[0].items[0].entity_id, 'a1');
  assert.deepEqual(out.hw_categories, []);
  assert.equal(dump.recurring[0].account_id, 'a1');
});

const rates = { eurPerGbp: 1.25, usdPerGbp: 1.5, date: '2026-12-30' };
const item = (entity_id, value, more = {}) => ({ entity_id, kind: 'account', name: entity_id, provider: null, currency: 'GBP', value, interest_rate: null, ...more });
const older = { taken_on: '2026-11-30', rates: { ...rates, eurPerGbp: 1 }, items: [item('current', 100), item('spaar', 50, { currency: 'EUR' }), item('closed', 5)] };
const newer = { taken_on: '2026-12-31', rates, items: [item('current', 80.5), item('spaar', 125, { currency: 'EUR', interest_rate: 2.1 }), item('pension', 30, { kind: 'pension', currency: 'USD' })] };

test('totals use the rates stored with each snapshot', () => {
  assert.equal(snapshotTotal(older), 155);
  assert.equal(snapshotTotal(newer), 200.5);
  assert.equal(snapshotTotal(newer, 'pension'), 20);
});

test('changes are per account, with new and removed accounts kept apart', () => {
  const { items, removed } = compareSnapshots(newer, older);
  assert.deepEqual(items.map(i => i.change), [-19.5, 75, null]);
  assert.deepEqual(removed.map(i => i.entity_id), ['closed']);
  assert.deepEqual(compareSnapshots(newer, undefined).removed, []);
});

test('the download has every account and the history', () => {
  const live = { accounts: [{ id: 'current', name: 'Current | joint', currency: 'GBP' }], valuations: [
    { entity_id: 'current', value: 70, recorded_on: '2026-10-01' }, { entity_id: 'current', value: 100, recorded_on: '2026-11-30' }, { entity_id: 'gone', value: 1, recorded_on: '2026-10-01' }] };
  const text = snapshotDocument([older, newer], live);
  assert.match(text, /\| Net worth \| £200\.50 \|/);
  assert.match(text, /\| spaar \| - \| Bank account \| 2\.1% \| €125\.00 \| £100\.00 \| \+€75\.00 \|/);
  assert.match(text, /\| 2026-12-31 \| £200\.50 \| \+£45\.50 \|/);
  assert.match(text, /\| 2026-11-30 \| £100\.00 \| €50\.00 \| £5\.00 \| - \|/);
  assert.match(text, /not in this one: closed \(£5\.00\)/);
  assert.equal(text.split('before my first snapshot')[1].trim().split('\n').at(-1), '| 2026-10-01 | Current / joint | £70.00 |');
  assert.doesNotMatch(snapshotDocument([newer]), /over time|Change since|undefined|NaN/);
});

test('account numbers in names are taken out, ordinary numbers are not', () => {
  for (const s of ['ING NL91ABNA0417164300', 'ING NL91 ABNA 0417 1643 00', 'Joint 12345678', 'Joint 12-34-56']) assert.match(hideNumbers(s), /^\w+ \[number removed\]$/, s);
  for (const s of ['ISA 2024 2025', 'ISA 2024-2025', 'Target 2045 fund', 'S&P 500', 'Opened 2026-12-31']) assert.equal(hideNumbers(s), s);
});
