// One real call on Stellar Testnet without a browser: lock, talk, settle, check the books.
import { setup } from '../server/setup.js';
import { escrow, explorer, usdcBalance } from '../server/stellar.js';
import { receiptFrom, TERMS } from '../server/call-desk.js';

const TALK_SECS = 60;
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
await app.checkStart('support', { ...TERMS, maxSecs: 3600 }).then(
  () => { throw new Error('The contract should have refused this call.'); },
  (e) => { if (e.code !== 7) throw e; say(`  "${e.message}"`); },
);

const start = await app.startCall('support', TERMS);
say(`\nCall ${start.result} is live. Deposit locked:\n  ${explorer.tx(start.hash)}`);
say(`Talking for ${TALK_SECS} seconds...`);
await new Promise((r) => setTimeout(r, TALK_SECS * 1000));

const end = await app.endCall('support', start.result);
const r = receiptFrom(await app.getCall(start.result));
say(`\nSettled in one transaction:\n  ${explorer.tx(end.hash)}`);
say(`  ${r.seconds} seconds by the ledger clock`);
say(`  ${usd(r.paid)} USDC to David, ${usd(r.refund)} USDC back to the treasury`);

const after = await balances(app);
const same = (a, b) => Math.abs(a - b) < 1e-6;
const expected = Math.min(Math.max(r.seconds * TERMS.ratePerSec, TERMS.minFee), r.deposit);
if (!same(r.paid, expected) || !same(after.david - before.david, r.paid)
  || !same(before.treasury - after.treasury, r.paid) || !same(after.contract, before.contract)) {
  throw new Error('The balances do not match the receipt.');
}
say('  Checked: David is up and the treasury is down by exactly that amount. Nothing is left in the contract.');
