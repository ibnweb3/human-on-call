# How to run Human on Call

You need Node 22 or newer. No keys, accounts or environment variables are required.

```bash
npm install && npm run dev
```

Open http://localhost:3000. After the install, the first start takes about a minute, because it creates its own Stellar testnet accounts and deploys its own copy of the contract. It saves those keys in `.env`.

To use another port, set `PORT`. Every optional variable is explained in [.env.example](.env.example).

## Check that it works

| Command | What it does |
|---|---|
| `npm run demo` | Makes one real testnet chat, one call and one approval without a browser, then checks every balance. About 90 seconds |
| `npm run test:server` | Server tests |
| `npm run test:contract` | Contract tests. Needs Rust |

To try it in a browser, follow [Try it](README.md#try-it) in the README, here or on the live site: https://human-on-call.ibnweb3lab.workers.dev

## Find your way around

The [guide to the code](docs/code-guide.md) lists where each part is and the rules for changing it. [How it works](docs/how-it-works.md) covers the payment steps and every limit.
