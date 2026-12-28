# How it works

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

- A company can have up to four experts. Each handles one call or chat at a time, and when all are busy the customer is told to try again.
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
