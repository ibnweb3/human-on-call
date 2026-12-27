# Human on Call

Add one line to your website. Your AI answers customers first, and when it can't help, it brings in a vetted specialist by call or chat.
You pay the specialist by the second in USDC on Stellar, only while they are talking to your customer.
The customer pays nothing and never sees a wallet, a gas fee or a popup.

![A live call: Amara on her phone on the left, David's window on the right with his pay climbing](docs/img/live-call.png)

## Add it to your site

```html
<script src="https://YOUR-SERVER/widget.js" data-name="Customer name" data-reference="Ticket id" async></script>
```

A chat button appears. Then:

1. Edit [company.json](company.json): your name, help answers, and the words that mean "get a person".
2. Connect your AI in `.env`: `BOT_URL` for your own bot, or `AI_API_KEY`, `AI_BASE_URL` and `AI_MODEL` for any OpenAI-compatible model.
3. Your specialist keeps `https://YOUR-SERVER/#expert` open.

Already have an AI chat on your page? Keep it, and hand over from your own code:

```js
HumanOnCall.handoff({ reason: 'Refund over the limit', messages: [{ from: 'customer', text: 'I want a refund' }] });
```

More in [docs/integrate.md](docs/integrate.md).

## Try it

You need Node 22 or newer. Nothing else.

```bash
npm install && npm run dev
```

The first run takes about a minute. It creates its own testnet accounts, swaps free test XLM for Circle's testnet USDC and deploys its own copy of the contract. Then open http://localhost:3000.

1. On the phone, tap the suggested question. The assistant can't clear a hold, so it offers David. Choose **Call** or **Chat**.
2. On the right, click **Accept call**. The payment clock starts.
3. Send the sample ID, click **Approve Compliance Override**, and end the call from either side. David's receipt links to Stellar Expert.
4. Open http://localhost:3000/example.html to see the widget on a sample company page.
5. At http://localhost:3000/#company, set the assistant's daily cap to $10 and ask for David again. The contract refuses, and he is never called.

To hear the call, open http://localhost:3000/#customer and http://localhost:3000/#expert in two windows and allow the microphone in both. In one window the sound is off, because it would echo.

No browser? `npm run demo` makes one real 60-second call and checks every balance.

## Proof on Stellar Testnet

One call, start to finish:

| What | Link |
|---|---|
| The AI pays $0.10 over x402 to page David | [f216325c...](https://stellar.expert/explorer/testnet/tx/f216325ca01fd53cacc86d603632dae451871979efc4bdb947178ef5f6975352) |
| `start_call`: $15.00 deposit locked | [3334b1e0...](https://stellar.expert/explorer/testnet/tx/3334b1e0fd4154f5e4b87d48dd179dc89f5b696456a2bfc4652cae926cd33baa) |
| `end_call`: 65 seconds, $1.95 to David, $13.05 back | [031a08bb...](https://stellar.expert/explorer/testnet/tx/031a08bb531a468ea3237fddcf8489c598924a4fb526ec39e829409e826fee89) |
| Contract | [CA6SLSO3...LMFYUE](https://stellar.expert/explorer/testnet/contract/CA6SLSO3735NENNXSETYI3FTFPTW7ZOLB5TIA2F4HTVZSEJPSRLMFYUE) |

## Live or mocked

| Live | Mocked |
|---|---|
| Widget on any website, with a private chat per visitor | The company, the customer and the ticket. Clearing the hold only updates this app |
| Handover to a call (WebRTC audio) or a chat, with photos | Matching: there is one specialist, David |
| Per-second escrow, timed by the ledger clock | Without a bot or model connected, answers come from keyword matching, not an AI model |
| Payout and refund in one transaction | |
| Daily cap, rate limit and vetted list, enforced by the contract | |
| The AI's x402 payment, settled by the public x402.org facilitator | |

Amara, David and Sample Pay are a scenario, and the portraits are AI-generated.

## How the payment works

1. **Once:** the company approves the contract on the USDC token and gives its AI a daily cap.
2. **Handover:** the AI pays $0.10 over x402 to page the specialist. If x402 is down, the support desk's own budget covers the call and there is no paging fee.
3. **Accept:** the AI's key signs this one call and a relayer pays the network fee. The contract checks the cap and locks a $15 deposit, enough for 500 seconds.
4. **Hang up:** the contract works out `max(minimum fee, seconds x rate)`, pays the specialist and refunds the rest.
5. **If someone leaves:** the call ends by itself about 20 seconds after either browser closes. If the server dies too, anyone can settle the call after its time limit.

## Limits

- One specialist, so one call or chat at a time. Others are told to try again.
- The amount grows by the second on screen, but USDC moves in two transactions: the deposit and the settlement.
- The ledger clock moves in steps of about five seconds, so a call can be billed a few seconds past the click.
- Set `STAFF_KEY` and `ALLOWED_SITES` before putting it online. Without them, anyone can open the specialist's page.
- `data-name` and `data-reference` come from the page, so treat them as labels, not proof of who someone is.
- Chats live in memory and are lost when the server restarts. Demo keys sit in `.env`.
- Flagging a call records it on chain for review. It does not claw money back.
- Audio uses a public STUN server only, so some strict company networks will block it.
- Testnet only. The contract has not been audited.

## Tests

`npm run test:server` needs only Node. `npm run test:contract` needs Rust. To rebuild the contract, see [AGENTS.md](AGENTS.md).

## License

MIT
