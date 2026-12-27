// Records a real testnet payment for the Postmark tests.
// Usage: node scripts/record-fixture.js <receiving contract> <tx hash> <ledger>
import fs from 'node:fs';
import { Asset, hash } from '@stellar/stellar-sdk';
import { buildReceipt, readLedger, readResults, validatorBytes } from '../lib/receipt.js';

const net = JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url)));
const [to, txHash, ledger] = process.argv.slice(2);

const reply = await fetch(net.rpc, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'getLedgers',
    params: { startLedger: Number(ledger), pagination: { limit: 25 } },
  }),
}).then((r) => r.json());

const ledgers = reply.result.ledgers.map(readLedger);
const validators = net.validators.map(validatorBytes);
const receipt = buildReceipt({ ledgers, txHash, validators, needed: net.validatorsNeeded });
if (!receipt) throw new Error('No small enough signatures in these ledgers');

const hex = (b) => Buffer.from(b).toString('hex');
const out = new URL('../contracts/postmark/fixtures/', import.meta.url);
fs.writeFileSync(
  new URL('payment.json', out),
  JSON.stringify(
    {
      network_id: hex(hash(net.passphrase)),
      validators: validators.map(hex),
      needed: net.validatorsNeeded,
      token: Asset.native().contractId(net.passphrase),
      to,
      tx: txHash,
      ledger: Number(ledger),
      outcome: hex(receipt.outcome),
      results: hex(receipt.results),
      index: receipt.index,
      headers: receipt.headers.map(hex),
      vouches: receipt.vouches.map((v) => ({
        validator: hex(v.validator),
        signature: hex(v.signature),
        close_time: Number(v.closeTime),
        close_time_ms: Number(v.closeTimeMs),
        tx_set: hex(v.txSet),
      })),
    },
    null,
    1,
  ),
);
fs.writeFileSync(
  new URL('ledgers.json', out),
  JSON.stringify(ledgers.map((l) => ({ header: hex(l.header), results: hex(readResults(l)) })), null, 1),
);
