# The test run, with full transaction IDs

28 December 2026, on https://human-on-call.ibnweb3lab.workers.dev, with the chat on a separate page for a made-up company, Kola Pay. A script played the founder, both experts and both customers, and the call carried a test sound. All money is testnet USDC.

- Contract: `CDKFZHUAPWJVNOMAEU3EJLCE4YZKHT5HK73LVNFJTD2D2UO36LZF55UQ`
- Bisi's account: [`GAMZW5FYL5I6LF3N2SZLH7KB3NBXCPEXVCGP7HCUTVJKZCDRK5XRZ6C2`](https://stellar.expert/explorer/testnet/account/GAMZW5FYL5I6LF3N2SZLH7KB3NBXCPEXVCGP7HCUTVJKZCDRK5XRZ6C2)
- Tunde's account: [`GCTH5BNYTHNTGQIHDKMYXHOUR4J7VVM35GAQWA5WBHQBGTGLWKFALCZW`](https://stellar.expert/explorer/testnet/account/GCTH5BNYTHNTGQIHDKMYXHOUR4J7VVM35GAQWA5WBHQBGTGLWKFALCZW)

## Bisi: a transfer on hold

1. **08:48:11 UTC, `accept_rate`.** Bisi accepts $60 an hour.
   [`cfe14c333e7785f0483aac55cd3c5f3e94e0ef2c8ce4cbe735e60e3c7bb05c99`](https://stellar.expert/explorer/testnet/tx/cfe14c333e7785f0483aac55cd3c5f3e94e0ef2c8ce4cbe735e60e3c7bb05c99)
2. **08:48:36 UTC, `transfer`.** The AI can't help, so it pays Bisi $0.10 over x402 to read the case.
   [`2b9f3dfe9603aaf6b4bd416aa0032bcdd7ac554e11e4b2f03517a2a801e5ec9f`](https://stellar.expert/explorer/testnet/tx/2b9f3dfe9603aaf6b4bd416aa0032bcdd7ac554e11e4b2f03517a2a801e5ec9f)
3. **08:48:41 UTC, `start_chat`.** $2.50 locked, the limit for this problem.
   [`4bf446b8e23fd3870957a049caf806c4d8e16ccb6bf5b2439ca81b1189ec2537`](https://stellar.expert/explorer/testnet/tx/4bf446b8e23fd3870957a049caf806c4d8e16ccb6bf5b2439ca81b1189ec2537)
4. **08:49:06 UTC, `end_chat`.** 31 words: $0.775 earned, $1.725 back to the company.
   [`fce209b92c772597902b6f37c565ec93a3131f32ee845fc8af53b10201cf61b5`](https://stellar.expert/explorer/testnet/tx/fce209b92c772597902b6f37c565ec93a3131f32ee845fc8af53b10201cf61b5)
5. **08:49:11 UTC, `start_call`.** Both agree to a call: $4.00 locked.
   [`a33086af1f273079b7cc68a50a9ff829f050a3060e318aff90553c702911afbc`](https://stellar.expert/explorer/testnet/tx/a33086af1f273079b7cc68a50a9ff829f050a3060e318aff90553c702911afbc)
6. **08:49:46 UTC, `end_call`.** 35 seconds: $0.5833333 earned, $3.4166667 back to the company.
   [`50d16b94cfa25e1fdc7d78d0f42ae4c312bb514564481f76e032be25b517c869`](https://stellar.expert/explorer/testnet/tx/50d16b94cfa25e1fdc7d78d0f42ae4c312bb514564481f76e032be25b517c869)
7. **08:49:56 UTC, `approve`.** The founder approves: $1.3583333 paid to Bisi in one transfer.
   [`64cc074f97b52030cba4f961bed12825e39f7610deb407e63543c02050cc0b1f`](https://stellar.expert/explorer/testnet/tx/64cc074f97b52030cba4f961bed12825e39f7610deb407e63543c02050cc0b1f)

## Tunde: a payment the customer didn't make, at the same time

1. **08:48:46 UTC, `transfer`.** The AI pays Tunde $0.10 over x402 to read the case.
   [`3a25769899f366b5decf3ab8755d45a04d80e7cec6a022c28eb50a5c48aa360a`](https://stellar.expert/explorer/testnet/tx/3a25769899f366b5decf3ab8755d45a04d80e7cec6a022c28eb50a5c48aa360a)
2. **08:48:51 UTC, `start_chat`.** $4.50 locked.
   [`634efb85c7b94a321ed5288fad7614650d20d2a547236e02d85904dce6856e84`](https://stellar.expert/explorer/testnet/tx/634efb85c7b94a321ed5288fad7614650d20d2a547236e02d85904dce6856e84)
3. **08:49:21 UTC, `end_chat`.** 23 words: $0.8625 earned, $3.6375 back to the company.
   [`5c71a44ead9bace8b3ebabe8c6d319a7af1d9dc74919e6e281ddc6a2f023ab33`](https://stellar.expert/explorer/testnet/tx/5c71a44ead9bace8b3ebabe8c6d319a7af1d9dc74919e6e281ddc6a2f023ab33)
4. **08:50:01 UTC, `approve`.** $0.8625 paid to Tunde.
   [`3494f6d5e24b6405fbbb909f69f397f4a7ce24b673362b950ee863b8bbd6f00c`](https://stellar.expert/explorer/testnet/tx/3494f6d5e24b6405fbbb909f69f397f4a7ce24b673362b950ee863b8bbd6f00c)

## Checking the sums

- Bisi, $60 an hour: $0.025 a word (40 typed words a minute) and $0.016667 a second. 31 x $0.025 = $0.775, and 35 x $60 / 3600 = $0.5833333. Together $1.3583333.
- Tunde, $90 an hour: $0.0375 a word. 23 x $0.0375 = $0.8625.
- The two $0.10 fees were paid separately, by the AI's own wallet.
