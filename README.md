# Human on Call

Expert support for young payment companies whose chatbot gets stuck.
Jenny, our example founder, runs one. When a customer's transfer is frozen, her chatbot brings in an outside expert she has chosen, who is paid for the words and seconds they help, not for waiting.
Once a month she reads what they did and pays each expert with one click, in USDC on Stellar.

**Try it now, with nothing to install: https://human-on-call.ibnweb3lab.workers.dev**

![The home page: a customer's chat on a phone, next to the expert's window with the same chat and what he has earned](docs/img/landing.png)

It's for founders like Jenny, who can't afford experts day and night. A transfer that freezes at 2am needs a person, not a chatbot. Those cases don't come all day, but a monthly salary runs all day. So an outside expert covers the nights and weekends, and you pay only for the help they give.

![A month of expert support: most chairs are empty, and a salary pays for all of them](docs/img/month.png)

| You get | What that means |
|---|---|
| **Hard questions answered** | The AI answers first. When it can't, an expert joins the same chat, and a call is possible if chat isn't enough. |
| **Costs you control** | Every kind of problem has a limit, the AI has a daily cap, and nothing is paid until you approve it. |
| **A list of what to fix** | Cases are grouped by problem, with customers' own words and the expert's note on the cause. |

The customer pays nothing and never sees a wallet, a gas fee or a popup.

## One morning at Kola Pay

On 28 December 2026 we ran two cases at once on the live site, for Jenny's company, Kola Pay, which is also an example. One customer's transfer was stuck, so Bisi, the compliance specialist, chatted and then called. Another saw a payment they didn't make, which went to Tunde, the fraud specialist.

| ![The customer's side: Kola Pay's own page with the chat open during the call](docs/img/run-call.png) | ![Bisi's inbox: the conversation, what to do, and $0.78 earned so far](docs/img/run-expert.png) |
|---|---|
| The customer, on Kola Pay's page | Bisi's inbox, as she earns |

Every step is a transaction anyone can check. This is Bisi's case:

| Step | Contract call | Transaction |
|---|---|---|
| Bisi accepts $60 an hour | `accept_rate` | [cfe14c33...b05c99](https://stellar.expert/explorer/testnet/tx/cfe14c333e7785f0483aac55cd3c5f3e94e0ef2c8ce4cbe735e60e3c7bb05c99) |
| The AI can't help, so it pays Bisi $0.10 over x402 to read the case | `transfer` | [2b9f3dfe...e5ec9f](https://stellar.expert/explorer/testnet/tx/2b9f3dfe9603aaf6b4bd416aa0032bcdd7ac554e11e4b2f03517a2a801e5ec9f) |
| Bisi accepts the chat: $2.50 locked, the limit for this problem | `start_chat` | [4bf446b8...ec2537](https://stellar.expert/explorer/testnet/tx/4bf446b8e23fd3870957a049caf806c4d8e16ccb6bf5b2439ca81b1189ec2537) |
| Chat ends at 31 words: $0.78 earned, the rest goes back | `end_chat` | [fce209b9...cf61b5](https://stellar.expert/explorer/testnet/tx/fce209b92c772597902b6f37c565ec93a3131f32ee845fc8af53b10201cf61b5) |
| Both agree to a call: $4.00 locked | `start_call` | [a33086af...11afbc](https://stellar.expert/explorer/testnet/tx/a33086af1f273079b7cc68a50a9ff829f050a3060e318aff90553c702911afbc) |
| Call ends at 35 seconds: $0.58 earned, the rest goes back | `end_call` | [50d16b94...17c869](https://stellar.expert/explorer/testnet/tx/50d16b94cfa25e1fdc7d78d0f42ae4c312bb514564481f76e032be25b517c869) |
| **The founder approves: $1.36 paid to Bisi in one transfer** | `approve` | [64cc074f...cc0b1f](https://stellar.expert/explorer/testnet/tx/64cc074f97b52030cba4f961bed12825e39f7610deb407e63543c02050cc0b1f) |

Tunde earned $0.86 for 23 words, [paid separately](https://stellar.expert/explorer/testnet/tx/3494f6d5e24b6405fbbb909f69f397f4a7ce24b673362b950ee863b8bbd6f00c). See [every transaction ID](docs/test-run.md) and [the contract](https://stellar.expert/explorer/testnet/contract/CDKFZHUAPWJVNOMAEU3EJLCE4YZKHT5HK73LVNFJTD2D2UO36LZF55UQ).

The website, the contract and the payments are the ones you get when you try it, in testnet USDC. [How the run was made](docs/test-run.md).

## What it uses on Stellar

Four technologies, each with one job. The new one for 2026 is **x402** ("Agents got wallets" on the event's '26 Mixtape): the company's AI pays to bring in help on its own.

| Technology | What it does here | Code |
|---|---|---|
| **Soroban smart contract** | Holds the money. It checks the daily cap and the agreed rate, locks the most that problem can cost, and keeps what the expert earned safe until payday. A call is timed by the ledger clock. | [`lib.rs`](contracts/escrow/src/lib.rs) |
| **x402** | How the AI pays. It sends $0.10 in USDC to page the expert, settled by the public x402.org facilitator. | [`x402-escalation.js`](server/x402-escalation.js) |
| **USDC on Stellar** | Every case is locked and paid in Circle's testnet USDC. | [`setup.js`](server/setup.js) |
| **Soroban authorization** | Who agreed to what. The AI's key signs for that one case, and a relayer pays the network fee. A contract can't read a chat, so the AI's key and the expert's key both sign the same word count. | [`stellar.js`](server/stellar.js) |

Human on Call fits two directions from the event's Ideas tab, used here to pay people:

- **Agent wallet with real limits.** The AI can open a paid case only with an expert whose rate the founder has agreed, and only inside a daily cap. The contract refuses anything else.
- **Pay per token.** Pay is metered by the word in a chat and by the second on a call, for a person's help instead of an AI model's.

It gets there with its own escrow contract, not with a smart account or MPP channels. The $0.10 x402 fee comes from the AI's own wallet and isn't counted in the daily cap.

## How a company uses it

1. **Create your company.** Its name and the look of the chat button.
2. **Invite your experts.** Up to four. Each gets a private inbox and an hourly rate you both sign.
3. **List the problems that need a person.** Each has a limit, and you can choose who goes first. There's a ready-made list for payment companies.
4. **Write the answers the AI may give.**
5. **Connect your website** by pasting one line. The page turns green when it works.

![Your team: Bisi at $60 an hour and Tunde at $90, both online](docs/img/team.png)

A case goes to an expert who is free, starting with the one you chose for that problem.

From then on, your home page shows what needs you:

![The founder's home page: $2.22 waiting for approval, today's limit, two experts online, and the first problem to fix](docs/img/home.png)

## How the month works

![Review and pay: one amount and one button for each expert, above the cases it covers](docs/img/review.png)

1. **Earnings add up.** Each finished case goes on that expert's balance, locked in the contract so they know it's there.
2. **You review and approve.** Read each conversation, hold anything that looks wrong with a reason, and pay the rest in one transaction per expert.
3. **Nobody gets stuck.** If a month isn't reviewed seven days after it ends, the expert can collect it. You can't take money back without their agreement.

## Every case shows you what to fix

![What to fix: problems by how often they come up, with customers' words next to the expert's note](docs/img/what-to-fix.png)

The questions your AI can't answer are often the ones your product should. Fix the top one and you pay for fewer cases.

## Why an expert can't drag it out

![Try to overcharge: David stays on a call for nine minutes, but the pay stops at the four-minute limit, $6.67](docs/img/limit.png)

- **A limit for each kind of problem.** The AI sorts the problem before anyone is paged. At $100 an hour, a transfer on hold can cost at most $4.17 by chat and $6.67 by call. Only that much is locked, so the contract can't pay more.
- **Chat first.** Every case starts as a chat. A call can start only after both sides have written, and only if both agree.
- **The customer decides if it was solved.** A "no" is flagged on Stellar, and the company sees it before it pays.
- **Writing nothing earns nothing.** There is no minimum fee.

## Try it

Open https://human-on-call.ibnweb3lab.workers.dev. No account, no wallet. The home page runs an example company, Sample Pay, and you play everyone:

1. As the customer, pick a problem such as "My transfer is stuck", then **Chat with David**.
2. As the expert, read the problem and accept. The most it can pay is locked on Stellar.
3. Write from both sides. The amount grows with each word the expert sends. Either side can ask for a call.
4. End it, and say as the customer if it was solved.
5. Now be the founder: open **Founder's page**, then **Review and pay**.

In the demo you can approve at any time, without waiting for the month to end. To see it with your own names and more than one expert, press **Create your company**. To see a cap refuse a case, set the daily cap to $1 in **Settings** and ask for David again.

## How to run

You need [Node 22](https://nodejs.org) or newer. No keys, accounts or settings.

```bash
git clone https://github.com/ibnweb3/human-on-call
cd human-on-call
npm install && npm run dev
```

Then open http://localhost:3000. After the install, the first start takes about a minute. It creates its own testnet accounts, swaps free test XLM for Circle's testnet USDC and deploys its own copy of the contract.

`npm run demo` makes one real chat and one real call without a browser, then checks every balance. It takes about 90 seconds.

**Environment variables:** none are required. The first run saves its testnet keys in `.env`, which is never committed. These are optional:

| Variable | What it does |
|---|---|
| `PORT` | Uses another port if 3000 is busy |
| `AI_API_KEY` | Lets a real AI model answer first, for example with a free Groq key. Without it, your copy matches keywords |
| `BOT_URL` | Uses your own bot instead |

The rest are explained in [.env.example](.env.example).

## Live or mocked

| Live | Mocked |
|---|---|
| Creating a company, inviting experts, and the customer chat on any website | The example companies, their people, portraits and transfers. One-click fixes, such as releasing a transfer, only update this app. In real use, the expert checks the customer's ID and releases the money in the company's own system |
| The AI that answers first: OpenAI’s open model `gpt-oss-120b`, run by Cloudflare, told to use only the company’s own answers | Past the free daily limit, or on your own computer with no model connected, answers come from keyword matching, not an AI model |
| Several experts at once, each with their own Stellar account, rate and pay | |
| Chat with photos, which can become a voice call (WebRTC) | |
| Escrow for calls (per second, timed by the ledger clock) and chats (per word, count signed by both sides) | |
| Monthly approval, hold, give back, and collect after the review time | |
| Daily cap and agreed rate, enforced by the contract | |
| The AI's x402 payment, settled by the public x402.org facilitator | |

## What it doesn't do yet

Testnet only, and the contract has not been audited. There are no logins: whoever has a private link can use that page. One server holds every demo key. If a held case is never agreed, its money stays locked. The full list is in [How it works](docs/how-it-works.md#limits).

## More

- [How the payment works, and every limit](docs/how-it-works.md)
- [Connect your own bot, model or code](docs/integrate.md)
- [Guide to the code](docs/code-guide.md)

`npm run test:server` needs only Node. `npm run test:contract` needs Rust.

Built with AI coding assistance during the hackathon.

## License

MIT
