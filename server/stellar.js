// Everything that touches Stellar: reading the contract, and sending calls where
// the relayer pays the network fee and the agent or expert only signs permission.
import {
  Account, Address, Asset, authorizeEntry, BASE_FEE, Contract, Keypair, nativeToScVal,
  Networks, Operation, rpc, scValToNative, TransactionBuilder, xdr
} from '@stellar/stellar-sdk';

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);

/**
 * Ask again if a request drops or hangs. Only connection problems are retried, never an answer
 * we did not like. Safe for sending too: Stellar runs a signed transaction once, however often it arrives.
 */
export async function retry(ask, { tries = 4, waitMs = 8000 } = {}) {
  for (let left = tries - 1; ; left -= 1) {
    let timer;
    const slow = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('Stellar is not answering.'), { dropped: true })), waitMs); });
    try {
      return await Promise.race([ask(), slow]);
    } catch (e) {
      if (!left || !(e.dropped || (e.isAxiosError && !e.response))) throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}
for (const name of ['getAccount', 'getLatestLedger', 'getTransaction', 'sendTransaction', 'simulateTransaction']) {
  const ask = server[name].bind(server);
  server[name] = (...args) => retry(() => ask(...args));
}

// Circle's own testnet USDC, not a token made up for this demo.
export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
export const USDC_CONTRACT = USDC.contractId(PASSPHRASE);

export const explorer = {
  tx: (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  contract: (id) => `https://stellar.expert/explorer/testnet/contract/${id}`,
};

/** Dollars to the token's 7-decimal units, and back. Units travel as BigInt. */
export const toUnits = (dollars) => BigInt(Math.round(Number(dollars) * 1e7));
export const toDollars = (units) => Number(units) / 1e7;

/** Plain-English versions of the contract's error codes (see lib.rs). */
const CONTRACT_ERRORS = {
  1: 'The contract is already set up.',
  2: 'The contract has not been set up yet.',
  3: 'The contract rejected these call terms.',
  4: 'This agent has no spending limit from the treasury.',
  5: 'The company and the specialist have not agreed a rate yet.',
  6: 'The rate changed a moment ago. Please try again.',
  7: 'Not enough left in today\u2019s cap to cover the deposit for this call.',
  8: 'That call does not exist.',
  9: 'Only the two people on the call can end it.',
  10: 'This call has already been settled.',
  11: 'This call has not reached its time limit yet.',
  12: 'This call is already flagged for review.',
  13: 'Calls are billed by the second and chats by the word.',
  14: 'That case is not waiting for payment any more.',
  15: 'The time to review that case is over.',
  16: 'The company still has time to review that case.',
};

export class ContractError extends Error {
  constructor(code, detail) {
    super(CONTRACT_ERRORS[code] ?? `Stellar rejected the transaction. ${detail}`);
    this.code = code;
  }
}

export function parseContractError(text) {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1]);
  return new ContractError(code, String(text).split('\n')[0]);
}

export const arg = {
  address: (a) => nativeToScVal(a, { type: 'address' }),
  i128: (n) => nativeToScVal(n, { type: 'i128' }),
  u64: (n) => nativeToScVal(n, { type: 'u64' }),
  u32: (n) => nativeToScVal(n, { type: 'u32' }),
  ids: (list) => xdr.ScVal.scvVec(list.map((n) => nativeToScVal(n, { type: 'u64' }))),
};

// The most we bid per transaction. Stellar charges only what is needed, so a high bid costs
// nothing on a quiet day and still gets through on a busy one.
const MAX_BID = String(Number(BASE_FEE) * 100);

export function buildTx(account, ops, { maxTime, fee = MAX_BID }) {
  const builder = new TransactionBuilder(account, {
    fee, networkPassphrase: PASSPHRASE, timebounds: { minTime: 0, maxTime },
  });
  [ops].flat().forEach((op) => builder.addOperation(op));
  return builder.build();
}

/**
 * What a new transaction needs: the sender's account and an expiry time. The expiry uses
 * the network's clock, because a computer clock that runs a few minutes slow would make
 * Stellar reject everything as too late.
 */
export async function txContext(address, validSecs = 120) {
  const [account, ledger] = await Promise.all([server.getAccount(address), server.getLatestLedger()]);
  return { account, maxTime: Number(ledger.closeTime) + validSecs };
}

async function simulate(tx) {
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw parseContractError(sim.error);
  return sim;
}

/** Run a contract function without sending it. Also used to test whether a call would pass. */
export async function view(contractId, method, ...args) {
  // Nothing is submitted, so any well-formed account works as the source.
  const source = new Account(USDC.getIssuer(), '0');
  const sim = await simulate(buildTx(source, new Contract(contractId).call(method, ...args), { maxTime: 0 }));
  return scValToNative(sim.result.retval);
}

// A relayer account can only send one transaction at a time (sequence numbers), so each has its
// own queue. Companies have their own relayers, so they never wait for each other.
const queues = new WeakMap();
const inOrder = (relayer, job) => {
  const run = (queues.get(relayer) ?? Promise.resolve()).then(job);
  queues.set(relayer, run.catch(() => {}));
  return run;
};

/** `refused` on an error means the transaction certainly had no effect. */
const failure = (message, refused) => Object.assign(new Error(message), { refused });

export async function send(tx, ...signers) {
  tx.sign(...signers);
  const sent = await server.sendTransaction(tx);
  if (!['PENDING', 'DUPLICATE'].includes(sent.status)) throw failure(`Stellar did not accept the transaction (${sent.status}).`, true);
  const done = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 500 });
  if (done.status === 'FAILED') throw failure(`Transaction ${sent.hash} failed.`, true);
  if (done.status !== 'SUCCESS') throw failure(`No result yet for transaction ${sent.hash}.`, false);
  return { hash: sent.hash, result: done.returnValue && scValToNative(done.returnValue), closedAt: Number(done.createdAt) };
}

/**
 * Build a contract call, ready to send. `relayer` is the transaction source and pays the
 * fee. Each of `signers` approves this one exact call with an auth entry: no gas, no
 * wallet popup.
 */
async function prepare({ relayer, signers = [], contractId, method, args }, validSecs) {
  const { account, maxTime } = await txContext(relayer.publicKey(), validSecs);
  const sequence = account.sequenceNumber(); // building a transaction advances the account object
  let tx = buildTx(account, new Contract(contractId).call(method, ...args), { maxTime });
  let sim = await simulate(tx);

  if (signers.length) {
    const validUntil = sim.latestLedger + Math.ceil(validSecs / 5);
    const auth = await Promise.all(
      sim.result.auth.map((entry) => {
        const { address: v1, addressV2: v2 } = entry.credentials; // the network may send either form
        const who = Address.fromScAddress((v1 ?? v2).address).toString();
        const signer = signers.find((k) => k.publicKey() === who);
        if (!signer) throw new Error(`No key here can sign for ${who}.`);
        return authorizeEntry(entry, signer, validUntil, PASSPHRASE);
      }),
    );
    // Simulate again with the signatures in place, so the fee covers checking them.
    const signedOp = Operation.invokeHostFunction({ func: tx.operations[0].func, auth });
    tx = buildTx(new Account(relayer.publicKey(), sequence), signedOp, { maxTime });
    sim = await simulate(tx);
  }
  return rpc.assembleTransaction(tx, sim).build();
}

export const invoke = (call) => inOrder(call.relayer, async () => send(await prepare(call, 120), call.relayer));

/**
 * Start preparing a call now and send it later with the returned function. If the prepared
 * version is refused (it went stale), it is built again. An unknown outcome is not retried,
 * so nothing can be sent twice.
 */
function invokeLater(call) {
  const ready = inOrder(call.relayer, () => prepare(call, 300)).catch(() => null);
  return () => inOrder(call.relayer, async () => {
    let tx = await ready;
    // Two companies starting at the same moment aim for the same case number, and one is refused.
    for (let tries = 3; tries; tries -= 1) {
      try {
        return await send(tx ?? await prepare(call, 120), call.relayer);
      } catch (e) {
        if (!e.refused || tries === 1) throw e;
        tx = null;
      }
    }
  });
}

export const usdcBalance = async (address) =>
  toDollars(await view(USDC_CONTRACT, 'balance', arg.address(address)));

/** The escrow contract, bound to one deployment and the demo's session keys. */
export function escrow(env) {
  const contractId = env.CONTRACT_ID;
  const keys = Object.fromEntries(
    ['TREASURY', 'SUPPORT', 'BOT', 'DAVID', 'RELAYER'].map((n) => [n.toLowerCase(), Keypair.fromSecret(env[`${n}_SECRET`])]),
  );
  const address = Object.fromEntries(Object.entries(keys).map(([n, k]) => [n, k.publicKey()]));
  const run = (signers, method, ...args) =>
    invoke({ relayer: keys.relayer, signers: signers.map((n) => keys[n]), contractId, method, args });
  const start = (agent, t) => ({
    method: t.per === 'word' ? 'start_chat' : 'start_call',
    args: [
      arg.address(address[agent]), arg.address(address.david), arg.i128(toUnits(t.perHour)),
      ...(t.per === 'word' ? [arg.u64(t.maxUnits)] : []), arg.u64(t.maxSecs),
    ],
  });

  return {
    contractId,
    keys,
    address,
    /**
     * Throws the contract's own reason if this agent could not start a call right now. Asks twice:
     * a network node can be a few seconds behind, for example just after a new rate is accepted.
     */
    checkStart: async (agent, terms) => {
      const { method, args } = start(agent, terms);
      const ask = () => view(contractId, method, ...args);
      try {
        return await ask();
      } catch {
        await new Promise((done) => { setTimeout(done, 2500); });
        return ask();
      }
    },
    startCall: (agent, terms) => {
      const { method, args } = start(agent, terms);
      return run([agent], method, ...args);
    },
    /** Signs the start in advance, so the call connects faster. Returns a function that sends it. */
    prepareStart: (agent, terms) => invokeLater({
      relayer: keys.relayer, signers: [keys[agent]], contractId, ...start(agent, terms),
    }),
    endCall: (caller, id) => run([caller], 'end_call', arg.address(address[caller]), arg.u64(id)),
    /** The payer and the specialist both sign the word count. */
    endChat: (agent, id, words) => run([agent, 'david'], 'end_chat', arg.u64(id), arg.u64(words)),
    claimTimeout: (id) => run([], 'claim_timeout', arg.u64(id)),
    flagDispute: (agent, id) => run([agent], 'flag_dispute', arg.u64(id)),
    setLimit: (agent, { cap }) => run(['treasury'], 'set_agent_limit', arg.address(address[agent]), arg.i128(toUnits(cap))),
    /** The company offers an hourly rate and David accepts that exact amount. */
    offerRate: (perHour) => run(['treasury'], 'offer_rate', arg.address(address.david), arg.i128(toUnits(perHour))),
    acceptRate: (perHour) => run(['david'], 'accept_rate', arg.address(address.david), arg.i128(toUnits(perHour))),
    /** No new cases. Anything already earned can still be approved or collected. */
    endDeal: () => run(['treasury'], 'end_agreement', arg.address(address.david)),
    getDeal: async () => {
      const d = await view(contractId, 'get_expert', arg.address(address.david));
      return { perHour: toDollars(d.per_hour), offered: toDollars(d.offered), pending: toDollars(d.pending) };
    },
    /** One payment for up to 20 calls and chats the company has reviewed. */
    approve: (ids) => run(['treasury'], 'approve', arg.address(address.david), arg.ids(ids)),
    hold: (id) => run(['treasury'], 'hold', arg.u64(id)),
    giveBack: (id) => run(['david'], 'give_back', arg.u64(id)),
    /** Seven days after the month ends, David can be paid without an approval. */
    collect: (ids) => run([], 'collect', arg.address(address.david), arg.ids(ids)),
    getCall: (id) => view(contractId, 'get_call', arg.u64(id)),
    getLimit: async (agent) => {
      const l = await view(contractId, 'get_agent', arg.address(address[agent]));
      return {
        cap: toDollars(l.daily_cap), spent: toDollars(l.spent),
      };
    },
  };
}
