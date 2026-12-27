# The test run, with full transaction IDs

27 December 2026, on https://human-on-call.ibnweb3lab.workers.dev, with the widget on a separate test shop. A script played the customer, the expert and the founder. All money is testnet USDC.

- Contract: `CDKFZHUAPWJVNOMAEU3EJLCE4YZKHT5HK73LVNFJTD2D2UO36LZF55UQ`
- Expert's account: `GDVPTE3UWDXHICP6Z345HNNGGU75ZJWRJPN7TXWP5GF5PY5Q5XKY5YD6`

1. **18:25:15 UTC, `accept_rate`.** Bisi accepts $60 an hour.
   [`d616313847d5c5259537e0283dde6c57099920541b7329b9414038475a5216ff`](https://stellar.expert/explorer/testnet/tx/d616313847d5c5259537e0283dde6c57099920541b7329b9414038475a5216ff)
2. **18:25:30 UTC, `transfer`.** The AI can't help, so it pays Bisi $0.10 over x402 to read the case.
   [`34deb0f52659f0cb03ed1eb4ed2813124ba2ad39ae9685c6f2c4ef0093b92d5b`](https://stellar.expert/explorer/testnet/tx/34deb0f52659f0cb03ed1eb4ed2813124ba2ad39ae9685c6f2c4ef0093b92d5b)
3. **18:25:35 UTC, `start_chat`.** Bisi accepts the chat: $2.50 locked, the limit for this problem.
   [`5417e811348d31f47b56a80ddc16cb3b3fbf6fe9418489538b7bdf6c4150a380`](https://stellar.expert/explorer/testnet/tx/5417e811348d31f47b56a80ddc16cb3b3fbf6fe9418489538b7bdf6c4150a380)
4. **18:25:45 UTC, `end_chat`.** Chat ends at 28 words: $0.70 earned, $1.80 back to the company.
   [`6e988aeef526133ca0c806fc64424761fc6cd938966351acc534ec9e65c89ae2`](https://stellar.expert/explorer/testnet/tx/6e988aeef526133ca0c806fc64424761fc6cd938966351acc534ec9e65c89ae2)
5. **18:25:50 UTC, `start_call`.** Both agree to a call: $4.00 locked.
   [`3de039724c74aad1561892b8a3307f3c08ec2bff3d8036683acd9b254170dc64`](https://stellar.expert/explorer/testnet/tx/3de039724c74aad1561892b8a3307f3c08ec2bff3d8036683acd9b254170dc64)
6. **18:26:20 UTC, `end_call`.** Call ends at 30 seconds: $0.50 earned, $3.50 back to the company.
   [`b750dcd1348c0a6b1242deffff565c1485d6d6c8367b221da04980b2ac8864d6`](https://stellar.expert/explorer/testnet/tx/b750dcd1348c0a6b1242deffff565c1485d6d6c8367b221da04980b2ac8864d6)
7. **18:26:25 UTC, `approve`.** The founder approves: $1.20 paid to Bisi in one transfer.
   [`5680fd13776b3509e3e2fc80c6a73363709a73735956937d02a526d38a27e9c9`](https://stellar.expert/explorer/testnet/tx/5680fd13776b3509e3e2fc80c6a73363709a73735956937d02a526d38a27e9c9)

## Checking the sums

- $60 an hour is $0.025 a word (40 typed words a minute) and $0.016667 a second.
- Chat: 28 words x $0.025 = $0.70. Locked $2.50, so $1.80 went back.
- Call: 30 seconds x $60 / 3600 = $0.50. Locked $4.00, so $3.50 went back.
- Paid: $0.70 + $0.50 = $1.20. The $0.10 for reading the case was paid separately, by the AI's own wallet.
