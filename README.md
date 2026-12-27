# Human on Call

A support agent stuck on a hard call gets a vetted specialist in their ear within seconds, paid by the second in USDC on Stellar.
The company locks a small deposit, the specialist is paid for the exact time, and the rest comes back in the same transaction.
The agent never sees a wallet, a gas fee or a popup.

![Maya's desk during a live call: 12 seconds in, $1.50 to David, $7.50 going back to the treasury](docs/img/live-call.png)

## Run it

You need Node 22 or newer. Nothing else.

```bash
npm install && npm run dev
```

The first run takes about a minute. It creates its own testnet accounts, swaps free test XLM for Circle's testnet USDC and deploys its own copy of the contract. Then open http://localhost:3000.

1. Click **Escalate to compliance specialist** on Maya's desk.
2. Open http://localhost:3000/#david in a second window and click **Accept whisper call**. Allow the microphone in both.
3. End the call from either side. The receipt links to the transaction on Stellar Expert.
4. In **Treasury**, set Maya's cap to $5 and escalate again. The contract refuses, and David's screen never rings.

No browser? `npm run demo` makes one real 60-second call and checks every balance.

## Proof on Stellar Testnet

| What | Link |
|---|---|
| Contract | [CA6SLSO3...LMFYUE](https://stellar.expert/explorer/testnet/contract/CA6SLSO3735NENNXSETYI3FTFPTW7ZOLB5TIA2F4HTVZSEJPSRLMFYUE) |
| `start_call`: $9.00 deposit locked | [1d012f5c...](https://stellar.expert/explorer/testnet/tx/1d012f5c6cc958083d673c903acdeb7240aca7a7e44aa0dacd642d7feeaa63c9) |
| `end_call`: 70 seconds, $2.10 to David, $6.90 back | [10578626...](https://stellar.expert/explorer/testnet/tx/105786265162e60dfb1d88b0c991e968ee1f41e0d40982120c9485f088f54e1a) |
| AI bot pays $0.10 over x402 to page David | [57aaee2c...](https://stellar.expert/explorer/testnet/tx/57aaee2cfbaa1df02c036128abc9816f84ae3244ca901ac5f356ebcc0c92bf1f) |

## Live or mocked

| Live | Mocked |
|---|---|
| Per-second escrow, timed by the ledger clock | The customer, the ticket and its chat |
| Payout and refund in one transaction | Matching: every call goes to David |
| Daily cap, rate limit and vetted list, enforced by the contract | The bot's reply and confidence score are scripted, with no AI model behind them |
| Browser-to-browser audio (WebRTC) | Logins: any window can act as Maya or David |
| The bot's x402 payment, settled by the public x402.org facilitator | |

Maya, David and Tomás are a scenario, not real customers.

## How it works

1. **Once:** the treasury approves the contract on the USDC token, and gives Maya a daily cap.
2. **Accept:** Maya's key signs this one call. A relayer pays the network fee. The contract checks her cap and pulls the deposit from the treasury.
3. **Hang up:** the contract works out `max(minimum fee, seconds x rate)`, pays David and refunds the treasury.
4. **If both browsers crash:** once the time limit passes, anyone can settle the call. Money can only go to David and the treasury.

**AI to human:** the bot calls `POST /api/ai-escalate`, gets a `402 Payment Required`, pays $0.10 and David is paged. If he accepts, the same contract bills his time against the bot's own cap.

## Limits

- The ledger clock moves in steps of about five seconds, so a call can be billed a few seconds past the click.
- Demo keys sit on the server in `.env`. A real rollout needs logins and proper key storage.
- Flagging a call records it on chain for review. It does not claw money back.
- Audio uses a public STUN server only, so some strict company networks will block it.
- If a call is left open until its time limit, David is paid the full deposit.
- The contract has not been audited.

## Tests

`npm run test:server` needs only Node. `npm run test:contract` needs Rust. To rebuild the contract, see [AGENTS.md](AGENTS.md).

## License

MIT
