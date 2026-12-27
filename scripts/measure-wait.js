// How many ledgers must close before a payment's receipt is ready? Answers it
// for every one of the last ledgers, as if a payment had been made in each.
// Usage: npm run measure   (or: npm run measure -- 200, for fewer ledgers)
import fs from 'node:fs';
import { Chain } from '../lib/chain.js';
import { LOOK_AHEAD, MAX_RECEIPT_BYTES, pickVouches, readLedger, readResults } from '../lib/receipt.js';

const HEADER_BYTES = 460;
const PAGE = 20;
const AT_ONCE = 4;

const network = JSON.parse(fs.readFileSync(new URL('../networks/testnet.json', import.meta.url)));
const chain = new Chain(network);
const trusted = new Set(chain.validators.map((v) => Buffer.from(v).toString('hex')));
const wanted = Number(process.argv[2] ?? 800);

const { sequence: newest } = await chain.server.getLatestLedger();
const first = newest - wanted - LOOK_AHEAD;
const starts = [];
for (let at = first; at < newest; at += PAGE) starts.push(at);
const ledgers = [];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let at = starts.shift(); at; at = starts.shift()) {
      for (const entry of await chain.ledgers(at, PAGE)) {
        const { header, vouch, transactions } = readLedger(entry);
        ledgers[entry.sequence - first] = { header, vouch, results: readResults({ transactions }).length };
      }
    }
  }),
);

function wait(start) {
  for (let later = 1; later <= LOOK_AHEAD; later += 1) {
    const room = MAX_RECEIPT_BYTES - ledgers[start].results - (later + 1) * HEADER_BYTES;
    const next = ledgers.slice(start + 1, start + 1 + later);
    if (pickVouches(next, trusted, network.validatorsNeeded, room)) return later;
  }
  return Infinity;
}
const waits = Array.from({ length: wanted }, (_, i) => wait(i)).sort((a, b) => a - b);
const at = (part) => waits[Math.min(wanted - 1, Math.floor(wanted * part))];
console.log(`Ledgers ${first} to ${first + wanted - 1}, ${new Date().toISOString()}`);
console.log(`Ready after: ${at(0.5)} ledgers in the middle case, ${at(0.99)} in 99% of cases, ${at(1)} at worst`);
