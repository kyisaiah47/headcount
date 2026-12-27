// Puts both contracts on testnet and writes their addresses to networks/testnet.json.
// Usage: npm run deploy   (build the contracts first: npm run build:contracts)
import fs from 'node:fs';
import { Address, Operation, hash } from '@stellar/stellar-sdk';
import { Chain } from '../lib/chain.js';
import { address, list, raw, struct, u32 } from '../lib/scval.js';

const file = new URL('../networks/testnet.json', import.meta.url);
const network = JSON.parse(fs.readFileSync(file));
const chain = new Chain(network);
const deployer = await chain.newFundedAccount(); // used once, then forgotten

async function deploy(name, ...constructorArgs) {
  const path = `../target/wasm32v1-none/release/${name}.wasm`;
  const wasm = fs.readFileSync(new URL(path, import.meta.url));
  await chain.send(deployer, Operation.uploadContractWasm({ wasm }));
  const created = await chain.send(
    deployer,
    Operation.createCustomContract({
      address: Address.fromString(deployer.publicKey()),
      wasmHash: hash(wasm),
      constructorArgs,
    }),
  );
  console.log(`${name}: ${created.value} (${created.hash})`);
  return created.value;
}

network.postmark = await deploy(
  'postmark',
  struct({ keys: list(chain.validators.map(raw)), needed: u32(network.validatorsNeeded) }),
);
network.headcount = await deploy('headcount', address(network.postmark));
fs.writeFileSync(file, `${JSON.stringify(network, null, 2)}\n`);
