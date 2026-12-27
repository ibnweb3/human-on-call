// Everything that touches Stellar: reading the contract, and sending calls where
// the relayer pays the network fee and the agent or expert only signs permission.
import {
  Account, Asset, authorizeEntry, BASE_FEE, Contract, Keypair, nativeToScVal,
  Networks, Operation, rpc, scValToNative, TransactionBuilder,
} from '@stellar/stellar-sdk';

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);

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
  5: 'This specialist is not on the vetted list.',
  6: 'The rate is above what the treasury allows for this agent.',
  7: 'Not enough left in today\u2019s cap to cover the deposit for this call.',
  8: 'That call does not exist.',
  9: 'Only the two people on the call can end it.',
  10: 'This call has already been settled.',
  11: 'This call has not reached its time limit yet.',
  12: 'This call is already flagged for review.',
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
  bool: (b) => nativeToScVal(b),
};

const buildTx = (account, op) =>
  new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(op)
    .setTimeout(60)
    .build();

async function simulate(tx) {
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw parseContractError(sim.error);
  return sim;
}

/** Run a contract function without sending it. Also used to test whether a call would pass. */
export async function view(contractId, method, ...args) {
  // Nothing is submitted, so any well-formed account works as the source.
  const source = new Account(USDC.getIssuer(), '0');
  const sim = await simulate(buildTx(source, new Contract(contractId).call(method, ...args)));
  return scValToNative(sim.result.retval);
}

// A relayer account can only send one transaction at a time (sequence numbers), so queue them.
let queue = Promise.resolve();
const inOrder = (job) => {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
};

export async function send(tx, ...signers) {
  tx.sign(...signers);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== 'PENDING') throw new Error(`Stellar did not accept the transaction (${sent.status}).`);
  const done = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 500 });
  if (done.status !== 'SUCCESS') throw new Error(`Transaction ${sent.hash} ended as ${done.status}.`);
  return { hash: sent.hash, result: done.returnValue && scValToNative(done.returnValue), closedAt: Number(done.createdAt) };
}

/**
 * Call a contract. `relayer` is the transaction source and pays the fee. `signer`
 * (optional) approves this one exact call with an auth entry: no gas, no wallet popup.
 */
export function invoke({ relayer, signer, contractId, method, args }) {
  return inOrder(async () => {
    const op = new Contract(contractId).call(method, ...args);
    const account = await server.getAccount(relayer.publicKey());
    let tx = buildTx(account, op);
    let sim = await simulate(tx);

    if (signer) {
      const validUntil = sim.latestLedger + 24; // about two minutes
      const auth = await Promise.all(
        sim.result.auth.map((entry) => authorizeEntry(entry, signer, validUntil, PASSPHRASE)),
      );
      // Simulate again with the signatures in place, so the fee covers checking them.
      const signedOp = Operation.invokeHostFunction({ func: tx.operations[0].func, auth });
      tx = buildTx(await server.getAccount(relayer.publicKey()), signedOp);
      sim = await simulate(tx);
    }
    return send(rpc.assembleTransaction(tx, sim).build(), relayer);
  });
}

export const usdcBalance = async (address) =>
  toDollars(await view(USDC_CONTRACT, 'balance', arg.address(address)));

/** The escrow contract, bound to one deployment and the demo's session keys. */
export function escrow(env) {
  const contractId = env.CONTRACT_ID;
  const keys = Object.fromEntries(
    ['TREASURY', 'MAYA', 'BOT', 'DAVID', 'RELAYER'].map((n) => [n.toLowerCase(), Keypair.fromSecret(env[`${n}_SECRET`])]),
  );
  const address = Object.fromEntries(Object.entries(keys).map(([n, k]) => [n, k.publicKey()]));
  const run = (signer, method, ...args) =>
    invoke({ relayer: keys.relayer, signer: keys[signer], contractId, method, args });
  const startArgs = (agent, t) => [
    arg.address(address[agent]), arg.address(address.david),
    arg.i128(toUnits(t.ratePerSec)), arg.i128(toUnits(t.minFee)), arg.u64(t.maxSecs),
  ];

  return {
    contractId,
    keys,
    address,
    /** Throws the contract's own reason if this agent could not start a call right now. */
    checkStart: (agent, terms) => view(contractId, 'start_call', ...startArgs(agent, terms)),
    startCall: (agent, terms) => run(agent, 'start_call', ...startArgs(agent, terms)),
    endCall: (caller, id) => run(caller, 'end_call', arg.address(address[caller]), arg.u64(id)),
    claimTimeout: (id) => run(null, 'claim_timeout', arg.u64(id)),
    flagDispute: (agent, id) => run(agent, 'flag_dispute', arg.u64(id)),
    setLimit: (agent, cap, rate) =>
      run('treasury', 'set_agent_limit', arg.address(address[agent]), arg.i128(toUnits(cap)), arg.i128(toUnits(rate))),
    getCall: (id) => view(contractId, 'get_call', arg.u64(id)),
    getLimit: async (agent) => {
      const l = await view(contractId, 'get_agent', arg.address(address[agent]));
      return { cap: toDollars(l.daily_cap), spent: toDollars(l.spent), maxRate: toDollars(l.max_rate_per_sec) };
    },
  };
}
