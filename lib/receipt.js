// Builds the receipt that the Postmark contract checks.
//
// Everything here comes from a public Stellar RPC server, and none of it has
// to be trusted: if the server lies, the contract says no.

import { Buffer } from 'buffer';
import { StrKey, hash, xdr } from '@stellar/stellar-sdk';
import { list, raw, struct, u32, u64 } from './scval.js';

const bytes = (x) => Buffer.from(x.toXDR ? x.toXDR() : x);

const VALUE_SIGNED_MS = 3;

/**
 * How many later ledgers to look through for signed transaction sets that fit.
 * Three are usually enough. Over 800 testnet ledgers (Dec 27, 2026), ten were
 * too few for 1% of payments, and twenty were enough for all of them.
 */
export const LOOK_AHEAD = 40;

/** Room for everything in a transaction besides the receipt. Network limit: 132,096 bytes. */
export const MAX_RECEIPT_BYTES = 125_000;

/** Unpacks one entry of the RPC `getLedgers` reply into the parts a receipt needs. */
export function readLedger({ sequence, metadataXdr }) {
  const close = xdr.LedgerCloseMeta.fromXDR(metadataXdr, 'base64');
  const meta = close.v2 ?? close.v1;
  const header = bytes(meta.ledgerHeader.header);
  const txSet = bytes(meta.txSet);
  return {
    sequence,
    header,
    hash: hash(header),
    vouch: readVouch(header, txSet),
    // Kept lazy: only the payment's own ledger needs its results.
    get transactions() {
      return meta.txProcessing;
    },
  };
}

/** The validator's signature inside a header, plus the transaction set it covers. */
function readVouch(header, txSet) {
  const value = header.subarray(36);
  let at = 40;
  const upgrades = value.readUInt32BE(at);
  at += 4;
  for (let i = 0; i < upgrades; i += 1) {
    const length = value.readUInt32BE(at);
    at += 4 + length + ((4 - (length % 4)) % 4);
  }
  // Other kinds mean the network skipped a transaction set. They cannot vouch.
  if (value.readUInt32BE(at) !== VALUE_SIGNED_MS) return null;
  at += 4;
  return {
    txSet,
    closeTime: value.readBigUInt64BE(32),
    closeTimeMs: value.readBigUInt64BE(at),
    validator: value.subarray(at + 12, at + 44),
    signature: value.subarray(at + 48, at + 112),
  };
}

/**
 * Picks the smallest set of signatures from enough different validators.
 * `later` are the ledgers after the payment's, in order.
 * Returns null when more ledgers are needed.
 */
export function pickVouches(later, trusted, needed, room) {
  const smallest = new Map();
  later.forEach((ledger, position) => {
    if (!ledger.vouch) return;
    const key = ledger.vouch.validator.toString('hex');
    if (!trusted.has(key)) return;
    const best = smallest.get(key);
    if (!best || ledger.vouch.txSet.length < best.vouch.txSet.length) {
      smallest.set(key, { vouch: ledger.vouch, position });
    }
  });
  const picked = [...smallest.values()]
    .sort((a, b) => a.vouch.txSet.length - b.vouch.txSet.length)
    .slice(0, needed);
  if (picked.length < needed) return null;
  const size = picked.reduce((sum, p) => sum + p.vouch.txSet.length, 0);
  if (size > room) return null;
  return picked;
}

const withCount = (items) => {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(items.length);
  return Buffer.concat([count, ...items.map(bytes)]);
};

/** The results of every transaction in a ledger, exactly as the network hashes them. */
export const readResults = (ledger) => withCount(ledger.transactions.map((t) => t.result));

/** The payment's own ledger: its results, which one is ours, and its outcome. */
export function readPayment(ledger, txHash) {
  const list = ledger.transactions;
  const index = list.findIndex((t) => bytes(t.result.transactionHash).toString('hex') === txHash);
  if (index < 0) throw new Error(`Transaction ${txHash} is not in ledger ${ledger.sequence}`);

  const applied = list[index].txApplyProcessing;
  const meta = applied.v4 ?? applied.value;
  const events = meta.operations[0].events;
  const outcome = Buffer.concat([bytes(meta.sorobanMeta.returnValue), withCount(events)]);
  return { results: readResults(ledger), index, outcome };
}

/** Puts a receipt together, or returns null when more ledgers have to close first. */
export function buildReceipt({ ledgers, txHash, validators, needed }) {
  const [own, ...later] = ledgers;
  const payment = readPayment(own, txHash);
  const trusted = new Set(validators.map((v) => Buffer.from(v).toString('hex')));
  const room = MAX_RECEIPT_BYTES - payment.results.length - payment.outcome.length - ledgers.length * 460;
  const picked = pickVouches(later, trusted, needed, room);
  if (!picked) return null;

  // A transaction set in ledger N is built on ledger N-1, so the headers only
  // have to reach the ledger before the last signature.
  const reach = Math.max(...picked.map((p) => p.position));
  return {
    ...payment,
    headers: ledgers.slice(0, reach + 1).map((l) => l.header),
    vouches: picked.map((p) => p.vouch),
  };
}

/** The receipt as a contract argument. */
export function receiptToScVal(receipt) {
  return struct({
    outcome: raw(receipt.outcome),
    results: raw(receipt.results),
    index: u32(receipt.index),
    headers: list(receipt.headers.map(raw)),
    vouches: list(
      receipt.vouches.map((v) =>
        struct({
          validator: raw(v.validator),
          signature: raw(v.signature),
          close_time: u64(v.closeTime),
          close_time_ms: u64(v.closeTimeMs),
          tx_set: raw(v.txSet),
        }),
      ),
    ),
  });
}

export const validatorBytes = (g) => StrKey.decodeEd25519PublicKey(g);
export const validatorName = (raw) => StrKey.encodeEd25519PublicKey(raw);

/** The same receipt with a different amount written in. The contract refuses it. */
export function forgeAmount(receipt, amount, instead) {
  const outcome = Buffer.from(receipt.outcome);
  const at = outcome.indexOf(int128(amount));
  if (at < 0) throw new Error('This receipt does not mention that amount');
  int128(instead).copy(outcome, at);
  return { ...receipt, outcome };
}

const int128 = (n) => Buffer.from(BigInt(n).toString(16).padStart(32, '0'), 'hex');
