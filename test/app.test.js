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
  left: 0n,
  calledOff: false,
  doing: null,
  ...more,
});

test('amounts read like money', () => {
  assert.equal(amount(20n * XLM), '20');
  assert.equal(amount(125_000_000n), '12.5');
  assert.equal(amount(0n), '0');
  assert.equal(amount(1n), '0.0000001', 'the smallest coin is not nothing');
  assert.equal(amount(20n * XLM + 1n), '20');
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
  assert.equal(left.line, 'Ben never paid in full.');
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
  const late = trip([family(20), family(20)], { spent: 20n * XLM, left: 20n * XLM, payout: { done: true, approvedBy: [] } });
  assert.equal(headline(late).line, '20 XLM came in later. It is still in the pot.');
});

/** A book whose trip and payout come from here instead of the network. */
function bookWith({ teacher, parent, organiser }) {
  const book = testnet();
  const chain = { approved: [], done: false, refunded: 0n };
  book.keys = organiser ? { teacher, parent } : {};
  book.headcount.trip = async () => ({
    plan: { ...trip([]).plan, families: 1, approvers: [teacher.publicKey(), parent.publicKey()] },
    collected: 20n * XLM - chain.refunded,
    spent: chain.done ? 20n * XLM : 0n,
    payouts: 1,
    called_off: false,
  });
  book.headcount.family = async () => family(20);
  book.headcount.payout = async () => ({ amount: 20n * XLM, approved_by: [...chain.approved], done: chain.done });
  book.inbox = { since: async () => ({ payments: [], handled: [], next: 30 }) };
  book.watch = () => {};
  return { book, chain };
}

test('an approver signs from a link, and the organiser’s page notices', async () => {
  const people = { teacher: Keypair.random(), parent: Keypair.random() };
  const { book, chain } = bookWith({ ...people, organiser: true });
  book.set({ stage: 'open', ours: true, trip: 3 });
  await book.refresh();
  const link = new URL(book.signLink('teacher', 'https://example.org/'));
  assert.equal(link.search, '?trip=3', 'the key is only in the part that is never sent');

  const { book: phone } = bookWith(people);
  await phone.visitToSign(3, link.hash.slice('#sign='.length));
  assert.equal(phone.state.signer, 'teacher');

  chain.approved.push(people.teacher.publicKey());
  await book.look();
  assert.deepEqual(book.state.payout.approvedBy, ['teacher']);
  assert.deepEqual(book.state.records, [{ text: 'Ms Okafor said yes to the coach money', hash: null }]);
});

test('a link with the wrong key opens nothing to sign', async () => {
  const people = { teacher: Keypair.random(), parent: Keypair.random() };
  const { book } = bookWith(people);
  await book.visitToSign(3, Keypair.random().secret());
  assert.equal(book.state.signer, null);
  assert.match(book.state.trouble, /another trip/);
  const { book: other } = bookWith(people);
  await other.visitToSign(3, 'SNOTAKEY');
  assert.match(other.state.trouble, /not complete/);
});

test('what is left in the pot comes from the contract, so refunds count', async () => {
  const { book, chain } = bookWith({ teacher: Keypair.random(), parent: Keypair.random() });
  chain.refunded = 5n * XLM;
  book.set({ trip: 3 });
  await book.refresh();
  assert.equal(book.state.left, 15n * XLM);
});

test('a payment to a place that does not exist goes back to a stranger', () => {
  const book = testnet();
  const stray = { id: 'a', hash: 'x', by: 99, place: 99, amount: XLM, token: book.xlm, step: 'checking', outside: true };
  book.set({ ours: true, plan: { token: book.xlm }, payments: [stray] });
  book.settle({ hash: 'x', place: 99, verdict: 'unknown place', counted: 0n, returned: XLM, checkHash: '1' });
  assert.equal(book.state.records[0].text, 'The pot sent 1 XLM back to whoever sent it');
});
