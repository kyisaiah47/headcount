import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { StrKey, nativeToScVal } from '@stellar/stellar-sdk';
import { patiently } from '../lib/chain.js';
import { BAD_RECEIPT, REFUSALS, VERDICTS, placeAddress } from '../lib/headcount.js';
import { readTransfer } from '../lib/inbox.js';

const source = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const network = JSON.parse(source('../networks/testnet.json'));

test('every place has its own address, and all lead to the same contract', () => {
  const addresses = [placeAddress(network.headcount, 7, 1), placeAddress(network.headcount, 7, 2), placeAddress(network.headcount, 8, 1)];
  assert.equal(new Set(addresses).size, 3);
  for (const a of addresses) assert.match(a, /^W[A-Z2-7]+$/);
  const raw = Buffer.from(StrKey.decodeMuxedContract(addresses[1]));
  assert.equal(StrKey.encodeContract(raw.subarray(0, 32)), network.headcount);
  assert.equal(raw.readUInt32BE(32), 7);
  assert.equal(raw.readUInt32BE(36), 2);
});

/** The variants of a Rust enum, in order. */
const variants = (text, name) =>
  [...text.match(new RegExp(`enum ${name} \\{([\\s\\S]*?)\\n\\}`))[1].matchAll(/^\s*([A-Z]\w+)(?:\s*=\s*(\d+))?,/gm)];

test('the words match the contracts’ own lists', () => {
  const types = source('../contracts/headcount/src/types.rs');
  assert.equal(variants(types, 'Verdict').length, VERDICTS.length);
  assert.deepEqual(variants(types, 'Error').map((v) => v[2]), Object.keys(REFUSALS));
  const postmark = variants(source('../crates/postmark-interface/src/lib.rs'), 'Error').map((v) => v[2]);
  for (const code of Object.keys(BAD_RECEIPT)) assert.ok(postmark.includes(code));
});

const transfer = (value) => ({
  txHash: 'ab',
  ledger: 5,
  contractId: network.headcount,
  topic: [nativeToScVal('transfer', { type: 'symbol' }), nativeToScVal(network.headcount, { type: 'address' })],
  value: nativeToScVal(value, {
    type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] },
  }),
});

test('a transfer event becomes a payment for one trip and place', () => {
  const id = (7n << 32n) | 3n;
  const payment = readTransfer(transfer({ amount: 50n, to_muxed_id: id }));
  assert.deepEqual([payment.trip, payment.place, payment.amount], [7, 3, 50n]);
});

test('a transfer to the bare contract belongs to nobody', () => {
  const bare = { ...transfer({ amount: 1n, to_muxed_id: 1n }), value: nativeToScVal(50n, { type: 'i128' }) };
  assert.equal(readTransfer(bare), null);
});

test('a busy server is asked again, a real refusal is not', async () => {
  let asked = 0;
  const busyOnce = async () => (++asked === 1 ? { error: 'preflight queue full; retry later' } : { ok: true });
  assert.deepEqual(await patiently(busyOnce), { ok: true });
  asked = 0;
  await assert.rejects(patiently(async () => { asked += 1; throw new Error('account not found'); }), /not found/);
  assert.equal(asked, 1);
});
