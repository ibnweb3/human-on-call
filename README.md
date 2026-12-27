# Human on Call

Companies pay experts a monthly salary to be there when a customer gets stuck, and pay them just the same on days nobody does.
Human on Call replaces the waiting: your AI answers first, and brings in a vetted specialist by chat only when it can't help. If chat isn't enough, they can move to a call.
You pay the specialist in USDC on Stellar: by the second on a call, by the word they write in a chat.
The customer pays nothing and never sees a wallet, a gas fee or a popup.

![A live chat: the customer on a phone on the left, David on the right with 37 words sent and $1.85 earned](docs/img/live-chat.png)

## Add it to your site

```html
<script src="https://YOUR-SERVER/widget.js" data-name="Customer name" data-reference="Ticket id" async></script>
```

A chat button appears. Then:

1. Edit [company.json](company.json): your name, help answers, and the kinds of problem that need a person, each with its steps and pay limit.
2. Connect your AI in `.env`: `AI_API_KEY` with a Groq key is enough. Any other OpenAI-compatible model or your own bot works too.
3. Your specialist keeps `https://YOUR-SERVER/#expert` open.

Already have an AI chat on your page? Keep it, and hand over from your own code:

```js
HumanOnCall.handoff({ reason: 'Refund over the limit', messages: [{ from: 'customer', text: 'I want a refund' }] });
```

More in [docs/integrate.md](docs/integrate.md).

## Why an expert can't drag it out

- **A limit for each kind of problem.** The AI sorts the problem before anyone is paged. A transfer on hold can pay at most $5.00 by chat and $7.20 by call. Only that much is locked, so the contract can't pay more.
- **Chat first.** Every case starts as a chat. A call can start only after both sides have written, and only if both agree. The chat is settled first, and the call doesn't charge the $1.50 minimum again.
- **The customer decides if it was solved.** A "no" is flagged on Stellar for the company to review.
- **The company sees the pattern.** Its page shows each limit next to what that problem usually costs.

## Try it

You need Node 22 or newer. Nothing else.

```bash
npm install && npm run dev
```

The first run takes about a minute. It creates its own testnet accounts, swaps free test XLM for Circle's testnet USDC and deploys its own copy of the contract. Then open http://localhost:3000.

You play both sides under **Try it live**:

1. As the customer, pick a problem such as "My transfer is stuck", then **Chat with David**.
2. As the expert, read the problem and accept. The most it can pay is locked on Stellar.
3. Write from both sides, following **What to do**. Each word the expert sends adds $0.05, after the $1.50 minimum.
4. If chat isn't enough, either side can ask for a call. Once the other agrees, each second adds $0.03.
5. End it, then say as the customer if it was solved. The expert's receipt links to the payments on Stellar Expert.

Then open http://localhost:3000/example.html to see the widget on a sample company page, with a ticket already on hold.

At http://localhost:3000/#company, set the assistant's daily cap to $1 and ask for David again. The contract refuses, and he is never called.

To hear the call, open http://localhost:3000/#customer and http://localhost:3000/#expert in two windows and allow the microphone in both. In one window the sound is off, because it would echo.

No browser? `npm run demo` makes one real 60-second call and one real chat, then checks every balance.

## Proof on Stellar Testnet

| What | Link |
|---|---|
| **Chat:** the AI pays $0.10 over x402 to page David | [e9d8df5b...](https://stellar.expert/explorer/testnet/tx/e9d8df5b2fa89d6ac03c3273a501693cab2bdf071d782c157c48db4a11443291) |
| `start_chat`: $5.00 deposit locked, the limit for a transfer on hold | [e12a52c3...](https://stellar.expert/explorer/testnet/tx/e12a52c335f62317953a67ae45ff354cebeda2c62b2721bc5c90d5d3e517adb1) |
| `end_chat`: 37 words, $1.85 to David, $3.15 back | [bf1fca8b...](https://stellar.expert/explorer/testnet/tx/bf1fca8bc7c8bae789d27ec8635eb73de8829aab484afbb5831a363b37d485eb) |
| **The same case moves to a call:** `start_call`, $7.20 locked | [cfa99136...](https://stellar.expert/explorer/testnet/tx/cfa991368ece2cce62f9ee546bfb30b5cac1053b96b21d90d95ddf30fd2c5e47) |
| `end_call`: 15 seconds, $0.45 to David, $6.75 back | [44d4e962...](https://stellar.expert/explorer/testnet/tx/44d4e962d85faa642b0a0ea720c87eb23b181973289717e03bc79d424c996337) |
| Contract | [CDG2QOLY...37E5NT](https://stellar.expert/explorer/testnet/contract/CDG2QOLY622PCXQKQ5VKLQJWHFYL6OOBOEPQFC4CFNV7OOOF7X37E5NT) |

## Live or mocked

| Live | Mocked |
|---|---|
| Widget on any website, with a private chat per visitor | The company, the customer and the ticket. The one-click fixes, such as releasing a transfer, only update this app |
| Chat with photos, which can become a voice call (WebRTC) | Matching: there is one specialist, David |
| Escrow for calls (per second, timed by the ledger clock) and chats (per word, count signed by both sides) | Without a bot or model connected, answers come from keyword matching, not an AI model |
| Payout and refund in one transaction | |
| Daily cap, rate limits and vetted list, enforced by the contract | |
| The AI's x402 payment, settled by the public x402.org facilitator | |

Amara, David and Sample Pay are a scenario, and the portraits are AI-generated.

## How the payment works

1. **Once:** the company approves the contract on the USDC token and gives its AI a daily cap.
2. **Handover:** the AI pays $0.10 over x402 to page the specialist. If x402 is down, the support desk's own budget covers the call and there is no paging fee.
3. **Accept:** the AI's key signs this one call and a relayer pays the network fee. The contract checks the cap and locks the most that kind of problem can cost.
4. **Move to a call:** if both agree, the chat is settled, then the call gets its own deposit and limit.
5. **Hang up a call:** the contract works out `max(minimum fee, seconds x rate)` from its own clock, pays the specialist and refunds the rest.
6. **End a chat:** a contract can't read the messages, so the company's AI and the specialist both sign the same word count. The contract pays `max(minimum fee, words x rate)` and refunds the rest. Neither side can change the count alone.
7. **If someone leaves:** it ends by itself about 20 seconds after either browser closes. If the server dies too, anyone can settle after the time limit. A chat settled that way pays only the minimum, because nobody signed a count.

## Limits

- One specialist, so one call or chat at a time. Others are told to try again.
- The amount grows on screen, but USDC moves in two transactions: the deposit and the settlement.
- The ledger clock moves in steps of about five seconds, so a call can be billed a few seconds past the click.
- The $1.50 minimum is paid once the expert accepts, even if they write nothing. The customer can flag it.
- An expert can still pad a chat or call up to its limit. The limit and the customer's answer make that costly to hide, not impossible.
- The per-problem limits are set by the server when it locks the deposit. The contract enforces the deposit, the rates and the daily cap.
- In this demo one server holds both signing keys, so the two signatures only protect the two sides once each holds its own.
- Set `STAFF_KEY` and `ALLOWED_SITES` before putting it online. Without them, anyone can open the specialist's page.
- `data-name` and `data-reference` come from the page, so treat them as labels, not proof of who someone is.
- Chats live in memory and are lost when the server restarts. Demo keys sit in `.env`.
- A "no" from the customer records the case on chain for review. It does not claw money back.
- Audio uses a public STUN server only, so some strict company networks will block it.
- Testnet only. The contract has not been audited.

## Tests

`npm run test:server` needs only Node. `npm run test:contract` needs Rust. To rebuild the contract, see [AGENTS.md](AGENTS.md).

## License

MIT
