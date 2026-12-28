# Quickstart for judges and coding agents

| Task | Command |
|---|---|
| Run the app | `npm install && npm run dev`, then http://localhost:3000 |
| One real testnet chat, call and approval, no browser | `npm run demo` (about 90 seconds) |
| Try it in Cloudflare's runtime | `npm run online:try`, then http://localhost:8787 |
| Put it online (Cloudflare, free plan) | `npm run online`. See [docs/integrate.md](docs/integrate.md) |
| Server tests | `npm run test:server` |
| Contract tests | `npm run test:contract` (needs Rust) |
| Start over with new accounts and a new contract | delete `.env`, then `npm run dev` |

## Where things are

- `contracts/escrow/src/lib.rs`: the contract. `test.rs` has its 26 tests.
- `server/app.js`: the app, without knowing where it runs. `server/index.js` runs it with Node, `cloudflare/worker.js` on Cloudflare.
- `server/files.js`: saved data. Files on a computer, Durable Object storage on Cloudflare.
- `server/space.js`: one company: settings, chats, team, payments, private links. `spaces.js` finds it by ID.
- `server/seat.js`: one expert: their own Stellar account, rate, pay and current case. `pickSeat` decides who gets a case.
- `server/company.js`: turns the setup form into settings. `company.json` is only the sample company.
- `server/kits.js`: keeps testnet accounts ready, so a new company doesn't wait for its expert and AI wallet.
- `server/call-desk.js`: call state and who can do what. No network code, so it is tested offline.
- `server/stellar.js`: reads, auth-entry signing and sending. The relayer pays fees.
- `server/assistant.js`: the AI that answers first (your bot, a model, Cloudflare’s model, or keyword matching).
- `web/js/words.js`: what counts as a paid word. The server bills with it and the screen shows it.
- `web/js/pay.js`: the price of a case. The same rule as `price` in the contract.
- `server/history.js`: finished cases with their conversation, for the founder's page.
- `server/chats.js`: one private chat per visitor, and the handover ticket.
- `server/x402-escalation.js`: the paid paging endpoint and the AI's wallet.
- `web/widget.js`: puts the customer chat on a website. `web/example.html` is a sample company page that uses it.
- `server/setup.js`: creates accounts, USDC and the contract. Safe to run twice.
- `web/js/`: `app.js` draws the screens, `setup.js` is the steps for creating a company, `landing.js` is the lower home page, `webrtc.js` is the audio, `motion.js` animates what is new on screen, `photo.js` shrinks photos, `stellar-client.js` talks to the server.

Views: `/` shows both sides, `/#customer`, `/#expert`, `/#company` and `/#setup` show one. A private link adds `/ID/KEY`. `/widget` is the page inside the embed.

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
- `claim_timeout` and `collect` need no signature. The result is fixed by the ledger clock, and the money can only go to the expert and the treasury.
- `start_chat` and `end_chat` are extra. Chats are paid by the word, and both the agent and the expert must sign the count.
- `offer_rate` and `accept_rate` replace a rate chosen per call. A stolen agent key can't pay an unknown address or change the price.
- `approve`, `hold`, `give_back` and `collect` are extra. Settling a case only adds to the expert's balance.

## Rules for changes

- Testnet only. Never put a mainnet key in `.env`, and never commit `.env`.
- Amounts are integers with 7 decimals in the contract and dollars in the server and UI. Convert only with `toUnits` and `toDollars`.
- Internal ticket facts and other visitors' calls must never reach a visitor's browser. See `visitorView` in `server/space.js`.
- Every case starts as a chat. A call needs both sides to have written and to agree. See `offerCall` and `answerCall` in `server/call-desk.js`.
- Each company has an owner key (setup and pay), and each expert has a key for their own inbox. An expert must never see another expert's cases or pay. An expert must never be able to approve pay. See `forOwner` in `server/space.js`.
- Nothing may cross from one company's space to another.
- Visitors never see the rate or what an expert earned.
- Pay limits come from the company's own `cases`, never from the bot, the page or the expert.
- Receipts must come from `get_call`, never from the browser's timer.
