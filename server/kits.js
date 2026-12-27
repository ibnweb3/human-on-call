// Each company needs its own expert account, AI wallet and fee payer on Stellar. Making them
// takes about 30 seconds, so a few sets are kept ready and a new company never has to wait.
import { Asset, BASE_FEE, Keypair, Operation } from '@stellar/stellar-sdk';
import { readJson, writeJson } from './files.js';
import { buildTx, escrow, send, server, txContext, USDC } from './stellar.js';

const READY = 2;
const AI_USDC = '1'; // pays for ten pagings. After that the support desk pays
export const DAILY_CAP = 50;
export const FIRST_RATE = 100;

export function openKits(env, file) {
  let ready = readJson(file, []);
  const making = new Set();
  let pauseMs = 5000;

  async function make() {
    const [bot, david, relayer] = Array.from({ length: 3 }, () => Keypair.random());
    const treasury = Keypair.fromSecret(env.TREASURY_SECRET);
    await Promise.all([bot, david, relayer].map((k) => server.fundAddress(k.publicKey())));
    const { account, maxTime } = await txContext(bot.publicKey());
    await send(buildTx(account, [
      Operation.changeTrust({ asset: USDC }),
      Operation.changeTrust({ asset: USDC, source: david.publicKey() }),
      Operation.payment({ source: treasury.publicKey(), destination: bot.publicKey(), asset: USDC, amount: AI_USDC }),
    ], { maxTime, fee: String(Number(BASE_FEE) * 10) }), bot, david, treasury);
    const kit = { BOT_SECRET: bot.secret(), DAVID_SECRET: david.secret(), RELAYER_SECRET: relayer.secret() };
    const chain = escrow({ ...env, ...kit });
    await chain.setLimit('bot', { cap: DAILY_CAP });
    await chain.offerRate(FIRST_RATE);
    await chain.acceptRate(FIRST_RATE);
    return kit;
  }

  function start() {
    const job = make();
    making.add(job);
    const done = () => making.delete(job);
    job.then(done, done);
    return job;
  }

  async function refill() {
    while (ready.length + making.size < READY) {
      try {
        ready.push(await start());
        writeJson(file, ready);
        pauseMs = 5000;
      } catch (e) {
        console.error('Could not prepare an expert account:', e.message);
        await new Promise((r) => { setTimeout(r, pauseMs).unref(); });
        pauseMs = Math.min(pauseMs * 2, 300_000);
      }
    }
  }
  let refilling = null;
  const keepReady = () => { refilling ??= refill().finally(() => { refilling = null; }); };

  return {
    keepReady,
    /** One set, for one company only. */
    async take() {
      const kit = ready.shift() ?? await start();
      writeJson(file, ready);
      keepReady();
      return kit;
    },
  };
}
