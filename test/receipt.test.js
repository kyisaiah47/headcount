import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { hash } from '@stellar/stellar-sdk';
import { buildReceipt, forgeAmount, pickVouches, readLedger, readPayment, validatorBytes } from '../lib/receipt.js';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url));
const network = JSON.parse(read('../networks/testnet.json'));
const recorded = JSON.parse(gunzipSync(read('./fixtures/payment.json.gz')));
const ledgers = recorded.ledgers.map(readLedger);
const validators = network.validators.map(validatorBytes);
const receipt = buildReceipt({ ledgers, txHash: recorded.hash, validators, needed: 2 });

const KEY_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const publicKey = (raw) =>
  createPublicKey({ key: Buffer.concat([KEY_PREFIX, raw]), format: 'der', type: 'spki' });

/** What a validator signs when it puts a transaction set forward. */
function signedValue({ txSet, closeTime, closeTimeMs }) {
  const kind = Buffer.from([0, 0, 0, 4]);
  const times = Buffer.alloc(8);
  times.writeBigUInt64BE(closeTime);
  const ms = Buffer.alloc(8);
  ms.writeBigUInt64BE(closeTimeMs);
  return Buffer.concat([hash(Buffer.from(network.passphrase)), kind, hash(txSet), times, ms]);
}

test('every header in a receipt names the one before it', () => {
  receipt.headers.slice(1).forEach((header, i) => {
    assert.deepEqual(header.subarray(4, 36), Buffer.from(hash(receipt.headers[i])));
  });
});

test('the results are the ones the payment’s own ledger committed to', () => {
  assert.ok(receipt.headers[0].includes(Buffer.from(hash(receipt.results))));
});

test('two different validators really signed the transaction sets', () => {
  assert.equal(new Set(receipt.vouches.map((v) => v.validator.toString('hex'))).size, 2);
  for (const v of receipt.vouches) {
    assert.ok(verify(null, signedValue(v), publicKey(v.validator), v.signature));
  }
});

test('the outcome holds the payment, its amount and its address number', () => {
  const amount = Buffer.from(BigInt(recorded.amount).toString(16).padStart(32, '0'), 'hex');
  assert.ok(receipt.outcome.includes(amount));
  const id = Buffer.alloc(8);
  id.writeUInt32BE(recorded.trip, 0);
  id.writeUInt32BE(recorded.place, 4);
  assert.ok(receipt.outcome.includes(id));
});

test('a receipt needs later ledgers', () => {
  assert.equal(buildReceipt({ ledgers: ledgers.slice(0, 1), txHash: recorded.hash, validators, needed: 2 }), null);
});

test('a payment from another ledger is not found', () => {
  assert.throws(() => readPayment(ledgers[1], recorded.hash), /is not in ledger/);
});

test('a forged amount changes the outcome and nothing else', () => {
  const units = BigInt(recorded.amount);
  const forged = forgeAmount(receipt, units, units * 10n);
  assert.equal(forged.outcome.length, receipt.outcome.length);
  assert.notDeepEqual(forged.outcome, receipt.outcome);
  assert.deepEqual(forged.headers, receipt.headers);
  assert.throws(() => forgeAmount(receipt, 123_456_789_012n, 1n), /does not mention/);
});

const ledger = (validator, size) => ({ vouch: { validator: Buffer.from([validator]), txSet: Buffer.alloc(size) } });
const trusted = new Set(['01', '02', '03']);

test('the smallest sets from different validators are picked', () => {
  const later = [ledger(1, 900), ledger(1, 100), ledger(2, 500), ledger(3, 200)];
  const picked = pickVouches(later, trusted, 2, 1000);
  assert.deepEqual(picked.map((p) => p.position), [1, 3]);
});

test('strangers, repeats and sets that are too big do not count', () => {
  assert.equal(pickVouches([ledger(9, 10), ledger(1, 10)], trusted, 2, 1000), null);
  assert.equal(pickVouches([ledger(1, 10), ledger(1, 10)], trusted, 2, 1000), null);
  assert.equal(pickVouches([ledger(1, 600), ledger(2, 600)], trusted, 2, 1000), null);
  assert.equal(pickVouches([{ vouch: null }, ledger(1, 10)], trusted, 1, 1000)[0].position, 1);
});
