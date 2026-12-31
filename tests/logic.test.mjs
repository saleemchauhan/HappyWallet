import test from 'node:test';
import assert from 'node:assert/strict';
import { toNumber, detectDecimal, buildRules, matchCategory, remapBackup } from '../logic.js';

test('amounts with one, two or no decimals', () => {
  const cases = { '12.50': 12.5, '12.5': 12.5, '-4.5': -4.5, '100.0': 100, '12,5': 12.5, '1.234,56': 1234.56, '1,234.56': 1234.56, '1.234.567,8': 1234567.8, '€ -1.234,50': -1234.5, '(12.50)': -12.5, '1234': 1234, '0.125': 0.125, '+7': 7 };
  for (const [text, n] of Object.entries(cases)) assert.equal(toNumber(text), n, text);
  for (const bad of ['', 'abc', null, '1,234,56', '-']) assert.ok(Number.isNaN(toNumber(bad)), String(bad));
});

test('the rest of the column settles ambiguous amounts', () => {
  assert.equal(toNumber('1.234'), 1234);
  assert.equal(detectDecimal(['1.234', '12,5']), ',');
  assert.equal(toNumber('1.234', ','), 1234);
  assert.equal(detectDecimal(['1.234', '12.5']), '.');
  assert.equal(toNumber('1.234', '.'), 1.234);
  assert.equal(toNumber('1,234', '.'), 1234);
  assert.equal(detectDecimal(['1.234', '50', undefined]), null);
});

test('keywords match from the start of a word', () => {
  const rules = buildRules([
    { name: 'Groceries', keywords: 'tesco, sainsbury, aldi' },
    { name: 'Dining', keywords: 'costa, cafe' },
    { name: 'Shopping', keywords: 'amazon, h&m' },
    { name: 'Fees', keywords: 'fee, interest' },
    { name: 'Transport', keywords: 'klm' },
  ]);
  const cases = { 'TESCO STORES': 'Groceries', 'SAINSBURYS LONDON': 'Groceries', 'CARD ALDI': 'Groceries', 'Costa Coffee': 'Dining', 'Blue Bottle Coffee': 'uncategorised', 'Pinterest': 'uncategorised', 'Monthly fees': 'Fees', 'Feed the cat': 'uncategorised', 'H&M Leeds': 'Shopping', 'KLM074123': 'Transport' };
  for (const [desc, cat] of Object.entries(cases)) assert.equal(matchCategory(rules, desc), cat, desc);
});

test('restore keeps the links between records', () => {
  let n = 0;
  const dump = {
    accounts: [{ id: 'a1', name: 'Current' }], investments: [{ id: 'i1' }],
    recurring: [{ id: 'r1', account_id: 'a1' }], transactions: [{ id: 't1', account_id: 'a1' }, { id: 't2', account_id: 'gone' }],
    valuations: [{ id: 'v1', entity_type: 'account', entity_id: 'a1' }, { id: 'v2', entity_type: 'investment', entity_id: 'i1' }],
  };
  const out = remapBackup(dump, () => 'new' + (++n));
  const account = out.accounts[0].id;
  assert.notEqual(account, 'a1');
  assert.equal(out.recurring[0].account_id, account);
  assert.deepEqual(out.transactions.map(t => t.account_id), [account, 'gone']);
  assert.deepEqual(out.valuations.map(v => v.entity_id), [account, out.investments[0].id]);
  assert.deepEqual(out.hw_categories, []);
  assert.equal(dump.recurring[0].account_id, 'a1');
});
