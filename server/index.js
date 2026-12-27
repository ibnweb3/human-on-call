// Serves the widget and the web app, relays WebRTC signaling and pushes live state.
import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { makeAssistant } from './assistant.js';
import { Chats } from './chats.js';
import { CallDesk, receiptFrom } from './call-desk.js';
import { openHistory } from './history.js';
import { setup } from './setup.js';
import { escrow, explorer, usdcBalance } from './stellar.js';
import { mountEscalation, pager, SUMMON_FEE } from './x402-escalation.js';

console.log('Checking testnet accounts and contract (the first run takes about a minute)');
const env = await setup((m) => console.log(`- ${m}`));
const PORT = Number(env.PORT) || 3000;
const chain = escrow(env);
const history = openHistory(chain.contractId);
const company = JSON.parse(readFileSync(new URL('../company.json', import.meta.url), 'utf8'));

const app = express();
const http = createServer(app);
// Only pages served by this server may connect. Other websites go through the widget's frame.
const wss = new WebSocketServer({
  server: http,
  path: '/ws',
  maxPayload: 512 * 1024,
  verifyClient: ({ origin, req }) => !origin || new URL(origin).host === req.headers.host,
});

const sockets = () => [...wss.clients].filter((c) => c.readyState === c.OPEN);
const send = (ws, message) => ws.send(JSON.stringify(message));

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
const chatFor = ({ messages, thinking, handoff, customer }) => ({ messages, thinking, handoff: Boolean(handoff), customer });

const assistant = makeAssistant({ company, env });
const chats = new Chats({
  pauseMs: 700, // instant answers read as a glitch
  company,
  assistant,
  notify: (chat) => sockets().filter((c) => c.session === chat.session).forEach((c) => send(c, { type: 'CHAT', chat: chatFor(chat) })),
});

const RING_MS = 120_000;
const AWAY_MS = 20_000;
let ringTimer;

let deal = { perHour: 0, offered: 0, pending: 0 }; // the agreed rate and what David is owed, read from the contract
const desk = new CallDesk({
  chain,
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

let treasury = null;
/** The company reads the saved conversations. The specialist's page gets the same cases without them. */
function treasuryFor(ws) {
  if (!treasury || !(ws.staff || ws.owner)) return null;
  const calls = history.rows();
  return { ...treasury, calls: ws.owner ? calls : calls.map(({ messages, ...row }) => row) };
}
function sendTreasury() {
  if (treasury) sockets().filter((c) => c.staff || c.owner).forEach((c) => send(c, { type: 'TREASURY', treasury: treasuryFor(c) }));
}
async function pushTreasury() {
  try {
    const [balance, expertBalance, support, bot, agreed] = await Promise.all([
      usdcBalance(chain.address.treasury), usdcBalance(chain.address.david),
      chain.getLimit('support'), chain.getLimit('bot'), chain.getDeal(),
    ]);
    deal = agreed;
    treasury = { balance, expertBalance, limits: { support, bot }, deal };
    sendTreasury();
  } catch (e) {
    console.error('Could not read the treasury:', e.message);
  }
}

// The widget may be framed by other websites (all of them, or only ALLOWED_SITES).
// Every other page may not, so nobody can disguise the specialist's buttons.
app.use((req, res, next) => {
  const sites = req.path === '/widget' ? (env.ALLOWED_SITES || '*') : '';
  res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${sites}`.trim());
  next();
});

const tickets = new Map(); // one-time handover ids
mountEscalation(app, { desk, payTo: chain.address.david, tickets });
const page = pager({ secret: env.BOT_SECRET, endpoint: `http://127.0.0.1:${PORT}/api/ai-escalate` });

const WEB = fileURLToPath(new URL('../web', import.meta.url));
app.get('/widget', (_req, res) => res.sendFile('index.html', { root: WEB }));
app.use(express.static(WEB));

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
  tickets.set(handoff, ticket);
  paging.set(session, asked);
  try {
    await page(handoff);
  } catch (e) {
    if (asked.cancelled) return;
    if (e.refused) throw e;
    console.error(e.message);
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
const sameText = (a, b) => timingSafeEqual(...[a, b].map((t) => createHash('sha256').update(String(t ?? '')).digest()));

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
  async setCap(ws, { cap }) {
    await chain.setLimit('bot', { cap: amount(cap, 0, 5000) });
    await done(ws, 'setCap');
  },
  async offerRate(ws, { perHour }) {
    const value = amount(perHour, 1, 2000);
    if (value === deal.perHour && !deal.offered) throw new Error('That is already the agreed rate.');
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
  if (!rows.length) throw new Error('That case is not waiting for payment any more.');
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

function join(ws, { session, view, customer, key }) {
  if (ws.view && ws.view !== view) setTimeout(checkAway, AWAY_MS).unref(); // they may have walked away from a live case
  const chat = chats.join(session, customer);
  const owning = view === 'company';
  const wantsStaff = owning || ['both', 'expert'].includes(view);
  // The company's page has its own password, so a specialist cannot approve their own pay.
  const lock = owning ? env.OWNER_KEY || env.STAFF_KEY : env.STAFF_KEY;
  const allowed = !lock || (typeof key === 'string' && sameText(key, lock));
  Object.assign(ws, { session, view, staff: wantsStaff && !owning && allowed, owner: owning && allowed });
  const { name, suggestions, expert, cases } = company;
  send(ws, {
    type: 'JOINED',
    ...viewsFor(ws),
    chat: chatFor(chat),
    treasury: treasuryFor(ws),
    locked: wantsStaff && !allowed,
    config: {
      company: { name, suggestions, expert, cases: cases.map(({ title, maxWords, maxCallSecs }) => ({ title, maxWords, maxCallSecs })) },
      assistant: assistant.kind,
      contractUrl: explorer.contract(chain.contractId),
    },
  });
}

async function handle(ws, message) {
  const { type } = message;
  if (type === 'join') return join(ws, message);
  if (!ws.session) return;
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

wss.on('connection', (ws) => {
  ws.on('message', async (raw) => {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    try {
      if (message) await handle(ws, message);
    } catch (e) {
      send(ws, { type: 'ACTION_FAILED', action: message.type, error: e.message });
    }
  });
  ws.on('close', () => {
    for (const role of ['customer', 'expert']) if (audioEnd[role] === ws) audioEnd[role] = null;
    setTimeout(checkAway, AWAY_MS).unref();
  });
});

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

await pushTreasury();
http.listen(PORT, () => console.log(`- Assistant: ${assistant.kind}\n\nHuman on Call is running: http://localhost:${PORT}\n`));
recoverOpenCalls();
