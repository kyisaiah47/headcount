import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { ContractError } from '../lib/chain.js';
import { XLM, amount } from '../app/src/money.js';
import { headline, sceneState, tagNote, verdictLine } from '../app/src/story.js';
import { TripBook, plain } from '../app/src/trip-book.js';

const family = (paid, refunded = 0) => ({ paid: BigInt(paid) * XLM, refunded: BigInt(refunded) * XLM });
const trip = (families, more) => ({
  stage: 'open',
  ours: true,
  plan: { price: 20n * XLM, goal: 40n * XLM },
  families,
  payments: [],
  payout: null,
  spent: 0n,
  calledOff: false,
  doing: null,
  ...more,
});

test('amounts read like money', () => {
  assert.equal(amount(20n * XLM), '20');
  assert.equal(amount(125_000_000n), '12.5');
  assert.equal(amount(0n), '0');
});

test('the headline counts who is on board', () => {
  assert.equal(headline(trip([family(0), family(0)])).title, 'Nobody has paid yet');
  assert.equal(headline(trip([family(20), family(10)])).title, 'One on board, one still to pay');
  assert.equal(headline(trip([family(20), family(20), family(0)])).title, 'Two on board. The trip is on.');
  assert.equal(headline(trip([family(20), family(20)])).title, 'Everyone is on board');
});

test('the headline follows a payment, a payout, a refund', () => {
  const moving = trip([family(0)], { payments: [{ by: 1, step: 'signing' }] });
  assert.equal(headline(moving).title, 'One payment at the door');
  assert.equal(headline(trip([family(20)], { payout: { approvedBy: ['teacher'] } })).title, 'One more yes');
  assert.equal(headline(trip([family(20, 20)], { calledOff: true })).title, 'The trip is off');
  const left = headline(trip([family(20), family(0)], { spent: 20n * XLM }));
  assert.equal(left.line, 'Ben’s place was never paid.');
});

test('the picture seats only children who paid in full', () => {
  const { phase, families } = sceneState(trip([family(20), family(10), family(0)]));
  assert.equal(phase, 'open');
  assert.deepEqual(families.map((f) => f.stage), ['seated', 'part', 'waiting']);
  assert.equal(families[1].paid, 0.5);
});

test('a tag says what is owed, or what went wrong', () => {
  assert.equal(tagNote(trip([family(5)]), 1), 'Owes 15');
  const wrong = trip([family(0)], { payments: [{ by: 1, step: 'done', verdict: 'wrong token' }] });
  assert.equal(tagNote(wrong, 1), 'Wrong token');
  assert.equal(tagNote(trip([family(20)]), 1), null);
  assert.equal(tagNote({ ...wrong, families: [family(20)] }, 1), null);
});

test('each verdict has its own words', () => {
  const line = verdictLine({ verdict: 'counted in part', counted: 20n * XLM, returned: 15n * XLM });
  assert.equal(line, '20 XLM counted, 15 XLM sent back');
});

test('errors are said plainly', () => {
  assert.match(plain(new ContractError(8, '')), /not agreed at the start/);
  assert.match(plain(new Error('Failed to fetch')), /did not answer/);
});

test('each line of the record says how much and for whom', () => {
  const book = new TripBook(JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url))));
  book.set({ ours: true, payments: [{ id: 'a', by: 4, place: 4, token: book.xlm }, { id: 'b', by: 6, place: 6, token: 'other' }] });
  book.settle('a', { verdict: 'counted in part', counted: 20n * XLM, returned: 15n * XLM, checkHash: '1' });
  book.settle('b', { verdict: 'wrong token', counted: 0n, returned: 20n * XLM, checkHash: '2' });
  assert.deepEqual(book.state.records.map((r) => r.text), [
    'The pot counted 20 XLM for Dev and sent 15 XLM back',
    'The pot sent 20 of another token back to Femi',
  ]);
});

test('a payment sent just before a reload is still found', async () => {
  const book = new TripBook(JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url))));
  book.keys = { family2: Keypair.random() };
  const from = book.keys.family2.publicKey();
  book.inbox = { since: async () => ({ payments: [{ hash: 'h', from, place: 2 }], handled: [], next: 30 }) };
  const taken = [];
  book.collect = (p) => taken.push(p);

  book.set({ trip: 1, payments: [{ id: 'x', by: 2, step: 'sending' }] });
  await book.look();
  assert.equal(taken.length, 0, 'this page is still sending it');

  book.set({ payments: [] });
  await book.look();
  assert.deepEqual([taken[0].hash, taken[0].by, taken[0].outside], ['h', 2, false]);
});
