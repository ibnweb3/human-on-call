// One real call and one real chat on Stellar Testnet, without a browser, then check the books.
import { setup } from '../server/setup.js';
import { escrow, explorer, usdcBalance } from '../server/stellar.js';
import { receiptFrom, TERMS } from '../server/call-desk.js';

const TALK_SECS = 60;
const WORDS = 42;
const say = (m = '') => console.log(m);
const usd = (n) => `$${n.toFixed(2)}`;
const balances = async (app) => {
  const [treasury, david, contract] = await Promise.all(
    [app.address.treasury, app.address.david, app.contractId].map(usdcBalance),
  );
  return { treasury, david, contract };
};

const app = escrow(await setup((m) => say(`- ${m}`)));
const before = await balances(app);

say('\nA call the daily cap cannot cover is refused by the contract:');
await app.checkStart('support', { ...TERMS.call, maxSecs: 3600 }).then(
  () => { throw new Error('The contract should have refused this call.'); },
  (e) => { if (e.code !== 7) throw e; say(`  "${e.message}"`); },
);

const start = await app.startCall('support', TERMS.call);
say(`\nCall ${start.result} is live. Deposit locked:\n  ${explorer.tx(start.hash)}`);
const chat = await app.startCall('bot', TERMS.chat);
say(`\nChat ${chat.result} is open next to it. Deposit locked:\n  ${explorer.tx(chat.hash)}`);
const chatEnd = await app.endChat('bot', chat.result, WORDS);
say(`The payer and David both sign for ${WORDS} words. Settled:\n  ${explorer.tx(chatEnd.hash)}`);

say(`\nTalking for ${TALK_SECS} seconds...`);
await new Promise((r) => setTimeout(r, TALK_SECS * 1000));
const end = await app.endCall('support', start.result);
say(`Call settled:\n  ${explorer.tx(end.hash)}`);

const same = (a, b) => Math.abs(a - b) < 1e-6;
let paid = 0;
for (const [id, terms] of [[start.result, TERMS.call], [chat.result, TERMS.chat]]) {
  const r = receiptFrom(await app.getCall(id));
  say(`  ${r.units} ${terms.per}s: ${usd(r.paid)} USDC to David, ${usd(r.refund)} USDC back to the company`);
  if (!same(r.paid, Math.min(Math.max(r.units * terms.rate, terms.minFee), r.deposit))) throw new Error('The price is wrong.');
  paid += r.paid;
}
const after = await balances(app);
if (!same(after.david - before.david, paid) || !same(before.treasury - after.treasury, paid) || !same(after.contract, before.contract)) {
  throw new Error('The balances do not match the receipts.');
}
say('  Checked: David is up and the company is down by exactly that amount. Nothing is left in the contract.');
