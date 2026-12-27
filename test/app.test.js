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
  const sent = { step: 'checking', token: book.xlm };
  book.set({
    ours: true,
    plan: { token: book.xlm },
    payments: [
      { ...sent, id: 'a', hash: 'x', by: 4, place: 4, amount: 35n * XLM },
      { ...sent, id: 'b', hash: 'y', by: 6, place: 6, amount: 20n * XLM, token: 'other' },
    ],
  });
  book.settle({ hash: 'x', place: 4, verdict: 'counted in part', counted: 20n * XLM, returned: 15n * XLM, checkHash: '1' });
  book.settle({ hash: 'y', place: 6, verdict: 'wrong token', counted: 0n, returned: 20n * XLM, checkHash: '2' });
  assert.deepEqual(book.state.records.map((r) => r.text), [
    'The pot counted 20 XLM for Dev and sent 15 XLM back',
    'The pot sent 20 of another token back to Femi',
  ]);
});

test('a payment sent just before a reload is still found', async () => {
  const book = new TripBook(JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url))));
  book.keys = { family2: Keypair.random() };
  const from = book.keys.family2.publicKey();
  book.inbox = { since: async () => ({ payments: [{ event: 'e1', hash: 'h', from, place: 2 }], handled: [], next: 30 }) };
  const taken = [];
  book.collect = (p) => taken.push(p);

  book.set({ trip: 1, payments: [{ id: 'x', by: 2, step: 'sending' }] });
  await book.look();
  assert.equal(taken.length, 0, 'this page is still sending it');

  book.set({ payments: [] });
  await book.look();
  assert.deepEqual([taken[0].hash, taken[0].by, taken[0].outside], ['h', 2, false]);
});

const testnet = () => new TripBook(JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url))));

test('two payments in one transaction are told apart, with one receipt for both', async () => {
  const book = testnet();
  const both = { hash: 'h', ledger: 5, from: 'G', token: book.xlm, trip: 1, place: 1 };
  const payments = [
    { ...both, event: 'e1', amount: 20n * XLM },
    { ...both, event: 'e2', amount: 10n * XLM },
  ];
  book.set({ trip: 1, plan: { token: book.xlm } });
  book.inbox = { since: async () => ({ payments, handled: [], next: 30 }) };
  book.refresh = async () => {};
  book.helper = async () => Keypair.random();
  book.chain.receipt = async () => ({ headers: [1] });
  let handedIn = 0;
  let finish;
  const finished = new Promise((done) => (finish = done));
  book.headcount.handIn = async () => {
    handedIn += 1;
    setTimeout(finish, 20);
    return {
      hash: 'check',
      outcomes: [
        { trip: 1, family: 1, verdict: 'counted', counted: 20n * XLM, returned: 0n },
        { trip: 1, family: 1, verdict: 'already paid', counted: 0n, returned: 10n * XLM },
      ],
    };
  };
  await book.look();
  await finished;
  assert.equal(handedIn, 1);
  assert.deepEqual(book.state.payments.map((p) => [p.step, p.verdict]), [['done', 'counted'], ['done', 'already paid']]);
  await book.look();
  assert.equal(book.state.payments.length, 2, 'seen again, not added again');
});

test('a refund that did not go through is never called a refund', async () => {
  const book = testnet();
  const share = { from: 'G', amount: 20n * XLM };
  book.keys = { family1: Keypair.random(), family2: Keypair.random() };
  let families = [{ ...family(20), shares: [share] }, { ...family(20), shares: [share] }];
  book.set(trip(families, { trip: 1, calledOff: true, records: [] }));
  book.refresh = async () => book.set({ families });
  book.headcount.refund = async (_, __, place) => {
    if (place === 1) return { value: 0n, hash: '1' };
    families = [families[0], { ...family(20, 20), shares: [] }];
    return { value: 20n * XLM, hash: '2' };
  };
  await book.sendHome();
  assert.deepEqual(book.state.records.map((r) => r.text), [
    'Amara’s family could not be paid back yet',
    'Ben’s family got 20 XLM back',
  ]);
  assert.equal(headline(book.state).line, 'Still to be paid back: Amara.');
});

test('money that comes in after the coach has gone is not forgotten', () => {
  const late = trip([family(20), family(20)], { spent: 20n * XLM, payout: { done: true, approvedBy: [] } });
  assert.equal(headline(late).line, '20 XLM came in later. It is still in the pot.');
});
