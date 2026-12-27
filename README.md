# Human on Call

Companies pay experts a monthly salary to be there when a customer gets stuck, and pay them just the same on days nobody does.
Human on Call replaces the waiting: your AI answers first, and brings in a vetted specialist by call or chat only when it can't help.
You pay the specialist in USDC on Stellar: by the second on a call, by the word they write in a chat.
The customer pays nothing and never sees a wallet, a gas fee or a popup.

![A live chat: the customer on a phone on the left, David on the right with 39 words sent and $1.95 earned](docs/img/live-chat.png)

## Add it to your site

```html
<script src="https://YOUR-SERVER/widget.js" data-name="Customer name" data-reference="Ticket id" async></script>
```

A chat button appears. Then:

1. Edit [company.json](company.json): your name, help answers, and the words that mean "get a person".
2. Connect your AI in `.env`: `AI_API_KEY` with a Groq key is enough. Any other OpenAI-compatible model or your own bot works too.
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

You play both sides under **Try it live**:

1. As the customer, ask the assistant something, or tell it "Take me to an expert". Choose **Call** or **Chat**.
2. As the expert, read the case and accept. $15 is locked on Stellar.
3. Write from both sides. In a chat, each word the expert sends adds $0.05. On a call, each second adds $0.03.
4. End it from either side. The expert's receipt links to the payment on Stellar Expert.
Then open http://localhost:3000/example.html to see the widget on a sample company page, with a ticket already on hold.

At http://localhost:3000/#company, set the assistant's daily cap to $10 and ask for David again. The contract refuses, and he is never called.

To hear the call, open http://localhost:3000/#customer and http://localhost:3000/#expert in two windows and allow the microphone in both. In one window the sound is off, because it would echo.

No browser? `npm run demo` makes one real 60-second call and one real chat, then checks every balance.

## Proof on Stellar Testnet

| What | Link |
|---|---|
| **Chat:** the AI pays $0.10 over x402 to page David | [a00452e8...](https://stellar.expert/explorer/testnet/tx/a00452e84820b61ddabdbcebb4518f6a5ad43c864fe40fd846506faad186a296) |
| `start_chat`: $15.00 deposit locked | [8c29cd21...](https://stellar.expert/explorer/testnet/tx/8c29cd21b8117df88950cea1cdabbb25582c70774fe3bde12fa1d5d034d1525b) |
| `end_chat`: 39 words, $1.95 to David, $13.05 back | [ebbcfb67...](https://stellar.expert/explorer/testnet/tx/ebbcfb670f6691cd26a34637c5ca62de3653a6981428135c1e0ba6961bb3ffeb) |
| **Call:** `start_call`, $15.00 deposit locked | [9ee6adf3...](https://stellar.expert/explorer/testnet/tx/9ee6adf37f5c8d87e9ec1103c867d9ef22054739413d9f138b0307e675385513) |
| `end_call`: 95 seconds, $2.85 to David, $12.15 back | [14f3ea6d...](https://stellar.expert/explorer/testnet/tx/14f3ea6d7ee571be27de6b1e35fa2175d6488026b32c59b98c79461c7b9feddf) |
| Contract | [CDG2QOLY...37E5NT](https://stellar.expert/explorer/testnet/contract/CDG2QOLY622PCXQKQ5VKLQJWHFYL6OOBOEPQFC4CFNV7OOOF7X37E5NT) |

## Live or mocked

| Live | Mocked |
|---|---|
| Widget on any website, with a private chat per visitor | The company, the customer and the ticket. Clearing the hold only updates this app |
| Handover to a call (WebRTC audio) or a chat, with photos | Matching: there is one specialist, David |
| Escrow for calls (per second, timed by the ledger clock) and chats (per word, count signed by both sides) | Without a bot or model connected, answers come from keyword matching, not an AI model |
| Payout and refund in one transaction | |
| Daily cap, rate limits and vetted list, enforced by the contract | |
| The AI's x402 payment, settled by the public x402.org facilitator | |

Amara, David and Sample Pay are a scenario, and the portraits are AI-generated.

## How the payment works

1. **Once:** the company approves the contract on the USDC token and gives its AI a daily cap.
2. **Handover:** the AI pays $0.10 over x402 to page the specialist. If x402 is down, the support desk's own budget covers the call and there is no paging fee.
3. **Accept:** the AI's key signs this one call and a relayer pays the network fee. The contract checks the cap and locks a $15 deposit, enough for 500 seconds or 300 words.
4. **Hang up a call:** the contract works out `max(minimum fee, seconds x rate)` from its own clock, pays the specialist and refunds the rest.
5. **End a chat:** a contract can't read the messages, so the company's AI and the specialist both sign the same word count. The contract pays `max(minimum fee, words x rate)` and refunds the rest. Neither side can change the count alone.
6. **If someone leaves:** it ends by itself about 20 seconds after either browser closes. If the server dies too, anyone can settle after the time limit. A chat settled that way pays only the minimum, because nobody signed a count.

## Limits

- One specialist, so one call or chat at a time. Others are told to try again.
- The amount grows on screen, but USDC moves in two transactions: the deposit and the settlement.
- The ledger clock moves in steps of about five seconds, so a call can be billed a few seconds past the click.
- Per-word pay can reward padding. The deposit caps a chat at 300 paid words, and the company can flag it. In this demo one server holds both signing keys, so the two signatures only protect the two sides once each holds its own.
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
