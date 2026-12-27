# Human on Call

Companies pay experts a monthly salary to be there when a customer gets stuck, and pay them just the same on days nobody does.
Human on Call replaces the waiting: your AI answers first, and brings in an expert by chat only when it can't help. If chat isn't enough, they can move to a call.
You agree an hourly rate, the work adds up on Stellar, and once a month you review it and pay for just that.
The customer pays nothing and never sees a wallet, a gas fee or a popup.

**Try it now, with nothing to install: https://human-on-call.ibnweb3lab.workers.dev**

![A live chat: the customer on a phone on the left, David on the right with the words he sent and what they earned](docs/img/live-chat.png)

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

## Proof on Stellar Testnet

| What | Link |
|---|---|
| Expert accepts $100 an hour (`accept_rate`) | [57c78a72...](https://stellar.expert/explorer/testnet/tx/57c78a7222d3bc7da34849d064d6e355661752ba6184e0642468c673c916fdf9) |
| The AI pays $0.10 over x402 to page David | [389ea44c...](https://stellar.expert/explorer/testnet/tx/389ea44cc5bc7c121e6d2a0cee2f182782c085743dd2c8f6867fc64ac1827505) |
| `start_chat`: $4.17 locked, the limit for a transfer on hold | [a88d9082...](https://stellar.expert/explorer/testnet/tx/a88d9082ce43b40174ad8a055d82ab1aa0a59098cc204af889e8d9317ddc51de) |
| `end_chat`: 37 words, $1.54 added to David's balance, the rest back | [1479f246...](https://stellar.expert/explorer/testnet/tx/1479f246c359fa0dba83598baad2a1ec32269ff0181a85f32012586207f4e218) |
| The same case moves to a call: `start_call`, $6.67 locked | [c0b6ad3d...](https://stellar.expert/explorer/testnet/tx/c0b6ad3de118c0f34b1ac74763312df59e8366b0c962de865f359ce716b451f1) |
| `end_call`: 10 seconds, $0.28 added to his balance, the rest back | [497f9118...](https://stellar.expert/explorer/testnet/tx/497f91181c3d070170d4375c17c8d41b8a1e0e7e1be6868206676f4308290756) |
| **The company approves the case: one payment of $1.82 to David** (`approve`) | [6de2be12...](https://stellar.expert/explorer/testnet/tx/6de2be12281a7975748386c236d802f7e8d0006fced98405a38511bd92c19be2) |
| Contract | [CDKFZHUA...ZF55UQ](https://stellar.expert/explorer/testnet/contract/CDKFZHUAPWJVNOMAEU3EJLCE4YZKHT5HK73LVNFJTD2D2UO36LZF55UQ) |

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

Amara, David and Sample Pay are a scenario, and the portraits are AI-generated.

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
