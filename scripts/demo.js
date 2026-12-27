// A small month on Stellar Testnet, without a browser: one chat, one call, one approval. Then check the books.
import { setup } from '../server/setup.js';
import { escrow, explorer, usdcBalance } from '../server/stellar.js';
import { receiptFrom, TERMS } from '../server/call-desk.js';
import { cost } from '../web/js/pay.js';

const TALK_SECS = 30;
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

const { perHour } = await app.getDeal();
say(`\nThe agreed rate is ${usd(perHour)} an hour.`);
const call = { ...TERMS.call, perHour, maxUnits: 240, maxSecs: 240 };
const chat = { ...TERMS.chat, perHour, maxUnits: 100 };

say('\nA price nobody agreed is refused by the contract:');
await app.checkStart('bot', { ...call, perHour: perHour + 1 }).then(
  () => { throw new Error('The contract should have refused this price.'); },
  (e) => { if (e.code !== 6) throw e; say('  refused'); },
);

const callStart = await app.startCall('bot', call);
say(`\nCall ${callStart.result} is live. The most it can cost is locked:\n  ${explorer.tx(callStart.hash)}`);
const chatStart = await app.startCall('bot', chat);
say(`Chat ${chatStart.result} is open next to it:\n  ${explorer.tx(chatStart.hash)}`);
const chatEnd = await app.endChat('bot', chatStart.result, WORDS);
say(`The company's AI and David both sign for ${WORDS} words:\n  ${explorer.tx(chatEnd.hash)}`);
say(`\nTalking for ${TALK_SECS} seconds...`);
await new Promise((r) => setTimeout(r, TALK_SECS * 1000));
const callEnd = await app.endCall('bot', callStart.result);
say(`Call ended:\n  ${explorer.tx(callEnd.hash)}`);

const same = (a, b) => Math.abs(a - b) < 1e-5;
let earned = 0;
for (const [id, terms] of [[callStart.result, call], [chatStart.result, chat]]) {
  const r = receiptFrom(await app.getCall(id));
  say(`  ${r.units} ${terms.per}s: ${usd(r.earned)} added to David's balance, ${usd(r.refund)} back to the company`);
  if (!same(r.earned, cost(r.units, terms)) || r.pay !== 'pending') throw new Error('The price is wrong.');
  earned += r.earned;
}
const waiting = await balances(app);
if (!same(waiting.david, before.david) || !same(waiting.contract - before.contract, earned)) throw new Error('David should not be paid before the approval.');
say(`\n${usd(earned)} is waiting in the contract. David has been paid nothing yet.`);

const paid = await app.approve([callStart.result, chatStart.result]);
say(`The company approves both in one payment:\n  ${explorer.tx(paid.hash)}`);
const after = await balances(app);
if (!same(after.david - before.david, earned) || !same(before.treasury - after.treasury, earned) || !same(after.contract, before.contract)) {
  throw new Error('The balances do not match the receipts.');
}
say('  Checked: David is up and the company is down by exactly that amount.');
