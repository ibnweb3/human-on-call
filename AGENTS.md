# Quickstart for judges and coding agents

| Task | Command |
|---|---|
| Run the app | `npm install && npm run dev`, then http://localhost:3000 |
| One real testnet call, no browser | `npm run demo` (about 90 seconds) |
| Server tests | `npm run test:server` |
| Contract tests | `npm run test:contract` (needs Rust) |
| Start over with new accounts and a new contract | delete `.env`, then `npm run dev` |

Do not run `npm run demo` while the app is in a call. They share one relayer account.

## Where things are

- `contracts/escrow/src/lib.rs`: the contract. `test.rs` has its 17 tests.
- `server/call-desk.js`: call state and who can do what. No network code, so it is tested offline.
- `server/stellar.js`: reads, auth-entry signing and sending. The relayer pays fees.
- `server/x402-escalation.js`: the paid endpoint and the demo bot.
- `server/setup.js`: creates accounts, USDC and the contract. Safe to run twice.
- `web/js/`: `app.js` draws the screens, `webrtc.js` is the audio, `photo.js` shrinks photos, `stellar-client.js` talks to the server.

Views: `/` shows both sides, `/#customer`, `/#expert` and `/#company` show one.

## Rebuild the contract

Needs Rust with the `wasm32v1-none` target and `stellar-cli` 30 or newer.

```bash
cd contracts/escrow
stellar contract build --optimize
cp target/wasm32v1-none/release/human_on_call_escrow.wasm human_on_call.wasm
```

`npm run dev` deploys `human_on_call.wasm` when `.env` has no `CONTRACT_ID`.

## Differences from a plain reading of the function list

- `end_call` takes `caller`, because a Soroban contract cannot ask "did either of these two sign?" without being told which one.
- `claim_timeout` needs no signature. The result is fixed by the ledger clock, and the money can only go to the expert and the treasury.
- `set_expert` is extra. Without a vetted list, a stolen agent key could pay any address up to the daily cap.

## Rules for changes

- Testnet only. Never put a mainnet key in `.env`, and never commit `.env`.
- Amounts are integers with 7 decimals in the contract and dollars in the server and UI. Convert only with `toUnits` and `toDollars`.
- Receipts must come from `get_call`, never from the browser's timer.
