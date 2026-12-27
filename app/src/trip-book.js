// One trip, start to finish. Holds everything the page shows, and makes every
// change by sending real transactions. Runs the same in a browser and in Node.
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { Chain, ContractError } from '../../lib/chain.js';
import { BAD_RECEIPT, Headcount, REFUSALS, VERDICTS } from '../../lib/headcount.js';
import { Inbox } from '../../lib/inbox.js';
import { forgeAmount } from '../../lib/receipt.js';
import { APPROVER_NAMES, CHILDREN, FIRST_ROUND } from './cast.js';
import { XLM, amount } from './money.js';
import { nameOf, openPayout, stillOwed } from './story.js';

const LOOK_EVERY_MS = 6000;
const HELPERS = ['organiser', 'teacher', 'parent', 'coach', 'helper'];
/** Who the plan's approvers are, in the order `start` lists them. */
const APPROVERS = ['teacher', 'parent'];
const STARTING_XLM = 700;
const HOUR = 3600;

const stored = {
  write: (book) => JSON.stringify(book, (_, v) => (typeof v === 'bigint' ? { bigint: String(v) } : v)),
  read: (text) => JSON.parse(text, (_, v) => (v?.bigint ? BigInt(v.bigint) : v)),
};

const empty = () => ({
  stage: 'slip', // slip, opening, open
  trip: null,
  ours: false,
  signer: null, // the approver this page belongs to, if it was opened from their link
  plan: null,
  families: [],
  payments: [],
  payout: null,
  spent: 0n,
  left: 0n,
  calledOff: false,
  roundDone: false,
  doing: null,
  trouble: null,
  records: [],
});

export class TripBook {
  constructor(network, { storage = null, onChange = () => {} } = {}) {
    this.chain = new Chain(network);
    this.headcount = new Headcount(this.chain);
    this.inbox = new Inbox(this.chain, this.headcount.contract);
    this.xlm = Asset.native().contractId(network.passphrase);
    this.storage = storage;
    this.onChange = onChange;
    this.queues = new Map();
    this.receipts = new Map();
    this.keys = {};
    this.state = empty();
  }

  set(changes) {
    this.state = { ...this.state, ...changes };
    this.save();
    this.onChange(this.state);
  }

  // ---- Remembering a trip between visits ----

  save() {
    if (!this.storage || !this.state.ours) return;
    const { doing, trouble, ...state } = this.state;
    const keys = Object.fromEntries(Object.entries(this.keys).map(([who, k]) => [who, k.secret()]));
    this.storage.setItem('headcount', stored.write({ pot: this.headcount.contract, state, keys, from: this.from, beads: this.beads }));
  }

  /** Picks up the trip this browser started, if it is still on the network. */
  async resume(trip) {
    const text = this.storage?.getItem('headcount');
    if (!text) return false;
    const { pot, state, keys, from, beads } = stored.read(text);
    if (trip && trip !== state.trip) return false;
    // After a new deployment the same number belongs to somebody else's trip.
    if (pot !== this.headcount.contract || !(await this.exists(state.trip))) {
      this.storage.removeItem('headcount');
      return false;
    }
    this.keys = Object.fromEntries(Object.entries(keys).map(([who, s]) => [who, Keypair.fromSecret(s)]));
    this.from = from;
    this.beads = beads;
    // A payment without a hash may still have gone through. If so, look() finds it.
    const payments = state.payments.filter((p) => p.hash).map((p) => ({ ...p, justNow: false }));
    this.set({ ...state, payments });
    onePerReceipt(payments.filter((p) => p.step !== 'done')).forEach((p) => this.collect(p));
    await this.refresh();
    this.watch();
    return true;
  }

  forget() {
    this.stop();
    this.storage?.removeItem('headcount');
    this.storage = null;
  }

  async exists(trip) {
    try {
      await this.headcount.trip(trip);
      return true;
    } catch (e) {
      if (e instanceof ContractError) return false;
      throw e;
    }
  }

  /** Opens any trip by its number, straight from the network. */
  async visit(trip) {
    this.set({ doing: 'Looking up the trip' });
    if (!(await this.exists(trip))) {
      this.set({ doing: null, trouble: `There is no trip number ${trip} on the test network.` });
      return;
    }
    this.from = 0;
    this.set({ stage: 'open', trip });
    await this.refresh();
    await this.look();
    this.set({ doing: null });
    this.watch();
  }

  /** Opens a trip for one approver, who can then sign from this page. */
  async visitToSign(trip, secret) {
    let keys;
    try {
      keys = Keypair.fromSecret(secret);
    } catch {
      this.set({ trouble: 'This link is not complete. Ask the organiser to copy it again.' });
      return;
    }
    await this.visit(trip);
    const who = APPROVERS[this.state.plan?.approvers.indexOf(keys.publicKey())];
    if (who) {
      this.keys[who] = keys;
      this.set({ signer: who });
    } else if (this.state.plan) {
      this.set({ trouble: 'This link is for an approver of another trip.' });
    }
  }

  /** What an approver opens on their own phone. The part after # never leaves the browser. */
  signLink(who, page) {
    return `${page}?trip=${this.state.trip}#sign=${this.keys[who].secret()}`;
  }

  // ---- Starting ----

  /** Opens test accounts for everyone and signs the plan. */
  async start({ price, goal }) {
    this.set({ ...empty(), stage: 'opening', doing: 'Getting free test money', trouble: null });
    try {
      const bank = await this.chain.newFundedAccount();
      this.set({ doing: 'Opening an account for each family' });
      const names = [...HELPERS, ...CHILDREN.map((_, i) => `family${i + 1}`)];
      const opened = await this.chain.openAccounts(bank, names.length, STARTING_XLM);
      this.keys = Object.fromEntries(names.map((name, i) => [name, opened[i]]));
      this.set({ doing: 'Signing the plan' });

      const now = Math.floor(Date.now() / 1000);
      const { organiser, coach } = this.keys;
      const started = await this.headcount.start(organiser, {
        token: this.xlm,
        price: BigInt(price) * XLM,
        families: CHILDREN.length,
        goal: BigInt(price * goal) * XLM,
        due: now + 24 * HOUR,
        ends: now + 72 * HOUR,
        payees: [coach.publicKey()],
        approvers: APPROVERS.map((who) => this.keys[who].publicKey()),
        approvalsNeeded: 2,
      });
      this.from = started.ledger;
      this.set({ stage: 'open', ours: true, trip: started.value });
      this.record('The plan was signed', started.hash);
      this.beadsReady = this.makeBeads().catch(() => {});
      await this.refresh();
      this.set({ doing: null });
      this.watch();
    } catch (e) {
      this.set({ stage: 'slip', doing: null, trouble: plain(e) });
    }
  }

  /** A second token, so that somebody can pay with the wrong one. */
  async makeBeads() {
    const { helper, family6 } = this.keys;
    const beads = new Asset('BEADS', helper.publicKey());
    await this.inTurn(family6, () => this.chain.send(family6, Operation.changeTrust({ asset: beads })));
    await this.inTurn(helper, () =>
      this.chain.send(
        helper,
        Operation.payment({ destination: family6.publicKey(), asset: beads, amount: '1000' }),
      ),
    );
    await this.inTurn(helper, () => this.chain.send(helper, Operation.createStellarAssetContract({ asset: beads })));
    this.beads = beads.contractId(this.chain.network.passphrase);
    this.save();
  }

  // ---- Paying in ----

  /** Everyone who still owes pays. The first time round, some get it wrong. */
  async everyonePays() {
    const { price } = this.state.plan;
    const round = this.state.roundDone
      ? this.owing().filter(({ place }) => place !== CHILDREN.length)
      : FIRST_ROUND.map((p) => ({ ...p, amount: (price * BigInt(p.percent)) / 100n }));
    this.set({ roundDone: true });
    await Promise.all(round.map((p) => this.pay(p)));
  }

  owing() {
    const { families, plan } = this.state;
    return families
      .map((f, i) => ({ place: i + 1, amount: plan.price - f.paid }))
      .filter(({ amount }) => amount > 0n);
  }

  /** An ordinary transfer from one family. `to` is the place it is sent to. */
  async pay({ place, amount, to = place, wrongToken = false }) {
    const payment = { id: `${place}-${Date.now()}-${amount}`, by: place, place: to, amount, step: 'sending' };
    this.set({ payments: [...this.state.payments, { ...payment, wrongToken }] });
    try {
      if (wrongToken) await (this.beadsReady ??= this.beads ? Promise.resolve() : this.makeBeads());
      const token = wrongToken ? this.beads : this.xlm;
      if (!token) throw new Error('The second token could not be made. Try again.');
      const keys = this.keys[`family${place}`];
      const address = this.headcount.address(this.state.trip, to);
      const paid = await this.inTurn(keys, () => this.chain.pay(keys, token, address, amount));
      this.change(payment.id, { hash: paid.hash, ledger: paid.ledger, token });
      this.record(`${CHILDREN[place - 1].name}’s family sent ${this.money(amount, token)}`, paid.hash);
    } catch (e) {
      this.change(payment.id, { step: 'failed', problem: plain(e) });
      return;
    }
    await this.collect(this.payment(payment.id));
  }

  /** Waits for the validators, then takes the receipt to the contract. */
  async collect({ id, hash, ledger, token, by }) {
    try {
      this.change(id, { step: 'signing', ledgers: 0, signers: [], problem: null });
      const receipt = await this.chain.receipt(hash, ledger, {
        onLedger: ({ sequence, signers }) => this.change(id, { ledgers: sequence - ledger, signers }),
      });
      this.receipts.set(id, receipt);
      this.change(id, { step: 'checking', headers: receipt.headers.length });
      const keys = this.keys[`family${by}`] ?? (await this.helper());
      const done = await this.inTurn(keys, () => this.headcount.handIn(keys, receipt, token));
      // One receipt can prove several payments, for this trip and for others.
      for (const o of done.outcomes) {
        if (o.trip !== this.state.trip) continue;
        const settled = this.settle({ ...o, hash, place: o.family, checkHash: done.hash });
        if (settled) this.change(settled, { justNow: true });
      }
      if (done.outcomes.some((o) => o.verdict === 'could not return')) {
        throw new Error('The sender’s account would not take the money back. It can be tried again.');
      }
      if (this.payment(id).step !== 'done') {
        // Somebody else handed it in first. What they got is on the network.
        this.change(id, { step: 'signing' });
        await this.looking;
        this.from = Math.min(this.from, ledger);
        await this.look();
      }
      await this.refresh();
    } catch (e) {
      this.change(id, { step: 'failed', problem: plain(e, BAD_RECEIPT) });
    }
  }

  /** Writes down what the contract did with one payment. Gives its id, or null if there is none to settle. */
  settle(result) {
    const payment = this.state.payments.find((p) => p.step !== 'done' && this.isResultOf(result, p));
    if (!payment) return null;
    const { id, place, by, token } = payment;
    const { verdict, counted, returned, checkHash } = result;
    this.change(id, { step: 'done', verdict, counted, returned, checkHash, problem: null });
    const did = [];
    if (counted) did.push(`counted ${this.money(counted, token)} for ${nameOf(this.state, place)}`);
    if (returned) did.push(`sent ${this.money(returned, token)} back${counted ? '' : ` to ${payment.outside ? 'whoever sent it' : nameOf(this.state, by)}`}`);
    this.record(`The pot ${did.join(' and ')}`, checkHash);
    return id;
  }

  /** The contract names the transaction and the place. The amounts tell apart payments that share both. */
  isResultOf({ hash, place, verdict, counted, returned }, payment) {
    return (
      payment.hash === hash &&
      payment.place === place &&
      payment.amount === counted + returned &&
      (verdict !== 'wrong token' || payment.token !== this.state.plan?.token)
    );
  }

  money(units, token) {
    return `${amount(units)} ${token === this.xlm ? 'XLM' : 'of another token'}`;
  }

  /** Writes a bigger amount on a real receipt and tries to hand it in. */
  async cheat(id) {
    const { hash, ledger, token, amount } = this.payment(id);
    this.change(id, { cheat: { step: 'trying', amount: amount * 10n } });
    try {
      const receipt = this.receipts.get(id) ?? (await this.chain.receipt(hash, ledger));
      this.receipts.set(id, receipt);
      const forged = forgeAmount(receipt, amount, amount * 10n);
      await this.headcount.handIn(await this.helper(), forged, token);
      this.change(id, { cheat: { step: 'accepted', amount: amount * 10n } });
    } catch (e) {
      const refused = e instanceof ContractError;
      const step = refused ? 'refused' : 'failed';
      this.change(id, { cheat: { step, amount: amount * 10n, why: plain(e, BAD_RECEIPT) } });
    }
  }

  payment(id) {
    return this.state.payments.find((p) => p.id === id);
  }

  change(id, changes) {
    const payments = this.state.payments.map((p) => (p.id === id ? { ...p, ...changes } : p));
    this.set({ payments });
  }

  // ---- Payments from outside this page ----

  watch() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.look().catch(() => {}), LOOK_EVERY_MS);
  }

  stop() {
    clearInterval(this.timer);
  }

  /** Finds payments sent from anywhere else, such as a wallet, and collects them. */
  look() {
    this.looking ??= this.lookOnce().finally(() => {
      this.looking = null;
    });
    return this.looking;
  }

  async lookOnce() {
    const { trip } = this.state;
    const { payments, handled, next } = await this.inbox.since(trip, this.from);
    if (trip !== this.state.trip) return;
    const news = [];
    for (const found of payments) {
      // A payment made on this page is alone in its transaction, and has no event id.
      if (this.state.payments.some((p) => p.hash === found.hash && (p.event ?? found.event) === found.event)) continue;
      const ours = this.familyOf(found.from);
      // The network can show a payment before this page has heard that it went through.
      if (this.state.payments.some((p) => p.step === 'sending' && p.by === ours)) continue;
      news.push({ ...found, id: found.event, by: ours ?? found.place, step: 'signing', outside: !ours });
    }
    if (news.length) this.set({ payments: [...this.state.payments, ...news] });
    for (const h of handled) this.settle({ ...h, verdict: VERDICTS[h.verdict] });
    // Look at the last few ledgers again: payments and checks can overlap.
    this.from = Math.max(this.from, next - 20);
    const waiting = news.map((p) => this.payment(p.id)).filter((p) => p.step !== 'done');
    onePerReceipt(waiting).forEach((p) => this.collect(p));
    // Approvers may be signing on their own phones.
    const watchCheque = this.state.signer || openPayout(this.state);
    if (news.length > waiting.length || handled.length || watchCheque) await this.refresh();
  }

  /** The place of the family that holds this account, if it is one of this page's. */
  familyOf(address) {
    const place = CHILDREN.findIndex((_, i) => this.keys[`family${i + 1}`]?.publicKey() === address) + 1;
    return place || undefined;
  }

  /** An account that only pays network fees. */
  helper() {
    if (this.keys.helper) return this.keys.helper;
    this.opening ??= this.chain.newFundedAccount().then((keys) => {
      this.keys.helper = keys;
      return keys;
    });
    return this.opening;
  }

  // ---- Paying out and calling off ----

  /** Tries to send the pot's money to the organiser. The contract says no. */
  async payTheOrganiser() {
    const { organiser } = this.keys;
    const { trip } = this.state;
    await this.act('Asking the pot', async () => {
      try {
        await this.headcount.askPayout(organiser, trip, organiser.publicKey(), this.state.left, 'For me');
      } catch (e) {
        if (!(e instanceof ContractError)) throw e;
        this.set({ selfPay: plain(e) });
      }
    });
  }

  askPayout() {
    const { organiser, coach } = this.keys;
    const amount = this.state.left;
    return this.act('Asking for the coach money', async () => {
      const asked = await this.headcount.askPayout(organiser, this.state.trip, coach.publicKey(), amount, 'Coach hire');
      this.record('The organiser asked to pay the coach firm', asked.hash);
      await this.refresh();
    });
  }

  /** `who` is 'teacher' or 'parent'. */
  approve(who) {
    return this.act('Signing', async () => {
      const { payout, trip } = this.state;
      this.signingHere = who;
      try {
        const done = await this.headcount.approve(this.keys[who], trip, payout.number);
        this.record(yes(who, done.value), done.hash);
        await this.refresh();
      } finally {
        this.signingHere = null;
      }
    });
  }

  callOff() {
    return this.act('Calling it off', async () => {
      const { trip } = this.state;
      const off = await this.headcount.callOff(this.keys.organiser, trip);
      this.record('The trip was called off', off.hash);
      await this.refresh();
      await this.refundAll();
    });
  }

  /** Tries again for every family whose money is still in the pot. */
  sendHome() {
    return this.act('Sending the money home', () => this.refundAll());
  }

  async refundAll() {
    this.set({ doing: 'Sending the money home' });
    // One refund that fails must not hide what happened to the others.
    const tried = await Promise.allSettled(stillOwed(this.state).map((place) => this.refund(place)));
    await this.refresh();
    const failed = tried.find((t) => t.status === 'rejected');
    if (failed) throw failed.reason;
  }

  async refund(place) {
    const keys = this.keys[`family${place}`];
    const back = await this.inTurn(keys, () => this.headcount.refund(keys, this.state.trip, place));
    const name = CHILDREN[place - 1].name;
    this.record(
      back.value > 0n ? `${name}’s family got ${amount(back.value)} XLM back` : `${name}’s family could not be paid back yet`,
      back.hash,
    );
  }

  // ---- Shared ----

  async act(doing, work) {
    if (this.state.doing) return;
    this.set({ doing, trouble: null });
    try {
      await work();
    } catch (e) {
      this.set({ trouble: plain(e) });
    }
    this.set({ doing: null });
  }

  /** One account can only send one transaction at a time. */
  inTurn(keys, work) {
    const who = keys.publicKey();
    const turn = (this.queues.get(who) ?? Promise.resolve()).then(work, work);
    this.queues.set(who, turn.catch(() => {}));
    return turn;
  }

  async refresh() {
    const { trip } = this.state;
    const turn = (this.asked = (this.asked ?? 0) + 1);
    const now = await this.headcount.trip(trip);
    const places = Math.min(now.plan.families, CHILDREN.length);
    const [payout, ...families] = await Promise.all([
      now.payouts ? this.readPayout(trip, now.payouts, now.plan) : null,
      ...Array.from({ length: places }, (_, i) => this.headcount.family(trip, i + 1)),
    ]);
    // A slow answer must not cover a newer one.
    if (turn < (this.shown ?? 0)) return;
    this.shown = turn;
    this.noteSigners(payout);
    const left = now.collected - now.spent;
    this.set({ plan: now.plan, spent: now.spent, left, calledOff: now.called_off, families, payout });
  }

  /** The newest payout, with approvers as 'teacher' and 'parent'. */
  async readPayout(trip, number, plan) {
    const { amount, approved_by, done } = await this.headcount.payout(trip, number);
    const approvedBy = approved_by.map((who) => APPROVERS[plan.approvers.indexOf(who)] ?? who);
    return { number, amount, approvedBy, done };
  }

  /** Writes down approvals that were given on somebody's own phone. */
  noteSigners(payout) {
    const before = this.state.payout;
    if (!this.state.ours || !payout || before?.number !== payout.number) return;
    const fresh = payout.approvedBy.filter((who) => !before.approvedBy.includes(who) && who !== this.signingHere);
    fresh.forEach((who, i) => this.record(yes(who, payout.done && i === fresh.length - 1), null));
  }

  record(text, hash) {
    this.set({ records: [...this.state.records, { text, hash }] });
  }
}

const yes = (who, paid) => `${APPROVER_NAMES[who] ?? 'An approver'} said yes${paid ? ', and the coach firm was paid' : ' to the coach money'}`;

/** Payments that share a transaction and a token share a receipt too. */
function onePerReceipt(payments) {
  return [...new Map(payments.map((p) => [`${p.hash} ${p.token}`, p])).values()];
}

/** An error in words that help. */
export function plain(error, refusals = REFUSALS) {
  if (error instanceof ContractError) return refusals[error.code] ?? `The contract refused (${error.code}).`;
  const said = String(error?.message ?? error);
  if (/fetch|network|timeout|friendbot|50\d|429/i.test(said)) {
    return 'The Stellar test network did not answer. Wait a moment and try again.';
  }
  return said;
}
