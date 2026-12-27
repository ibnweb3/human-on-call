// One company's own support desk: its settings, its expert, its customers' chats and its payments.
// Spaces share the contract and the test treasury. Nothing else crosses from one to another.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { makeAssistant } from './assistant.js';
import { CallDesk, receiptFrom } from './call-desk.js';
import { Chats } from './chats.js';
import { buildCompany, cleanSetup } from './company.js';
import { openHistory } from './history.js';
import { DAILY_CAP, FIRST_RATE } from './kits.js';
import { escrow, explorer, usdcBalance } from './stellar.js';
import { pager } from './x402-escalation.js';

const token = (bytes) => randomBytes(bytes).toString('hex');
const send = (ws, message) => ws.send(JSON.stringify(message));
const sameText = (a, b) => timingSafeEqual(...[a, b].map((t) => createHash('sha256').update(String(t ?? '')).digest()));
const chatFor = ({ messages, thinking, handoff, customer }) => ({ messages, thinking, handoff: Boolean(handoff), customer });

/**
 * @param saved   what openSpaces keeps on disk: { id, ownerKey, staffKey, setup, kit, site }
 * The other values are the same for every company: { env, sample, kits, tickets, endpoint, reach, callsFile, store }
 */
export function openSpace(saved, { env, sample, kits, tickets, endpoint, reach, callsFile, store }) {
  const { id, ownerKey, staffKey } = saved;
  let company = saved.setup ? buildCompany(saved.setup) : sample;
  const history = openHistory(callsFile);
  const clients = new Set();
  const sockets = () => [...clients].filter((c) => c.readyState === c.OPEN);
  const base = escrow(env); // the shared contract and treasury
  let chain = null; // set once this company has its own accounts
  let page = null;

  /** What a visitor may see: their own call without the internal facts, and nothing about anyone else's. */
  function visitorView(session, staff) {
    const { ticket, source, summon, startTx, endTx, disputeTx, note, perHour, deposit, ...call } = desk.state();
    if (!ticket || ticket.session !== session) return { phase: 'idle' };
    const { title, action } = ticket.case;
    const mine = { ...call, ticket: { id: ticket.id, mode: ticket.mode, case: { title, action } } };
    if (staff) return mine; // the demo page plays both sides
    // What the specialist earns is between them and the company.
    const bare = (r) => r && { units: r.units, seconds: r.seconds };
    const { per, maxUnits, maxSecs } = call.terms;
    return { ...mine, terms: { per, maxUnits, maxSecs }, receipt: bare(call.receipt), chatPart: bare(call.chatPart) };
  }
  function staffView() {
    const state = desk.state();
    if (!state.ticket) return state;
    const { session, ...ticket } = state.ticket;
    return { ...state, ticket };
  }
  const viewsFor = (ws) => ({ state: ws.staff ? staffView() : null, mine: visitorView(ws.session, ws.staff) });

  let assistant = makeAssistant({ company, env });
  const chats = new Chats({
    pauseMs: 700, // instant answers read as a glitch
    company,
    assistant: (chat) => assistant(chat),
    notify: (chat) => sockets().filter((c) => c.session === chat.session).forEach((c) => send(c, { type: 'CHAT', chat: chatFor(chat) })),
  });

  const RING_MS = 120_000;
  const AWAY_MS = 20_000;
  let ringTimer;

  let deal = { perHour: FIRST_RATE, offered: 0, pending: 0 }; // the agreed rate and what David is owed, read from the contract
  const desk = new CallDesk({
    chain: null,
    rate: () => deal.perHour,
    save: (row) => {
      history.upsert(row);
      sendTreasury();
    },
    notify: (event, state) => {
      const session = state.ticket?.session ?? lastSession;
      lastSession = session;
      if (event === 'INCOMING_CALL') ringTimer = setTimeout(() => desk.cancel('CALL_UNANSWERED'), RING_MS);
      else clearTimeout(ringTimer);
      if (event === 'CALL_SETTLED') {
        const kind = state.ticket.mode === 'chat' ? 'Chat' : 'Call';
        chats.finish(session, state.messages, `${kind} with ${company.expert.name} ended. You paid nothing.`);
      }
      if (event === 'CALL_DECLINED' || event === 'CALL_UNANSWERED') {
        chats.finish(session, null, `${company.expert.name} can\u2019t answer right now. You can try again, or keep writing here.`);
      }
      // Everyone else only needs to hear about it when the specialist's screen changes.
      sockets().filter((c) => c.staff || c.session === session).forEach((c) => send(c, { type: event, ...viewsFor(c) }));
      if (['CALL_ACCEPTED', 'CALL_SETTLED', 'CALL_DISPUTED', 'INCOMING_CALL'].includes(event)) pushTreasury();
    },
  });
  let lastSession = null; // a cancelled call has no ticket left, but its visitor still needs telling

  let treasury = { balance: null, expertBalance: 0, limits: { bot: { cap: DAILY_CAP, spent: 0 } }, deal };
  /** The company reads the saved conversations. The specialist's page gets the same cases without them. */
  function treasuryFor(ws) {
    if (!(ws.staff || ws.owner)) return null;
    const calls = history.rows();
    return { ...treasury, ready: Boolean(chain), calls: ws.owner ? calls : calls.map(({ messages, ...row }) => row) };
  }
  function sendTreasury() {
    sockets().filter((c) => c.staff || c.owner).forEach((c) => send(c, { type: 'TREASURY', treasury: treasuryFor(c) }));
  }
  async function pushTreasury() {
    try {
      if (!chain) {
        treasury = { ...treasury, balance: await usdcBalance(base.address.treasury) };
        return sendTreasury();
      }
      const [balance, expertBalance, bot, agreed] = await Promise.all([
        usdcBalance(chain.address.treasury), usdcBalance(chain.address.david), chain.getLimit('bot'), chain.getDeal(),
      ]);
      deal = agreed;
      treasury = { balance, expertBalance, limits: { bot }, deal };
      sendTreasury();
    } catch (e) {
      console.error('Could not read the treasury:', e.message);
    }
  }

  function connect() {
    chain = escrow({ ...env, ...saved.kit });
    desk.chain = chain;
    page = pager({ secret: saved.kit.BOT_SECRET, endpoint, reach });
  }
  let claiming = null;
  /** The first time money is involved, this company gets its own expert account and AI wallet. */
  function claim() {
    if (chain) return null;
    claiming ??= (async () => {
      saved.kit = await kits.take();
      store();
      connect();
      await pushTreasury();
    })().finally(() => { claiming = null; });
    return claiming;
  }

  const paging = new Map(); // visitor session -> their request that is still being paid for

  /** The AI pays over x402 to page the specialist. If that payment fails, the support desk pays. */
  async function request(session) {
    if (paging.has(session)) return;
    const ticket = chats.ticket(session);
    if (!sockets().some((c) => c.staff && ['both', 'expert'].includes(c.view))) {
      throw new Error('No specialist is online right now. Please try again later.');
    }
    const handoff = randomUUID();
    const asked = { handoff, cancelled: false };
    paging.set(session, asked);
    try {
      await claim();
      if (asked.cancelled) return;
      tickets.set(handoff, { ticket, desk, payTo: chain.address.david });
      await page(handoff);
    } catch (e) {
      if (asked.cancelled) return;
      if (e.refused) throw e;
      console.error(e.message);
      if (!chain) throw new Error('The expert\u2019s account is not ready yet. Please try again in a minute.');
      const { phase, ticket: current } = desk.call;
      if (tickets.has(handoff)) await desk.escalate('support', ticket); // failed before we were even asked
      else if (phase === 'checking' && current.session === session) await desk.payFrom('support');
    } finally {
      tickets.delete(handoff);
      if (paging.get(session) === asked) paging.delete(session);
    }
  }

  /** Cancelled before the payment even reached us: void the handover, so nobody is charged or called. */
  function cancelPaging(session) {
    const asked = paging.get(session);
    if (!asked) return;
    asked.cancelled = true;
    tickets.delete(asked.handoff);
    paging.delete(session); // they may ask again right away
  }

  // Which browser holds each end of the audio call. Signaling goes only to that browser.
  const audioEnd = { customer: null, expert: null };

  /** Tell the other side that someone is writing. Never what they are writing. */
  function showTyping(session, from) {
    if (desk.call.phase !== 'active') return;
    sockets().filter((c) => (from === 'expert' ? c.session === session : c.staff)).forEach((c) => send(c, { type: 'TYPING', from }));
  }

  const forVisitor = {
    async ask({ session }, { text }) { await chats.ask(session, text); },
    async handOver({ session }, message) { chats.handOver(session, message); },
    async request(ws) { await request(ws.session); },
  };
  // These also need the call on the desk to be the visitor's own.
  const forCaller = {
    async cancel() { desk.cancel(); },
    async hangUp() { await desk.end('customer'); },
    async say(_ws, { text, photo }) { desk.say('customer', { text, photo }); },
    async typing(ws) { showTyping(ws.session, 'customer'); },
    async askCall(ws) { audioEnd.customer = ws; desk.offerCall('customer'); },
    async answerCall(ws, { yes }) { if (yes) audioEnd.customer = ws; await desk.answerCall('customer', yes === true); },
    async rate(_ws, { solved }) { await desk.verdict(solved === true); },
    async reset() { desk.reset(); },
  };
  const forStaff = {
    async accept() { await desk.accept(); },
    async offerCall(ws) { audioEnd.expert = ws; desk.offerCall('expert'); },
    async takeCall(ws, { yes }) { if (yes) audioEnd.expert = ws; await desk.answerCall('expert', yes === true); },
    async decline() { desk.cancel('CALL_DECLINED'); },
    async settle() { await desk.end('expert'); },
    async reply(_ws, { text }) { desk.say('expert', { text }); },
    async expertTyping() { showTyping(desk.call.ticket?.session, 'expert'); },
    async approve() { desk.approve(); },
    async note(_ws, { caseId, text }) { rowsOf(caseId); desk.addNote(caseId, text); },
    async acceptRate(ws, { perHour }) {
      if (!chain) throw new Error('There is no rate offer to accept yet.');
      await chain.acceptRate(amount(perHour, 1, 2000));
      await done(ws, 'acceptRate');
    },
    /** David agrees that a held case should not be paid. */
    async giveBack(ws, { caseId }) {
      await each(rowsOf(caseId, 'held'), async (id) => ({ pay: 'returned', payTx: (await chain.giveBack(id)).hash }));
      await done(ws, 'giveBack');
    },
    /** The company did not review in time. The contract checks the date, not this server. */
    async collect(ws) {
      const due = history.rows().filter((r) => r.pay === 'pending' && r.reviewBy * 1000 < Date.now()).map((r) => r.callId);
      if (!due.length) throw new Error('Nothing is ready to collect yet.');
      await payAll(due, chain.collect);
      await done(ws, 'collect');
    },
  };
  // The company's page: its rate, its budget and its monthly review.
  const forOwner = {
    /** Everything on the setup page. Applies at once, on every website that has this company's line. */
    async saveSetup(ws, { setup }) {
      const restart = !saved.setup;
      saved.setup = cleanSetup(setup);
      company = buildCompany(saved.setup);
      assistant = makeAssistant({ company, env });
      chats.use(company, { restart });
      store();
      sockets().forEach((c) => send(c, { type: 'CONFIG', config: configFor(c) }));
      send(ws, { type: 'ACTION_DONE', action: 'saveSetup' });
    },
    async setCap(ws, { cap }) {
      await claim();
      await chain.setLimit('bot', { cap: amount(cap, 0, 500) });
      await done(ws, 'setCap');
    },
    async offerRate(ws, { perHour }) {
      const value = amount(perHour, 1, 2000);
      if (value === deal.perHour && !deal.offered) throw new Error('That is already the agreed rate.');
      await claim();
      await chain.offerRate(value);
      await done(ws, 'offerRate');
    },
    /** Pays exactly the cases the company was looking at, so nothing newer slips in. */
    async approvePay(ws, { cases }) {
      if (!Array.isArray(cases) || !cases.length) throw new Error('There is nothing to approve.');
      await payAll([...new Set(cases)].flatMap((id) => rowsOf(id, 'pending', 'held').map((r) => r.callId)), chain.approve);
      await done(ws, 'approvePay');
    },
    async holdPay(ws, { caseId, reason }) {
      const why = String(reason ?? '').trim().slice(0, 300);
      if (!why) throw new Error('Say why, so the specialist can answer.');
      await each(rowsOf(caseId, 'pending'), async (id) => { await chain.hold(id); return { pay: 'held', holdReason: why }; });
      await done(ws, 'holdPay');
    },
  };

  const amount = (value, min, max) => {
    const n = Math.round(Number(value) * 100) / 100;
    if (!(n >= min && n <= max)) throw new Error(`Enter an amount between $${min} and $${max}.`);
    return n;
  };
  /** The chat and call that make up a case, optionally only those with a given pay status. */
  function rowsOf(caseId, ...pay) {
    const rows = history.rows().filter((r) => r.caseId === caseId && r.status === 'settled' && (!pay.length || pay.includes(r.pay)));
    if (!rows.length) throw new Error(pay.length ? 'That case is not waiting for payment any more.' : 'That case could not be found.');
    return rows;
  }
  /** One at a time, saving after each, so a failure half way leaves a true record. */
  async function each(rows, change) {
    for (const { callId } of rows) history.upsert({ callId, ...await change(callId) });
  }
  async function payAll(ids, pay) {
    for (let i = 0; i < ids.length; i += 20) {
      const batch = ids.slice(i, i + 20);
      const { hash, closedAt } = await pay(batch);
      batch.forEach((callId) => history.upsert({ callId, pay: 'paid', payTx: hash, paidAt: closedAt }));
    }
  }
  async function done(ws, action) {
    await pushTreasury();
    if (ws.readyState === ws.OPEN) send(ws, { type: 'ACTION_DONE', action });
  }

  function configFor(ws) {
    const { name, suggestions, expert, cases } = company;
    return {
      company: { name, suggestions, expert, cases: cases.map(({ title, maxWords, maxCallSecs }) => ({ title, maxWords, maxCallSecs })) },
      id,
      contractUrl: explorer.contract(base.contractId),
      // Only the company sees its own setup and the private link for its expert.
      ...(ws.owner && { setup: saved.setup ?? null, staffKey, site: saved.site ?? null }),
    };
  }

  function join(ws, { session, view, customer, key }) {
    if (ws.view && ws.view !== view) setTimeout(checkAway, AWAY_MS).unref(); // they may have walked away from a live case
    const chat = chats.join(session, customer);
    const owning = ['company', 'setup'].includes(view);
    const wantsStaff = owning || ['both', 'expert'].includes(view);
    // The company's pages have their own key, so a specialist cannot approve their own pay.
    const allowed = typeof key === 'string' && sameText(key, owning ? ownerKey : staffKey);
    Object.assign(ws, { session, view, staff: wantsStaff && !owning && allowed, owner: owning && allowed });
    clients.add(ws);
    send(ws, { type: 'JOINED', ...viewsFor(ws), chat: chatFor(chat), treasury: treasuryFor(ws), locked: wantsStaff && !allowed, config: configFor(ws) });
    if (treasury.balance === null && wantsStaff) pushTreasury();
  }

  async function handle(ws, message) {
    const { type } = message;
    if (type === 'rtc') {
      const from = ws === audioEnd.customer ? 'customer' : ws === audioEnd.expert ? 'expert' : null;
      const target = from && Object.hasOwn(audioEnd, message.to) ? audioEnd[message.to] : null;
      if (target?.readyState === ws.OPEN) send(target, message);
      return;
    }
    if (Object.hasOwn(forVisitor, type)) return forVisitor[type](ws, message);
    if (Object.hasOwn(forCaller, type)) {
      if (type === 'cancel') cancelPaging(ws.session);
      if (desk.call.ticket?.session !== ws.session) {
        if (type === 'cancel') return;
        throw new Error('This call has already ended.');
      }
      return forCaller[type](ws, message);
    }
    if (Object.hasOwn(forOwner, type)) {
      if (!ws.owner) throw new Error('Only the company can do that.');
      return forOwner[type](ws, message);
    }
    if (Object.hasOwn(forStaff, type)) {
      if (!ws.staff) throw new Error('Only the specialist can do that.');
      return forStaff[type](ws, message);
    }
  }

  /** Someone closed their browser. After a short wait, stop the clock so nobody pays for silence. */
  function checkAway() {
    const { phase, ticket } = desk.call;
    if (!ticket) return;
    const visitor = sockets().some((c) => c.session === ticket.session);
    const specialist = sockets().some((c) => c.staff);
    if (visitor && specialist) return;
    if (['checking', 'ringing'].includes(phase)) desk.cancel();
    if (phase === 'active') desk.end(visitor ? 'customer' : 'expert').catch((e) => console.error('Could not end the call:', e.message));
  }

  /** If the server stopped mid-way: settle a chat by its saved word count, or a call once its time limit has passed. */
  async function recoverOpenCalls() {
    for (const { callId, mode, source, words = 0 } of history.rows().filter((r) => r.status === 'active')) {
      if (desk.call.callId === callId) continue;
      try {
        const { hash, closedAt } = await (mode === 'chat' ? chain.endChat(source, callId, words) : chain.claimTimeout(callId));
        history.upsert({ callId, status: 'settled', endTx: hash, settledAt: closedAt, ...receiptFrom(await chain.getCall(callId)) });
        await pushTreasury();
      } catch (e) {
        if (e.code === 10) history.upsert({ callId, status: 'settled', ...receiptFrom(await chain.getCall(callId)) });
        else if (e.code === 11) setTimeout(recoverOpenCalls, 30_000).unref();
        else console.error(`Could not settle call ${callId}:`, e.message);
      }
    }
  }

  if (saved.kit) {
    connect();
    pushTreasury().then(recoverOpenCalls);
  }

  return {
    id,
    join,
    handle,
    leave(ws) {
      clients.delete(ws);
      for (const role of ['customer', 'expert']) if (audioEnd[role] === ws) audioEnd[role] = null;
      setTimeout(checkAway, AWAY_MS).unref();
    },
    openCase: () => !desk.free() || history.rows().some((r) => r.status === 'active'),
    busy: () => sockets().length > 0 || desk.call.phase !== 'idle' || claiming !== null,
    button: () => ({ id, label: company.label, color: company.color }),
    /** A website loaded this company's line, so tell the company it works. */
    seen(host) {
      const first = saved.site?.host !== host;
      saved.site = { host, at: Date.now() };
      if (first) store();
      sockets().filter((c) => c.owner).forEach((c) => send(c, { type: 'SITE', site: saved.site }));
    },
  };
}

export const newSpace = () => ({ id: token(5), ownerKey: token(16), staffKey: token(16) });
