# For coding agents

- Run: `npm start` (add `-- --no-open` to stop it opening a browser). Node 22.12+.
- Test: `npm run test:js`, `cargo test`, then `npm run test:app` for the whole app on testnet.
- `npm run rehearse` and `test:app` send real testnet transactions and need no keys.
- Contracts share types through `crates/postmark-interface`. If an error or verdict number changes, change the words in `lib/headcount.js`; a test compares them.
- `lib/` runs in browsers and Node. Keep Node-only modules out of it.
- `networks/testnet.json` holds the contract IDs and trusted validators. `npm run deploy` rewrites the IDs.
- Unfinished and untrusted parts are listed in the README under "What it does not do".
