// A whole trip on testnet, with real transactions: nine ways to pay, a
// payout, calling it off, refunds, and forged receipts. Takes under two minutes.
// Every step is checked, and the hashes go to networks/rehearsal.json and
// docs/testnet-run.md.
// Usage: npm run rehearse
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Asset, Operation } from '@stellar/stellar-sdk';
import { Chain, ContractError } from '../lib/chain.js';
import { Headcount } from '../lib/headcount.js';

const network = JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url)));
const chain = new Chain(network);
const headcount = new Headcount(chain);
const xlm = Asset.native().contractId(network.passphrase);
const XLM = 10_000_000n;
// Postmark's own error numbers: see BAD_RECEIPT in lib/headcount.js.
const DIFFERENT_RECORD = 4;
const TOO_FEW_SIGNED = 9;
const log = [];

function note(step, { hash }, detail = '') {
  log.push({ step, hash, detail });
  console.log(`ok  ${step}${detail && `: ${detail}`}`);
}

async function refused(code, promise) {
  await assert.rejects(promise, (e) => e instanceof ContractError && e.code === code);
}

/** Pays, fetches the receipt, hands it in and checks what became of it. */
async function payAndCheck(step, keys, to, amount, verdict, counted, token = xlm) {
  return check(step, keys, await chain.pay(keys, token, to, amount), amount, verdict, counted, token);
}

async function check(step, keys, paid, amount, verdict, counted, token = xlm) {
  const receipt = await chain.receipt(paid.hash, paid.ledger);
  const handled = await headcount.handIn(keys, receipt, token);
  const [outcome] = handled.outcomes;
  assert.equal(outcome.verdict, verdict, step);
  assert.equal(outcome.counted, counted, step);
  assert.equal(outcome.returned, verdict === 'seen before' ? 0n : amount - counted, step);
  note(step, handled, `${verdict}, paid in ${paid.hash}`);
  return { ...paid, receipt };
}

const bank = await chain.newFundedAccount();
const people = await chain.openAccounts(bank, 11, 200);
const [organiser, coach, teacher, parent, amy, ben, cat, dan, eve, fay, stranger] = people;

const now = Math.floor(Date.now() / 1000);
const plan = {
  token: xlm,
  price: 20n * XLM,
  families: 4,
  goal: 40n * XLM,
  due: now + 3600,
  ends: now + 3 * 3600,
  payees: [coach.publicKey()],
  approvers: [teacher.publicKey(), parent.publicKey()],
  approvalsNeeded: 2,
};
const started = await headcount.start(organiser, plan);
const trip = started.value;
note('Trip started', started, `number ${trip}`);
const place = (n) => headcount.address(trip, n);

// A second trip. Somebody pays before it exists, and again after its due date.
const secondTrip = async () => {
  const early = await chain.pay(dan, xlm, headcount.address(trip + 1, 1), 5n * XLM);
  const due = Math.floor(Date.now() / 1000) + 15;
  const made = await headcount.start(teacher, { ...plan, approvers: [parent.publicKey()], approvalsNeeded: 1, due });
  // On a busy day somebody else may have taken that number.
  if (made.value === trip + 1) {
    await check('Money sent before the trip existed goes back', dan, early, 5n * XLM, 'unknown place', 0n);
  }
  await new Promise((done) => setTimeout(done, Math.max(0, (due + 1) * 1000 - Date.now())));
  await payAndCheck('Late payment goes back', dan, headcount.address(made.value, 1), 20n * XLM, 'late', 0n);
};

// Another token, from somebody who really holds it.
const wrongToken = async () => {
  const beads = new Asset('BEADS', stranger.publicKey());
  await chain.send(eve, Operation.changeTrust({ asset: beads }));
  await chain.send(stranger, Operation.payment({ destination: eve.publicKey(), asset: beads, amount: '50' }));
  const token = (await chain.send(stranger, Operation.createStellarAssetContract({ asset: beads }))).value;
  await payAndCheck('Wrong token goes back', eve, place(3), 20n * XLM, 'wrong token', 0n, token);
  assert.equal(await chain.balance(token, eve.publicKey()), 50n * XLM);
};

const amyPays = async () => {
  const paid = await payAndCheck('Full payment', amy, place(1), 20n * XLM, 'counted', 20n * XLM);

  const again = await headcount.handIn(amy, paid.receipt, xlm);
  assert.equal(again.outcomes[0].verdict, 'seen before');
  note('Same receipt twice counts once', again);

  const forged = Buffer.from(paid.receipt.outcome);
  forged[forged.length - 1] ^= 1;
  await refused(DIFFERENT_RECORD, headcount.handIn(amy, { ...paid.receipt, outcome: forged }, xlm));
  const once = paid.receipt.vouches[0];
  await refused(TOO_FEW_SIGNED, headcount.handIn(amy, { ...paid.receipt, vouches: [once, once] }, xlm));
  console.log('ok  Forged amount and a repeated signature are refused');

  await payAndCheck('Paying a full place goes back', amy, place(1), 20n * XLM, 'already paid', 0n);
};

const benPays = async () => {
  await payAndCheck('First part', ben, place(2), 12n * XLM, 'counted', 12n * XLM);
  await payAndCheck('Second part, too much', ben, place(2), 15n * XLM, 'counted in part', 8n * XLM);
};

await Promise.all([
  amyPays(),
  benPays(),
  payAndCheck('Part payment by someone else', cat, place(3), 10n * XLM, 'counted', 10n * XLM),
  payAndCheck('Unknown place goes back', fay, place(99), 5n * XLM, 'unknown place', 0n),
  secondTrip(),
  wrongToken(),
]);

let state = await headcount.trip(trip);
assert.equal(state.collected, 50n * XLM);

await refused(8, headcount.askPayout(organiser, trip, organiser.publicKey(), XLM, 'For me'));
await refused(14, headcount.callOff(stranger, trip));
console.log('ok  The organiser cannot pay themselves, and a stranger cannot call it off');
const asked = await headcount.askPayout(organiser, trip, coach.publicKey(), 25n * XLM, 'Coach deposit');
note('Payout asked', asked, '25 XLM to the coach firm');
await refused(9, headcount.approve(organiser, trip, asked.value));
note('First approval', await headcount.approve(teacher, trip, asked.value));
note('Second approval sends it', await headcount.approve(parent, trip, asked.value));
assert.equal((await headcount.payout(trip, asked.value)).done, true);

note('Trip called off', await headcount.callOff(organiser, trip));
const before = await chain.balance(xlm, cat.publicKey());
const refunds = await Promise.all([
  headcount.refund(amy, trip, 1),
  headcount.refund(ben, trip, 2),
  headcount.refund(stranger, trip, 3), // anyone can send Cat's money back to Cat
]);
[10n, 10n, 5n].forEach((half, i) => {
  assert.equal(refunds[i].value, half * XLM);
  note(`Refund for place ${i + 1}`, refunds[i], `${half} XLM, half of what was paid`);
});
assert.equal((await chain.balance(xlm, cat.publicKey())) - before, 5n * XLM);
state = await headcount.trip(trip);
assert.equal(state.collected, 0n);
assert.equal(state.spent, 0n);

const report = { date: new Date().toISOString(), headcount: network.headcount, postmark: network.postmark, trip, log };
fs.writeFileSync(new URL('../networks/rehearsal.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);

const link = (hash, label) => `[${label}](${network.explorer}/tx/${hash})`;
const row = ({ step, hash, detail }) =>
  `| ${step} | ${link(hash, `\`${hash.slice(0, 8)}…\``)} | ${detail.replace(/paid in (\w+)/, (_, paid) => link(paid, 'paid here'))} |`;
const page = `# One full run on testnet

Made by \`npm run rehearse\` on ${report.date.slice(0, 10)}, trip ${trip}. Each line links to its transaction.

| Step | Transaction | What happened |
| --- | --- | --- |
${log.map(row).join('\n')}
`;
fs.writeFileSync(new URL('../docs/testnet-run.md', import.meta.url), page);
console.log(`\nAll ${log.length} transactions did what they should.`);
