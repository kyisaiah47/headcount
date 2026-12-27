// Records the raw ledgers around a real testnet payment for the JavaScript tests.
// Usage: node scripts/record-ledgers.js <trip number>
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Chain } from '../lib/chain.js';
import { Headcount } from '../lib/headcount.js';
import { Inbox } from '../lib/inbox.js';
import { buildReceipt, readLedger } from '../lib/receipt.js';

const network = JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url)));
const chain = new Chain(network);
const { payments } = await new Inbox(chain, new Headcount(chain).contract).since(Number(process.argv[2]), 0);
const [payment] = payments;

const kept = [];
let receipt;
while (!receipt) {
  const [next] = await chain.ledgers(payment.ledger + kept.length, 1);
  kept.push({ sequence: next.sequence, metadataXdr: next.metadataXdr });
  receipt = buildReceipt({
    ledgers: kept.map(readLedger),
    txHash: payment.hash,
    validators: chain.validators,
    needed: network.validatorsNeeded,
  });
}
const { hash, ledger, place, trip } = payment;
const file = { hash, ledger, place, trip, amount: String(payment.amount), ledgers: kept };
fs.writeFileSync(new URL('../test/fixtures/payment.json.gz', import.meta.url), gzipSync(JSON.stringify(file)));
console.log(`Kept ${kept.length} ledgers for payment ${hash}`);
