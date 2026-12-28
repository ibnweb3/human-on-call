// One expert's place at a company: their desk, their own Stellar account, their rate and their end of a call.
// A company has one or more. They work at the same time and share only the AI's wallet and daily cap.
import { CallDesk, receiptFrom } from './call-desk.js';
import { FIRST_RATE } from './kits.js';
import { escrow, usdcBalance } from './stellar.js';
import { pager } from './x402-escalation.js';

const RING_MS = 120_000;
export const LEAD = 'lead'; // the first expert, named on the setup page. The others are invited later

/**
 * @param saved     { id, key, name, role, photo, kit, left }: `key` opens this expert's inbox, `left` means removed
 * @param takeKit   gets this expert their own account, the first time money is involved
 * @param store     saves the company, and this expert with it
 * @param history   the company's cases. Every row says which expert it belongs to
 * @param onEvent   called with (event, state, session) after every change on the desk
 * @param onMoney   called when a saved case or a balance changed
 */
export function openSeat({ saved, env, takeKit, store, history, endpoint, reach, onEvent, onMoney }) {
  const { id } = saved;
  let ringTimer;
  let lastSession = null; // a cancelled call has no ticket left, but its visitor still needs telling
  let claiming = null;

  const seat = {
    id,
    saved,
    chain: null, // set once this expert has their own account
    page: null,
    deal: { perHour: FIRST_RATE, offered: 0, pending: 0 }, // the agreed rate and what they are owed, read from the contract
    balance: 0,
    audioEnd: { customer: null, expert: null }, // which browser holds each end of the call
    usedAt: 0,
    get name() { return saved.name; },
    get first() { return saved.name.split(' ')[0]; },
    /** What a customer may know about them. */
    face: () => ({ name: saved.name, role: saved.role, photo: saved.photo }),
    rows: () => history.rows().filter((r) => (r.expertId ?? LEAD) === id),
    connect,
    claim,
    readMoney,
    recover,
    claiming: () => claiming !== null,
  };

  seat.desk = new CallDesk({
    chain: null,
    rate: () => seat.deal.perHour,
    save: (row) => {
      history.upsert({ expertId: id, ...row });
      onMoney();
    },
    notify: (event, state) => {
      const session = state.ticket?.session ?? lastSession;
      lastSession = session;
      clearTimeout(ringTimer);
      if (event === 'INCOMING_CALL') {
        seat.usedAt = Date.now();
        ringTimer = setTimeout(() => seat.desk.cancel('CALL_UNANSWERED'), RING_MS);
      }
      onEvent(seat, event, state, session);
    },
  });

  function connect() {
    seat.chain = escrow({ ...env, ...saved.kit });
    seat.desk.chain = seat.chain;
    seat.page = pager({ secret: saved.kit.BOT_SECRET, endpoint, reach });
  }

  function claim() {
    if (seat.chain) return null;
    claiming ??= (async () => {
      saved.kit = await takeKit();
      store();
      connect();
      await readMoney();
      onMoney();
    })().finally(() => { claiming = null; });
    return claiming;
  }

  async function readMoney() {
    if (!seat.chain) return;
    [seat.balance, seat.deal] = await Promise.all([usdcBalance(seat.chain.address.david), seat.chain.getDeal()]);
  }

  /** If the server stopped mid-way: settle a chat by its saved word count, or a call once its time limit has passed. */
  async function recover() {
    for (const { callId, mode, source, words = 0 } of seat.rows().filter((r) => r.status === 'active')) {
      if (seat.desk.call.callId === callId) continue;
      try {
        const { hash, closedAt } = await (mode === 'chat' ? seat.chain.endChat(source, callId, words) : seat.chain.claimTimeout(callId));
        history.upsert({ callId, status: 'settled', endTx: hash, settledAt: closedAt, ...receiptFrom(await seat.chain.getCall(callId)) });
      } catch (e) {
        if (e.code === 10) history.upsert({ callId, status: 'settled', ...receiptFrom(await seat.chain.getCall(callId)) });
        else if (e.code === 11) setTimeout(recover, 30_000).unref();
        else console.error(`Could not settle call ${callId}:`, e.message);
      }
      await readMoney().catch(() => {});
      onMoney();
    }
  }

  if (saved.kit) connect();
  return seat;
}

/**
 * Who should take this case? Someone free, starting with the expert named for this kind of problem.
 * Anyone who just turned this customer down comes last, then whoever has waited longest goes first.
 */
export function pickSeat(seats, { named, declined } = {}) {
  const rank = (s) => (s.id === declined ? 2 : s.id === named ? 0 : 1);
  return [...seats].sort((a, b) => rank(a) - rank(b) || a.usedAt - b.usedAt)[0];
}
