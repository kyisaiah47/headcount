// Finds payments that have reached the pot, and which of them it has already
// dealt with. Anyone can run this: it only reads public events.
import { Buffer } from 'buffer';
import { scValToNative } from '@stellar/stellar-sdk';
import { patiently } from './chain.js';
import { address, symbol, u32 } from './scval.js';

/** The most ledgers one `getEvents` request will search. */
const REACH = 10_000;
const PAGE = 200;

const topic = (value) => value.toXDR('base64');

/** Turns a transfer event into a payment, or null if it went to no place at all. */
export function readTransfer({ id, txHash, ledger, contractId, topic: topics, value }) {
  const data = scValToNative(value);
  if (typeof data?.to_muxed_id !== 'bigint') return null;
  return {
    event: id, // one transaction can hold several payments
    hash: txHash,
    ledger,
    token: String(contractId),
    from: scValToNative(topics[1]),
    amount: data.amount,
    trip: Number(data.to_muxed_id >> 32n),
    place: Number(data.to_muxed_id & 0xffffffffn),
  };
}

function readHandled({ txHash, topic: topics, value }) {
  const { tx, counted, returned, verdict } = scValToNative(value);
  const place = scValToNative(topics[2]);
  return { checkHash: txHash, hash: Buffer.from(tx).toString('hex'), place, counted, returned, verdict };
}

export class Inbox {
  constructor(chain, contract) {
    this.server = chain.server;
    this.transfers = {
      type: 'contract',
      topics: [[topic(symbol('transfer')), '*', topic(address(contract)), '**']],
    };
    this.handled = (trip) => ({
      type: 'contract',
      contractIds: [contract],
      topics: [[topic(symbol('payment_handled')), topic(u32(trip)), '*']],
    });
  }

  /** The oldest ledger the server still has events for, and the newest. */
  async range() {
    const { oldestLedger, latestLedger } = await patiently(() => this.server.getHealth());
    return { oldest: oldestLedger + 20, latest: latestLedger };
  }

  /** Everything that happened to one trip's payments from ledger `from` on. */
  async since(trip, from) {
    const { oldest, latest } = await this.range();
    const starts = [];
    for (let at = Math.max(from, oldest); at <= latest; at += REACH) starts.push(at);
    const pages = await Promise.all(starts.map((at) => this.page(trip, at, Math.min(at + REACH, latest + 1))));
    const events = pages.flat();
    return {
      payments: events
        .filter((e) => scValToNative(e.topic[0]) === 'transfer')
        .map(readTransfer)
        .filter((p) => p?.trip === trip),
      handled: events.filter((e) => scValToNative(e.topic[0]) === 'payment_handled').map(readHandled),
      next: latest + 1,
    };
  }

  async page(trip, startLedger, endLedger) {
    const filters = [this.transfers, this.handled(trip)];
    const found = [];
    let reply = await patiently(() => this.server.getEvents({ startLedger, endLedger, filters, limit: PAGE }));
    found.push(...reply.events);
    while (reply.events.length === PAGE) {
      const { cursor } = reply;
      reply = await patiently(() => this.server.getEvents({ cursor, filters, limit: PAGE }));
      found.push(...reply.events);
    }
    return found;
  }
}
