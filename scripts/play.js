// Plays the whole app flow without a browser, on testnet, and checks each
// result: everyone pays, some get it wrong, the page is reloaded, the coach firm
// is paid, a stranger pays late from outside, and a second trip is called off.
// Usage: npm run test:app
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TripBook } from '../app/src/trip-book.js';
import { XLM } from '../app/src/money.js';
import { headline } from '../app/src/story.js';

const network = JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url)));
const memory = () => {
  const kept = new Map();
  return {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, v),
    removeItem: (k) => kept.delete(k),
  };
};
const paid = (book) => book.state.families.map((f) => Number(f.paid / XLM));
const ok = (what) => console.log(`ok  ${what}`);
const until = async (test) => {
  for (let i = 0; i < 90 && !test(); i += 1) await new Promise((done) => setTimeout(done, 1000));
  assert.ok(test());
};

async function payTheCoach(book) {
  await book.askPayout();
  await book.approve('teacher');
  assert.equal(book.state.payout.done, false);
  await book.approve('parent');
  assert.equal(book.state.payout.done, true);
  assert.equal(book.state.left, 0n);
}

async function goes() {
  const storage = memory();
  const book = new TripBook(network, { storage });
  await book.start({ price: 20, goal: 6 });
  assert.equal(book.state.trouble, null);
  await book.everyonePays();
  assert.deepEqual(paid(book), [20, 10, 20, 20, 20, 0, 0, 0]);
  const verdicts = book.state.payments.map((p) => p.verdict);
  assert.deepEqual(verdicts, [
    'counted', 'counted', 'counted', 'counted in part', 'counted', 'wrong token', 'unknown place',
  ]);
  ok('first round: full, half, too much, wrong token, wrong place');

  await book.cheat(book.state.payments[0].id);
  assert.equal(book.state.payments[0].cheat.step, 'refused');
  ok(`changed receipt refused: ${book.state.payments[0].cheat.why}`);
  await book.askPayout();
  assert.equal(book.state.payout, null);
  ok(`too early to pay the coach: ${book.state.trouble}`);
  book.stop();

  const again = new TripBook(network, { storage });
  assert.equal(await again.resume(), true);
  assert.deepEqual(paid(again), [20, 10, 20, 20, 20, 0, 0, 0]);
  ok('a reload keeps the trip');

  await again.everyonePays();
  assert.deepEqual(paid(again), [20, 20, 20, 20, 20, 20, 20, 0]);
  ok('second round: the rest pay, Hugo does not');

  await again.payTheOrganiser();
  assert.match(again.state.selfPay, /not agreed/);
  await payTheCoach(again);
  ok('the organiser cannot pay themselves; two approvals pay the coach firm');

  const stranger = await again.chain.newFundedAccount();
  await again.chain.pay(stranger, again.xlm, again.headcount.address(again.state.trip, 8), 20n * XLM);
  await until(() => paid(again)[7] === 20);
  assert.match(headline(again.state).line, /^20 XLM came in later/);
  ok('a late payment from an outside account is noticed and counted');
  await again.askPayout();
  const link = new URL(again.signLink('teacher', 'https://example.org/'));
  const phone = new TripBook(network);
  await phone.visitToSign(Number(link.searchParams.get('trip')), link.hash.slice('#sign='.length));
  assert.equal(phone.state.signer, 'teacher');
  await phone.approve('teacher');
  await until(() => again.state.payout.approvedBy.includes('teacher'));
  assert.equal(again.state.records.at(-1).text, 'Ms Okafor said yes to the coach money');
  await again.approve('parent');
  await until(() => phone.state.payout.done);
  assert.equal(again.state.left, 0n);
  phone.stop();
  again.stop();
  ok('the late money goes to the coach firm too; the teacher signs from another page');

  const visitor = new TripBook(network);
  await visitor.visit(again.state.trip);
  visitor.stop();
  assert.deepEqual(paid(visitor), Array(8).fill(20));
  assert.ok(visitor.state.payments.every((p) => p.step === 'done'));
  ok(`anyone can open the trip: ${visitor.state.payments.length} payments read back`);
}

async function calledOff() {
  const book = new TripBook(network);
  await book.start({ price: 30, goal: 4 });
  await Promise.all([book.pay({ place: 1, amount: 30n * XLM }), book.pay({ place: 8, amount: 15n * XLM })]);
  assert.deepEqual(paid(book), [30, 0, 0, 0, 0, 0, 0, 15]);
  await book.callOff();
  book.stop();
  assert.equal(book.state.trouble, null);
  assert.equal(book.state.calledOff, true);
  assert.deepEqual([book.state.families[0].refunded, book.state.families[7].refunded], [30n * XLM, 15n * XLM]);
  ok('called off: both families got everything back');
}

await Promise.all([goes(), calledOff()]);
console.log('\nThe whole flow works.');
process.exit(0);
