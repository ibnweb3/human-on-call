# Human on Call

Companies pay experts a monthly salary to be there when a customer gets stuck, and pay them just the same on days nobody does.
Human on Call replaces the waiting: your AI answers first, and brings in an expert by chat only when it can't help. If chat isn't enough, they can move to a call.
You agree an hourly rate, the work adds up on Stellar, and once a month you review it and pay for just that.
The customer pays nothing and never sees a wallet, a gas fee or a popup.

**Try it now, with nothing to install: https://human-on-call.ibnweb3lab.workers.dev**

![A live chat: the customer on a phone on the left, David on the right with the words he sent and what they earned](docs/img/live-chat.png)

## One case, from first message to payment

On 27 December 2026 we added the live widget to a separate test shop, Kola Shoes, and ran one case through it. A customer's order never came. The AI couldn't help, so Bisi, the shop's expert, chatted, called, and was paid **$1.20** for 28 words and 30 seconds.

| ![The customer's side: the widget on the shop's own page, during the call](docs/img/run-call.png) | ![The founder's side: the case, the conversation, and the $1.20 paid](docs/img/run-paid.png) |
|---|---|
| The customer, on the shop's page | The founder, after paying |

Every step is a transaction anyone can check:

| Step | Contract call | Transaction |
|---|---|---|
| Bisi accepts $60 an hour | `accept_rate` | [d6163138...5216ff](https://stellar.expert/explorer/testnet/tx/d616313847d5c5259537e0283dde6c57099920541b7329b9414038475a5216ff) |
| The AI can't help, so it pays Bisi $0.10 over x402 to read the case | `transfer` | [34deb0f5...b92d5b](https://stellar.expert/explorer/testnet/tx/34deb0f52659f0cb03ed1eb4ed2813124ba2ad39ae9685c6f2c4ef0093b92d5b) |
| Bisi accepts the chat: $2.50 locked, the limit for this problem | `start_chat` | [5417e811...50a380](https://stellar.expert/explorer/testnet/tx/5417e811348d31f47b56a80ddc16cb3b3fbf6fe9418489538b7bdf6c4150a380) |
| Chat ends at 28 words: $0.70 earned, $1.80 back to the company | `end_chat` | [6e988aee...c89ae2](https://stellar.expert/explorer/testnet/tx/6e988aeef526133ca0c806fc64424761fc6cd938966351acc534ec9e65c89ae2) |
| Both agree to a call: $4.00 locked | `start_call` | [3de03972...70dc64](https://stellar.expert/explorer/testnet/tx/3de039724c74aad1561892b8a3307f3c08ec2bff3d8036683acd9b254170dc64) |
| Call ends at 30 seconds: $0.50 earned, $3.50 back to the company | `end_call` | [b750dcd1...8864d6](https://stellar.expert/explorer/testnet/tx/b750dcd1348c0a6b1242deffff565c1485d6d6c8367b221da04980b2ac8864d6) |
| **The founder approves: $1.20 paid to Bisi in one transfer** | `approve` | [5680fd13...27e9c9](https://stellar.expert/explorer/testnet/tx/5680fd13776b3509e3e2fc80c6a73363709a73735956937d02a526d38a27e9c9) |

From first lock to payment took 50 seconds. See [Bisi's account](https://stellar.expert/explorer/testnet/account/GDVPTE3UWDXHICP6Z345HNNGGU75ZJWRJPN7TXWP5GF5PY5Q5XKY5YD6) and [the contract](https://stellar.expert/explorer/testnet/contract/CDKFZHUAPWJVNOMAEU3EJLCE4YZKHT5HK73LVNFJTD2D2UO36LZF55UQ), or [the full transaction IDs](docs/test-run.md).

This was our own test: a script played all three people, the call carried a test sound, and the money is testnet USDC. The website, the contract and the payments are the real ones you get when you try it.

## How the month works

![The founder's page: each case with the customer's words, the expert's note, the cost, and one button to approve and pay](docs/img/review.png)

1. **You set the rate.** $50 an hour or $1,000, it's between you and your expert. It starts when they accept it, and a change never touches a case already open.
2. **Earnings add up.** Each finished case goes on the expert's balance, locked in the contract so they know it's there.
3. **You review and approve.** Read each conversation, hold anything that looks wrong with a reason, and pay the rest in one transaction.
4. **Nobody gets stuck.** If a month isn't reviewed seven days after it ends, the expert can collect it. You can't take money back without their agreement.

## Every case shows you what to fix

The questions your AI can't answer are the ones your product should. The same page groups cases by problem, with how often each comes up, what it costs, what customers said and the expert's note on the cause.

![What to fix: problems by how often they come up, with customers' words next to the expert's note](docs/img/what-to-fix.png)

## Add it to any site

![The setup page: the company's answers and problems on the left, the line to paste and "Connected" on the right](docs/img/setup.png)

Open [Add it to your site](https://human-on-call.ibnweb3lab.workers.dev/#setup). There are no files to edit:

1. **Say what you do.** Your company name, the questions the AI can answer, the problems that need a person with a limit for each, and who your expert is.
2. **Paste one line** before `</body>`. The page has notes for WordPress, Shopify, Wix, Webflow, Squarespace and React.

   ```html
   <script src="https://human-on-call.ibnweb3lab.workers.dev/widget.js?c=YOUR-ID" async></script>
   ```
3. **Open your site.** The setup page turns green and names the site it's connected to.
4. **Send your expert their private link.** Customers reach them there.

Change an answer, a limit or the button later and your site follows. The line stays the same.

Already have an AI chat on your page? Keep it, and hand over from your own code:

```js
HumanOnCall.handoff({ reason: 'Refund over the limit', messages: [{ from: 'customer', text: 'I want a refund' }] });
```

More in [docs/integrate.md](docs/integrate.md).

## Why an expert can't drag it out

- **A limit for each kind of problem.** The AI sorts the problem before anyone is paged. At $100 an hour, a transfer on hold can cost at most $4.17 by chat and $6.67 by call. Only that much is locked, so the contract can't pay more.
- **Chat first.** Every case starts as a chat. A call can start only after both sides have written, and only if both agree.
- **The customer decides if it was solved.** A "no" is flagged on Stellar, and the company sees it before it pays.
- **Writing nothing earns nothing.** There is no minimum fee.

## Try it

Open https://human-on-call.ibnweb3lab.workers.dev. No account, no wallet. Or run it on your computer with Node 22 or newer:

```bash
npm install && npm run dev
```

The first run takes about a minute. It creates its own testnet accounts, swaps free test XLM for Circle's testnet USDC and deploys its own copy of the contract. Then open http://localhost:3000.

You play both sides under **Try it live**:

1. As the customer, pick a problem such as "My transfer is stuck", then **Chat with David**.
2. As the expert, read the problem and accept. The most it can pay is locked on Stellar.
3. Write from both sides, following **What to do**. The amount grows with each word the expert sends.
4. If chat isn't enough, either side can ask for a call. Once the other agrees, it grows by the second.
5. End it, say as the customer if it was solved, and as the expert what caused it.
6. Now be the founder: open **Founder's page**, read the case and press **Approve and pay**. To change the rate, use **Settings**, then accept it as the expert.

In the demo you can approve at any time, without waiting for the month to end.

To try it on a site of your own, use **Add it to your site**. Or open http://localhost:3000/example.html to see the widget on a sample company page, with a ticket already on hold.

In **Settings**, set the assistant's daily cap to $1 and ask for David again. The contract refuses, and he is never called.

To hear the call, open http://localhost:3000/#customer and http://localhost:3000/#expert in two windows and allow the microphone in both. In one window the sound is off, because it would echo.

No browser? `npm run demo` makes one real chat and one real call, approves both in one payment, then checks every balance.

## Live or mocked

| Live | Mocked |
|---|---|
| Setup page and widget for any website. Each company has its own answers, expert, payments and private links | The company, the customer and the ticket. The one-click fixes, such as releasing a transfer, only update this app |
| Chat with photos, which can become a voice call (WebRTC) | Matching: each company has one expert |
| Escrow for calls (per second, timed by the ledger clock) and chats (per word, count signed by both sides) | Without a bot or model connected, answers come from keyword matching, not an AI model |
| Rate agreement signed by both sides, and one monthly payment for many cases | |
| Hold, give back, and collect after the review time | |
| Daily cap and agreed rate, enforced by the contract | |
| The AI's x402 payment, settled by the public x402.org facilitator | |

Amara, David, Sample Pay, Bisi and Kola Shoes are made up, and the portraits are AI-generated.

## How the payment works

1. **Once:** the company approves the contract on the USDC token and gives its AI a daily cap. It offers a rate, and the expert signs that exact amount.
2. **Handover:** the AI pays $0.10 over x402 to page the specialist. If x402 is down, the support desk's own budget covers the call and there is no paging fee.
3. **Accept:** the AI's key signs this one call and a relayer pays the network fee. The contract checks the cap and the agreed rate, then locks the most that kind of problem can cost.
4. **Move to a call:** if both agree, the chat is settled, then the call gets its own deposit and limit.
5. **Hang up a call:** the contract works out `seconds x hourly rate / 3600` from its own clock, adds it to the expert's balance and refunds the rest.
6. **End a chat:** a contract can't read the messages, so the company's AI and the expert both sign the same word count. The contract adds `words x hourly rate / 2400` (40 typed words a minute) and refunds the rest.
7. **If someone leaves:** it ends by itself about 20 seconds after either browser closes. If the server dies too, anyone can settle after the time limit. A chat settled that way pays nothing, because nobody signed a count.
8. **Pay day:** `approve` pays up to 20 calls and chats in one transfer. `hold` keeps one back. `give_back` returns a held one, if the expert agrees. `collect` works only after the seven days.

## Limits

- Each company has one expert, so one call or chat at a time. Others are told to try again.
- The amount grows on screen, but USDC moves when a case starts, when it ends and when it's approved.
- The ledger clock moves in steps of about five seconds, so a call can be billed a few seconds past the click.
- If a held case is never agreed, its money stays locked. There is no outside judge.
- An expert can still pad a chat or call up to its limit. The limit and the customer's answer make that costly to hide, not impossible.
- The per-problem limits are set by the server when it locks the deposit. The contract enforces the deposit, the agreed rate and the daily cap.
- In this demo one server holds every signing key, so the signatures only protect the two sides once each holds its own.
- There are no accounts yet. Whoever has a private link can use that page, and a lost link can't be replaced.
- All companies share one test treasury and one contract. Each has its own expert account, AI wallet and daily cap.
- `data-name` and `data-reference` come from the page, so treat them as labels, not proof of who someone is.
- Conversations that reach an expert are saved on the server for the review, without photos. The customer is told. Nothing deletes them yet. Demo keys sit in `.env` and in the saved data.
- Problems are grouped by the kinds you list on the setup page. The page doesn't read the chats for you.
- A "no" from the customer records the case on chain for review. The company can then hold that case before paying.
- The live site runs in one place on Cloudflare's free plan. That suits a demo, not heavy traffic.
- Audio uses a public STUN server only, so some strict company networks will block it.
- Testnet only. The contract has not been audited.

## Tests

`npm run test:server` needs only Node. `npm run test:contract` needs Rust. To rebuild the contract, see [AGENTS.md](AGENTS.md).

## License

MIT
