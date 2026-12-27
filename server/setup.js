// Makes everything the demo needs on Stellar Testnet. Safe to run again: finished
// steps are remembered in .env. `npm run dev` runs this by itself the first time.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Address, Asset, BASE_FEE, Keypair, Operation, rpc, TransactionBuilder } from '@stellar/stellar-sdk';
import { loadEnv, saveEnv } from './env.js';
import {
  arg, escrow, explorer, HORIZON_URL, invoke, PASSPHRASE, send, server, toUnits, USDC, USDC_CONTRACT, usdcBalance,
} from './stellar.js';

const WASM = new URL('../contracts/escrow/human_on_call.wasm', import.meta.url);
const ROLES = ['TREASURY', 'MAYA', 'BOT', 'DAVID', 'RELAYER'];
const SWAP_XLM = '2000';
const TREASURY_MIN_USDC = 30;
const BOT_USDC = '5';
const DAILY_CAP = 20;
const MAX_RATE = 0.05;
const ALLOWANCE = 500;
const ALLOWANCE_LEDGERS = 500_000; // about 29 days

async function submit(source, signers, ops) {
  const tx = new TransactionBuilder(await server.getAccount(source.publicKey()), {
    fee: String(Number(BASE_FEE) * 10), networkPassphrase: PASSPHRASE,
  });
  ops.forEach((op) => tx.addOperation(op));
  return send(tx.setTimeout(60).build(), ...signers);
}

async function deployContract(deployer, log) {
  const run = async (op) => {
    const tx = new TransactionBuilder(await server.getAccount(deployer.publicKey()), {
      fee: BASE_FEE, networkPassphrase: PASSPHRASE,
    }).addOperation(op).setTimeout(60).build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return send(rpc.assembleTransaction(tx, sim).build(), deployer);
  };
  log('Uploading the escrow contract');
  const { result: wasmHash } = await run(Operation.uploadContractWasm({ wasm: readFileSync(WASM) }));
  log('Creating the contract');
  const { result: id } = await run(Operation.createCustomContract({
    wasmHash, address: Address.fromString(deployer.publicKey()), salt: randomBytes(32),
  }));
  return id;
}

/** Best rate for test XLM to Circle's testnet USDC on Stellar's built-in exchange. */
async function quoteUsdc() {
  const url = `${HORIZON_URL}/paths/strict-send?source_asset_type=native&source_amount=${SWAP_XLM}`
    + `&destination_assets=${USDC.getCode()}:${USDC.getIssuer()}`;
  const records = (await (await fetch(url)).json())._embedded?.records ?? [];
  const best = records.sort((a, b) => b.destination_amount - a.destination_amount)[0];
  if (!best || Number(best.destination_amount) < TREASURY_MIN_USDC) return null;
  return {
    min: (Number(best.destination_amount) * 0.9).toFixed(7),
    path: best.path.map((p) => (p.asset_type === 'native' ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))),
  };
}

export async function setup(log = console.log) {
  let env = loadEnv();
  const save = (values) => { saveEnv(values); env = { ...env, ...values }; };

  const missing = ROLES.filter((r) => !env[`${r}_SECRET`]);
  if (missing.length) save(Object.fromEntries(missing.map((r) => [`${r}_SECRET`, Keypair.random().secret()])));
  const key = Object.fromEntries(ROLES.map((r) => [r, Keypair.fromSecret(env[`${r}_SECRET`])]));

  if (env.ACCOUNTS_READY !== 'yes') {
    log('Creating five testnet accounts');
    await Promise.all(ROLES.map(async (r) => {
      const address = key[r].publicKey();
      if (!(await server.getAccount(address).catch(() => null))) await server.fundAddress(address);
    }));

    log('Swapping free test XLM for Circle testnet USDC');
    const quote = await quoteUsdc();
    if (!quote) {
      throw new Error(`No USDC for sale on the testnet exchange right now. Get some at https://faucet.circle.com `
        + `(Stellar Testnet) for ${key.TREASURY.publicKey()}, set ACCOUNTS_READY=yes in .env, and run again.`);
    }
    const treasury = key.TREASURY.publicKey();
    await submit(key.TREASURY, [key.TREASURY, key.DAVID, key.BOT], [
      ...['TREASURY', 'DAVID', 'BOT'].map((r) => Operation.changeTrust({ asset: USDC, source: key[r].publicKey() })),
      Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(), sendAmount: SWAP_XLM, destination: treasury, destAsset: USDC, destMin: quote.min, path: quote.path,
      }),
      Operation.payment({ destination: key.BOT.publicKey(), asset: USDC, amount: BOT_USDC }),
    ]);
    save({ ACCOUNTS_READY: 'yes' });
  }

  if (!env.CONTRACT_ID) save({ CONTRACT_ID: await deployContract(key.TREASURY, log), CONTRACT_READY: 'no' });

  if (env.CONTRACT_READY !== 'yes') {
    log('Setting the treasury, daily caps and vetted specialist');
    const app = escrow(env);
    const treasury = (contractId, method, ...args) =>
      invoke({ relayer: key.RELAYER, signer: key.TREASURY, contractId, method, args });
    const already = await app.getLimit('bot').then(() => true, () => false);
    if (!already) {
      await treasury(env.CONTRACT_ID, 'init', arg.address(app.address.treasury), arg.address(USDC_CONTRACT))
        .catch((e) => { if (e.code !== 1) throw e; });
      await treasury(env.CONTRACT_ID, 'set_expert', arg.address(app.address.david), arg.bool(true));
      await app.setLimit('maya', DAILY_CAP, MAX_RATE);
      await app.setLimit('bot', DAILY_CAP, MAX_RATE);
    }
    const { sequence } = await server.getLatestLedger();
    await treasury(USDC_CONTRACT, 'approve', arg.address(app.address.treasury), arg.address(env.CONTRACT_ID),
      arg.i128(toUnits(ALLOWANCE)), arg.u32(sequence + ALLOWANCE_LEDGERS));
    save({ CONTRACT_READY: 'yes' });
  }

  log(`Contract ${explorer.contract(env.CONTRACT_ID)}`);
  log(`Treasury holds ${(await usdcBalance(key.TREASURY.publicKey())).toFixed(2)} USDC`);
  return env;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await setup((m) => console.log(`- ${m}`));
}
