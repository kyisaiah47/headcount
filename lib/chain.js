// Talks to the network: sends transactions, waits for them, fetches receipts.
import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';
import { LOOK_AHEAD, buildReceipt, readLedger, validatorBytes } from './receipt.js';
import { address, i128 } from './scval.js';

/** The most we offer on top of the resource fee, in stroops. */
const MAX_BASE_FEE = String(BASE_FEE * 100);
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The contract said no. `code` is its error number. */
export class ContractError extends Error {
  constructor(code, details) {
    super(`The contract refused (error ${code})`);
    this.code = code;
    this.details = details;
  }
}

function refusal(details) {
  const found = /Error\(Contract, #(\d+)\)/.exec(details);
  return found ? new ContractError(Number(found[1]), details) : new Error(details);
}

export class Chain {
  constructor(network) {
    this.network = network;
    this.server = new rpc.Server(network.rpc);
    this.validators = network.validators.map(validatorBytes);
  }

  /** Makes a new account with free test money. */
  async newFundedAccount() {
    const keys = Keypair.random();
    await this.server.fundAddress(keys.publicKey());
    return keys;
  }

  async build(source, operations) {
    const account = await this.server.getAccount(source);
    const builder = new TransactionBuilder(account, {
      fee: MAX_BASE_FEE,
      networkPassphrase: this.network.passphrase,
    });
    operations.forEach((op) => builder.addOperation(op));
    return builder.setTimeout(60).build();
  }

  /** Sends operations and waits until they are in a ledger. */
  async send(keys, ...operations) {
    let tx = await this.build(keys.publicKey(), operations);
    if (operations.some(isContractOperation)) {
      const simulated = await this.server.simulateTransaction(tx);
      if (simulated.error) throw refusal(simulated.error);
      tx = rpc.assembleTransaction(tx, simulated).build();
    }
    tx.sign(keys);

    let sent = await this.server.sendTransaction(tx);
    for (let i = 0; sent.status === 'TRY_AGAIN_LATER' && i < 10; i += 1) {
      await sleep(2000);
      sent = await this.server.sendTransaction(tx);
    }
    if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
      throw new Error(`The network did not accept transaction ${sent.hash} (${sent.status})`);
    }
    const done = await this.server.pollTransaction(sent.hash, { attempts: 60 });
    if (done.status !== 'SUCCESS') throw new Error(`Transaction ${sent.hash}: ${done.status}`);
    const value = done.returnValue && scValToNative(done.returnValue);
    return { hash: sent.hash, ledger: done.ledger, value };
  }

  call(keys, contract, method, ...args) {
    return this.send(keys, new Contract(contract).call(method, ...args));
  }

  /** Asks a contract something without sending a transaction. */
  async read(contract, method, ...args) {
    const tx = new TransactionBuilder(new Account(NOBODY, '0'), {
      fee: BASE_FEE,
      networkPassphrase: this.network.passphrase,
    })
      .addOperation(new Contract(contract).call(method, ...args))
      .setTimeout(60)
      .build();
    const simulated = await this.server.simulateTransaction(tx);
    if (simulated.error) throw refusal(simulated.error);
    return scValToNative(simulated.result.retval);
  }

  /** An ordinary token transfer. `to` may be a payment address (W...). */
  pay(keys, token, to, amount) {
    return this.call(keys, token, 'transfer', address(keys.publicKey()), address(to), i128(amount));
  }

  balance(token, who) {
    return this.read(token, 'balance', address(who));
  }

  /** Creates many accounts in one transaction. `amount` is in whole XLM. */
  async openAccounts(keys, count, amount) {
    const opened = Array.from({ length: count }, () => Keypair.random());
    const operations = opened.map((k) =>
      Operation.createAccount({ destination: k.publicKey(), startingBalance: String(amount) }),
    );
    await this.send(keys, ...operations);
    return opened;
  }

  /**
   * Waits until enough validators have signed for a payment, then returns its
   * receipt. Usually takes two or three ledgers, about 15 seconds.
   */
  async receipt(txHash, ledger, { onLedger = () => {} } = {}) {
    const ledgers = [];
    while (ledgers.length <= LOOK_AHEAD) {
      const fresh = await this.ledgers(ledger + ledgers.length, LOOK_AHEAD + 1 - ledgers.length);
      for (const entry of fresh) {
        ledgers.push(readLedger(entry));
        onLedger(entry.sequence);
        const receipt = buildReceipt({
          ledgers,
          txHash,
          validators: this.validators,
          needed: this.network.validatorsNeeded,
        });
        if (receipt) return receipt;
      }
      if (!fresh.length) await sleep(1500);
    }
    throw new Error('The transaction sets after this payment were too big for one receipt');
  }

  /** Raw ledgers from `start`, or none if it has not closed yet. */
  async ledgers(start, limit) {
    const { sequence } = await this.server.getLatestLedger();
    if (sequence < start) return [];
    const reply = await fetch(this.network.rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getLedgers',
        params: { startLedger: start, pagination: { limit } },
      }),
    }).then((r) => r.json());
    if (reply.error) throw new Error(`Could not read ledger ${start}: ${reply.error.message}`);
    return reply.result.ledgers;
  }
}

const isContractOperation = (op) => {
  const type = op.body?.type ?? op.body?.switch?.().name;
  return type === 'invokeHostFunction';
};
