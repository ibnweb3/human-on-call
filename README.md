# Human on Call

A customer stuck on a problem support can't fix talks to a vetted specialist within seconds, and the company pays by the second in USDC on Stellar.
The company locks a small deposit, the specialist is paid for the exact time, and the rest comes back in the same transaction.
The customer pays nothing and never sees a wallet, a gas fee or a popup.

![A live call: Amara on her phone on the left, David's window on the right with his pay climbing](docs/img/live-call.png)

## Run it

You need Node 22 or newer. Nothing else.

```bash
npm install && npm run dev
```

The first run takes about a minute. It creates its own testnet accounts, swaps free test XLM for Circle's testnet USDC and deploys its own copy of the contract. Then open http://localhost:3000.

1. On the phone, click **Talk to a specialist**. On the right, click **Accept call**.
2. Chat, send the sample ID, and click **Approve Compliance Override**.
3. End the call from either side. David's receipt links to the transactions on Stellar Expert.
4. Under **Company balance and caps**, set the support desk's cap to $10 and call again. The contract refuses, and David's screen never rings.

To hear the call, open http://localhost:3000/#customer and http://localhost:3000/#expert in two windows and allow the microphone in both. In one window the sound is off, because it would echo.

No browser? `npm run demo` makes one real 60-second call and checks every balance.

## Proof on Stellar Testnet

| What | Link |
|---|---|
| Contract | [CA6SLSO3...LMFYUE](https://stellar.expert/explorer/testnet/contract/CA6SLSO3735NENNXSETYI3FTFPTW7ZOLB5TIA2F4HTVZSEJPSRLMFYUE) |
| `start_call`: $15.00 deposit locked | [fd9e2135...](https://stellar.expert/explorer/testnet/tx/fd9e2135176bfd05351994d212af0506bdc4e83632f7c7c52f402ff3af7bf0bf) |
| `end_call`: 95 seconds, $2.85 to David, $12.15 back | [1f8e04b8...](https://stellar.expert/explorer/testnet/tx/1f8e04b8a194ec608cffccd81ae50e9b6f04a4b5ede1a49a7f28e8b47586b489) |
| AI bot pays $0.10 over x402 to page David | [920f5c5b...](https://stellar.expert/explorer/testnet/tx/920f5c5b0ad65ba5b018b9700a9a0ec1b1de397767456d3bc1595ddd4b3c996b) |

## Live or mocked

| Live | Mocked |
|---|---|
| Per-second escrow, timed by the ledger clock | The customer and the ticket. Clearing the hold only updates this app |
| Payout and refund in one transaction | Matching: every call goes to David |
| Daily cap, rate limit and vetted list, enforced by the contract | The support bot's words are scripted, with no AI model behind them |
| Browser-to-browser audio (WebRTC) | Logins: any window can act as the customer or David |
| The bot's x402 payment, settled by the public x402.org facilitator | |

Chat and photos are live too, but kept in memory only and gone after the call is closed.

Amara and David are a scenario with AI-generated portraits, not real people.

## How it works

1. **Once:** the treasury approves the contract on the USDC token, and gives the support desk a daily cap.
2. **Accept:** The support desk's key signs this one call. A relayer pays the network fee. The contract checks the cap and pulls the deposit from the treasury.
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
