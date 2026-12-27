// The Headcount contract, in plain JavaScript.
import { Buffer } from 'buffer';
import { StrKey } from '@stellar/stellar-sdk';
import { receiptToScVal } from './receipt.js';
import { address, i128, list, struct, text, u32, u64 } from './scval.js';

/** Same order as `Verdict` in the contract. */
export const VERDICTS = [
  'counted',
  'counted in part',
  'seen before',
  'unknown place',
  'wrong token',
  'late',
  'trip called off',
  'already paid',
  'too small',
  'could not return',
];

/** Same numbers as `Error` in the contract. */
export const REFUSALS = {
  1: 'There is no such trip.',
  2: 'There is no such place on this trip.',
  3: 'There is no such payout.',
  4: 'The plan does not add up.',
  5: 'The trip has been called off.',
  6: 'Refunds start once the trip is called off.',
  7: 'Not enough has been paid in yet.',
  8: 'That payee was not agreed at the start.',
  9: 'Only the agreed approvers can do this.',
  10: 'This approver has already said yes.',
  11: 'This has already been paid out.',
  12: 'The amount must be more than zero.',
  13: 'The pot does not hold that much.',
  14: 'Only the organiser can call it off right now.',
  15: 'The reason is too long.',
};

/** Why the Postmark contract turned a receipt down. Same numbers as its `Error`. */
export const BAD_RECEIPT = {
  1: 'These bytes are not Stellar data.',
  2: 'The ledger has no such transaction.',
  3: 'That transaction is not a successful payment.',
  4: 'The ledger has a different record of this payment.',
  5: 'These results are not the ones in the ledger.',
  6: 'These ledgers do not follow one another.',
  7: 'One signature is not from a known validator.',
  8: 'One signature is for a different ledger.',
  9: 'Not enough different validators have signed.',
};

/** The payment address of one place: the contract plus a number that says whose it is. */
export function placeAddress(contract, trip, family) {
  const id = Buffer.alloc(8);
  id.writeUInt32BE(trip, 0);
  id.writeUInt32BE(family, 4);
  return StrKey.encodeMuxedContract(Buffer.concat([StrKey.decodeContract(contract), id]));
}

const planToScVal = (plan) =>
  struct({
    organiser: address(plan.organiser),
    token: address(plan.token),
    price: i128(plan.price),
    families: u32(plan.families),
    goal: i128(plan.goal),
    due: u64(plan.due),
    ends: u64(plan.ends),
    payees: list(plan.payees.map(address)),
    approvers: list(plan.approvers.map(address)),
    approvals_needed: u32(plan.approvalsNeeded),
  });

export class Headcount {
  constructor(chain, contract = chain.network.headcount) {
    this.chain = chain;
    this.contract = contract;
  }

  address(trip, family) {
    return placeAddress(this.contract, trip, family);
  }

  start(organiser, plan) {
    const full = { ...plan, organiser: organiser.publicKey() };
    return this.chain.call(organiser, this.contract, 'start', planToScVal(full));
  }

  /** `keys` only pays the network fee. It has no say in what happens. */
  async handIn(keys, receipt, token) {
    const args = [receiptToScVal(receipt), address(token)];
    const done = await this.chain.call(keys, this.contract, 'hand_in', ...args);
    const outcomes = done.value.map((o) => ({ ...o, verdict: VERDICTS[o.verdict] }));
    return { ...done, outcomes };
  }

  askPayout(organiser, trip, payee, amount, reason) {
    const args = [u32(trip), address(payee), i128(amount), text(reason)];
    return this.chain.call(organiser, this.contract, 'ask_payout', ...args);
  }

  approve(approver, trip, payout) {
    const args = [u32(trip), u32(payout), address(approver.publicKey())];
    return this.chain.call(approver, this.contract, 'approve', ...args);
  }

  callOff(keys, trip) {
    return this.chain.call(keys, this.contract, 'call_off', u32(trip), address(keys.publicKey()));
  }

  refund(keys, trip, family) {
    return this.chain.call(keys, this.contract, 'refund', u32(trip), u32(family));
  }

  trip(trip) {
    return this.chain.read(this.contract, 'trip', u32(trip));
  }

  family(trip, family) {
    return this.chain.read(this.contract, 'family', u32(trip), u32(family));
  }

  payout(trip, payout) {
    return this.chain.read(this.contract, 'payout', u32(trip), u32(payout));
  }
}
