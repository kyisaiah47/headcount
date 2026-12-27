# Headcount

**A group trip pot on Stellar that knows by itself who paid.**

![The coach, half full, with name tags for the families who still owe](docs/boarding.jpg)

[Play it](https://kyisaiah47.dev/hackathons/headcount/) (real testnet transactions, no wallet needed) · [Watch the film](https://youtu.be/FQ3vBNjqDYc) (76 seconds)

A school trip costs 20 XLM a child, and the coach goes once the pot holds enough for the places it needs. Every family gets its own payment address. Each payment is counted for the right child, by the contract, with no server to trust.

## The problem

One person collects the money for a trip and keeps the list of who paid. The list goes wrong, or the money does. In 2022 a San Diego travel agent was [charged with taking more than $415,000](https://timesofsandiego.com/crime/2022/12/06/san-diego-travel-agent-charged-with-embezzling-funds-for-canceled-school-trips/) from cancelled trips at nine schools, and pleaded not guilty.

A smart contract could hold the pot, but **a Stellar contract is not told when money arrives.** It can read its balance. It cannot see who sent a payment, or which payment address they used. Protocol 30's payment addresses (`W…`) put a number on every payment, but that number is only in the payment's event, and contracts can't read events. So apps run a server that watches the events and tells the contract who paid, and everyone trusts that server. Two real examples: [Equillar](https://dev.to/icolomina/how-equillar-uses-stellar-muxed-accounts-4fhi) runs "a periodic process" that searches for incoming payments and matches each to a list, and [Cards402](https://github.com/CTX-com/Cards402) has a "backend watcher".

Headcount removes the server.

## How it works

1. **One address each.** Trip 14, place 2 has its own `W…` address. Any ordinary token transfer to it lands in the same pot.
2. **The network keeps a record.** The payment's event is part of the ledger's result hash, and validators sign ledgers built on top of it.
3. **Anyone hands in the receipt.** It holds the event, the ledger's results, the ledger headers that follow, and transaction sets signed by two different validators. The contract checks every link, down to the one payment.

```mermaid
flowchart LR
  A[Payment event] -->|hashed in| B[Ledger results]
  B -->|hashed in| C[Ledger header]
  C -->|named by| D[Later headers]
  D -->|named by| E[Transaction sets]
  E -->|signed by| F[2 of 3 validators]
```

Change one digit and a hash no longer matches. In the app you can try: open a child who has paid and press **Cheat**.

### Ways to cheat, and the test that refuses each

The contract tests start from a payment recorded on testnet, then try to break it.

| Someone tries to | Refused in |
| --- | --- |
| Change the amount, the payer or the place | `any_change_to_the_events_is_caught` |
| Point the receipt at a different transaction | `pointing_at_another_transaction_is_caught` |
| Leave out a ledger header | `a_gap_in_the_headers_is_caught` |
| Use one validator's signature twice | `one_validator_is_not_enough_even_twice` |
| Sign with a key that isn't a listed validator | `a_stranger_cannot_vouch` |
| Hide a fake payment inside another transaction's data | `a_hash_planted_in_an_offer_is_not_a_receipt` |
| Hand in the same receipt twice | `a_receipt_works_once` |
| Pay with a worthless token | `another_token_goes_back` |
| Claim money sent to a trip number before it exists | `money_sent_before_the_trip_started_goes_back` |
| Block a place with many tiny payments | `tiny_payments_cannot_block_a_place` |
| Spend one trip's money on another | `one_trip_cannot_spend_anothers_money` |
| Pay out with only one approval | `a_payout_needs_two_approvals` |

`no_coin_is_lost_or_made_up` makes 60 random runs of payments, payouts, refunds and call-offs, and checks after every step that the pot adds up to the last coin.

There are two contracts, so others can use the first without the second:

- **Postmark** proves that a token payment happened: who paid, which address, how much, and when. It holds no money and has no owner.
- **Headcount** is the pot. It counts part payments, sends back anything that isn't owed, pays only a payee fixed at the start, once as many agreed people approve as the plan says (two in the app), and returns each family's share if the trip is off.

## How to run

You need [Node](https://nodejs.org) 22.12 or newer.

```sh
git clone https://github.com/kyisaiah47/headcount.git && cd headcount && npm start
```

That installs what's needed and opens the app, which uses the contracts already on testnet. It makes its own test accounts.

To check the rest:

| Command | What it does | Needs |
| --- | --- | --- |
| `npm run test:js` | 30 unit tests, including a real recorded payment | Node |
| `cargo test` | 40 contract tests, including forged receipts | Rust |
| `npm run test:app` | Plays the app’s whole flow on testnet, without a browser, about 3 minutes | Node |
| `npm run rehearse` | Nine ways to pay, forged receipts, a payout, a call-off and refunds on testnet, about 2 minutes | Node |
| `npm run measure` | How long receipts take, measured on the last 800 ledgers, under a minute | Node |
| `npm run build:contracts` | Builds both contracts | Rust, [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30 |
| `npm run deploy` | Puts your own copy on testnet | the same |

The contract tests run without the network’s cost limits. The rehearsal runs under the real ones.

Rust comes from [rustup](https://rustup.rs); `rustup target add wasm32v1-none` adds the build target.

## On testnet

| | |
| --- | --- |
| Headcount | [`CBTHSO3HYYULL3DJ3A67HBGMYHAUMLT2F5US3UMCBTBK3QLLRMHK3LDU`](https://stellar.expert/explorer/testnet/contract/CBTHSO3HYYULL3DJ3A67HBGMYHAUMLT2F5US3UMCBTBK3QLLRMHK3LDU) |
| Postmark | [`CBTSMDXU7GQE5LNRY7SRFQZPRNQ2Q3TY7GGJRWVQIXSFUQ67EVUC5OBF`](https://stellar.expert/explorer/testnet/contract/CBTSMDXU7GQE5LNRY7SRFQZPRNQ2Q3TY7GGJRWVQIXSFUQ67EVUC5OBF) |
| A payment sent from the Stellar CLI | [`0a9a6242…`](https://stellar.expert/explorer/testnet/tx/0a9a6242aa8406842ee9b42df8c7177f7fb553285003b447f1a10840669ed517) |
| The contract counting that payment | [`86af53d6…`](https://stellar.expert/explorer/testnet/tx/86af53d6f66dda1a8ab96d5ca30e3828bbd2296cd8291cb6d17457a7520720a0) |

[docs/testnet-run.md](docs/testnet-run.md) lists one full rehearsal: every payment, refusal, payout and refund, with links.

To pay a family from your own testnet account, open a child in the app and choose **Copy a terminal command**.

## Who it is for

Groups that pool money and don't want one person holding both the cash and the list: school trips, clubs, family events. The first to use it would be groups that already hold stablecoins, since most schools collect by card today. The contract takes any Stellar token. The demo uses test XLM. A trip is only as honest as its token: one that charges fees or lies about transfers would upset that trip's own sums, so pick a known one.

Postmark is for developers. Any contract that takes deposits by payment address can call `check` instead of running a watcher: invoices, rent, exchange deposits.

## What it does not do

- **Not audited.** Testnet only, with free test money. Don't put real money in it.
- **The validator list is fixed.** Postmark trusts the three validators that run testnet and needs two of them. If they change, or testnet is reset, new contracts are needed. Mainnet would need a well-chosen list of its own.
- **Mainnet receipts may not fit.** A receipt must fit in one transaction (132 KB). `npm run measure` looks at the last 800 testnet ledgers. On December 27, 2026, a receipt was ready after 3 ledgers in the middle case, after 14 in 99% of cases, and after 19 at worst (about a minute and a half). Mainnet transaction sets can be far bigger, so it would need receipts sent in parts. That isn't built.
- **A check costs about 0.1 test XLM**, paid by whoever hands the receipt in.
- **Money goes back to the account that sent it.** An exchange may not credit a refund to the right customer.
- **`W…` addresses are new.** Many wallets can't send to them yet. The Stellar CLI can.
- **Someone has to hand the receipt in.** Until then a payment sits in the pot uncounted. The app does it for every payment it sees, and anyone else can too.
- **The families in the demo are invented**, and one page plays them all. That page makes everyone's test keys and keeps them in your browser. For a payout you can copy a link for each approver and open it on another phone, which then signs by itself. In real use each approver would bring their own wallet, which isn't built. Their payments are real test transactions.

## The code

```
contracts/postmark     checks receipts
contracts/headcount    the pot and its rules
crates/                the types the two share
lib/                   builds receipts and talks to the network, in browser or Node
app/                   the page
scripts/               run, deploy, rehearse
```

## Credits

Built in the last week of December 2026 for Stellar Hacks: Full Orbit. Code written with Claude Opus 5.6. Scene art and animation by GPT-6.3 Astra. Uses the [Stellar SDKs](https://github.com/stellar), [Preact](https://preactjs.com), [Vite](https://vite.dev), and the fonts Young Serif, Andika and Shantell Sans (SIL Open Font License). [MIT licence](LICENSE).
