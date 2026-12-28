// One company: its settings, its experts, its customers' chats and its payments.
// Spaces share the contract and the test treasury. Nothing else crosses from one to another.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { makeAssistant } from './assistant.js';
import { Chats } from './chats.js';
import { buildCompany, cleanSetup } from './company.js';
import { cost } from '../web/js/pay.js';
import { openHistory } from './history.js';
import { DAILY_CAP } from './kits.js';
import { LEAD, openSeat, pickSeat } from './seat.js';
import { explorer, escrow, usdcBalance } from './stellar.js';

const token = (bytes) => randomBytes(bytes).toString('hex');
const send = (ws, message) => ws.send(JSON.stringify(message));
const sameText = (a, b) => timingSafeEqual(...[a, b].map((t) => createHash('sha256').update(String(t ?? '')).digest()));
const MAX_EXPERTS = 4;
const AWAY_MS = 20_000;
const chatFor = ({ messages, thinking, handoff, customer }) => ({ messages, thinking, handoff: Boolean(handoff), customer });

/**
 * @param saved   what openSpaces keeps on disk: { id, ownerKey, staffKey, setup, kit, site, team }
 * The other values are the same for every company: { env, sample, kits, tickets, endpoint, reach, callsFile, store }
 */
export function openSpace(saved, { env, sample, kits, tickets, endpoint, reach, callsFile, store }) {
  const { id, ownerKey, staffKey } = saved;
  saved.team ??= []; // the experts invited after the first one
  const several = () => saved.team.some((t) => !t.left);
  const build = () => (saved.setup ? buildCompany(saved.setup, { several: several() }) : sample);
  let company = build();
  const history = openHistory(callsFile);
  const clients = new Set();
  const sockets = () => [...clients].filter((c) => c.readyState === c.OPEN);
  const base = escrow(env); // the shared contract and treasury

  // The first expert's name is on the setup page and their account is the company's first set of keys.
  const lead = {
    id: LEAD, key: staffKey,
    get name() { return company.expert.name; },
    get role() { return company.expert.role; },
    get photo() { return company.expert.photo; },
    get kit() { return saved.kit; },
    set kit(kit) { saved.kit = kit; },
  };
  const seatFor = (who) => openSeat({
    saved: who, env, store, history, endpoint, reach, onEvent, onMoney: sendTreasury,
    takeKit: async () => {
      // Everyone after the first uses the same AI wallet, so one daily cap covers the whole team.
      if (who !== lead) await seats[0].claim();
      const kit = await kits.take();
      if (who !== lead) kit.BOT_SECRET = saved.kit.BOT_SECRET;
      return kit;
    },
  });
  const seats = [];
  seats.push(seatFor(lead), ...saved.team.map(seatFor));
  const seatById = (expertId) => {
    const seat = seats.find((s) => s.id === (expertId ?? LEAD));
    if (!seat) throw new Error('That expert could not be found.');
    return seat;
  };
  const hired = () => seats.filter((s) => !s.saved.left);
  const seatWith = (session) => seats.find((s) => s.desk.call.ticket?.session === session);
  const online = (seat) => sockets().some((c) => c.seat === seat && ['both', 'expert'].includes(c.view));

  /** What a visitor may see: their own call without the internal facts, and nothing about anyone else's. */
  function visitorView(session, staff) {
    const seat = seatWith(session);
    if (!seat) return { phase: 'idle' };
    const { ticket, source, summon, startTx, endTx, disputeTx, note, perHour, deposit, ...call } = seat.desk.state();
    const { title, action } = ticket.case;
    const mine = { ...call, expert: seat.face(), ticket: { id: ticket.id, mode: ticket.mode, case: { title, action } } };
    if (staff) return mine; // the demo page plays both sides
    // What the specialist earns is between them and the company.
    const bare = (r) => r && { units: r.units, seconds: r.seconds };
    const { per, maxUnits, maxSecs } = call.terms;
    return { ...mine, terms: { per, maxUnits, maxSecs }, receipt: bare(call.receipt), chatPart: bare(call.chatPart) };
  }
  function staffView(seat) {
    const state = seat.desk.state();
    if (!state.ticket) return state;
    const { session, ...ticket } = state.ticket;
    return { ...state, ticket };
  }
  const viewsFor = (ws) => ({ state: ws.seat ? staffView(ws.seat) : null, mine: visitorView(ws.session, Boolean(ws.seat)) });

  let assistant = makeAssistant({ company, env });
  const chats = new Chats({
    pauseMs: 700, // instant answers read as a glitch
    company,
    assistant: (chat) => assistant(chat),
    notify: (chat) => sockets().filter((c) => c.session === chat.session).forEach((c) => send(c, { type: 'CHAT', chat: chatFor(chat) })),
  });

  function onEvent(seat, event, state, session) {
    if (event === 'CALL_SETTLED') {
      const kind = state.ticket.mode === 'chat' ? 'Chat' : 'Call';
      chats.finish(session, state.messages, `${kind} with ${seat.name} ended. You paid nothing.`, seat.face());
    }
    if (event === 'CALL_DECLINED' || event === 'CALL_UNANSWERED') {
      declined.set(session, seat.id);
      chats.finish(session, null, `${seat.name} can\u2019t answer right now. You can try again, or keep writing here.`);
    }
    // Everyone else only needs to hear about it when this expert's screen changes.
    sockets().filter((c) => c.seat === seat || c.session === session).forEach((c) => send(c, { type: event, ...viewsFor(c) }));
    if (event !== 'MESSAGE') sendTeam();
    if (['CALL_ACCEPTED', 'CALL_SETTLED', 'CALL_DISPUTED', 'INCOMING_CALL'].includes(event)) pushTreasury(seat);
  }

  let treasury = { balance: null, limits: { bot: { cap: DAILY_CAP, spent: 0 } } };
  /** The company reads every saved conversation. An expert gets their own cases, without them. */
  function treasuryFor(ws) {
    if (!(ws.seat || ws.owner)) return null;
    const { deal, balance, chain } = ws.seat ?? seats[0];
    const calls = ws.owner ? history.rows() : ws.seat.rows().map(({ messages, ...row }) => row);
    return { ...treasury, deal, expertBalance: balance, ready: Boolean(chain), calls };
  }
  function sendTreasury() {
    sockets().filter((c) => c.seat || c.owner).forEach((c) => send(c, { type: 'TREASURY', treasury: treasuryFor(c) }));
  }
  /** Who works here and what each of them is doing now. Only the company sees this. */
  const team = () => seats.map((s) => {
    const { phase, ticket } = s.desk.call;
    const live = ['ringing', 'connecting', 'active', 'settling'].includes(phase);
    return {
      id: s.id, ...s.face(), key: s.saved.key, left: Boolean(s.saved.left), online: online(s), ready: Boolean(s.chain), deal: s.deal,
      live: live ? { phase, mode: ticket.mode, title: ticket.case.title, customer: ticket.customer, most: cost(s.desk.terms.maxUnits, s.desk.terms) } : null,
    };
  });
  function sendTeam() {
    sockets().filter((c) => c.owner).forEach((c) => send(c, { type: 'TEAM', team: team() }));
  }
  /** Read the balances again: the company's, and those of the experts whose money may have moved. */
  async function pushTreasury(...changed) {
    try {
      const [balance, bot] = await Promise.all([
        usdcBalance(base.address.treasury), seats[0].chain?.getLimit('bot') ?? treasury.limits.bot, ...changed.map((s) => s.readMoney()),
      ]);
      treasury = { balance, limits: { bot } };
      sendTreasury();
      sendTeam();
    } catch (e) {
      console.error('Could not read the treasury:', e.message);
    }
  }

  const declined = new Map(); // visitor session -> the expert who could not take their case
  const paging = new Map(); // visitor session -> their request that is still being paid for

  /** Finds a free expert for this case, or says why there is none. */
  function choose(ws, ticket) {
    const { session } = ws;
    // The home page shows the customer and the first expert side by side, so the case has to go to that one.
    const here = ws.view === 'both' && ws.seat ? [ws.seat] : hired().filter(online);
    if (!here.length) throw new Error('No specialist is online right now. Please try again later.');
    const taken = new Set([...paging.values()].map((p) => p.seat));
    const free = here.filter((s) => s.desk.free() && !taken.has(s));
    if (!free.length) throw new Error(`${here.length > 1 ? 'Everyone' : here[0].first} is with another customer. Please try again in a few minutes.`);
    return pickSeat(free, { named: company.cases.find((c) => c.id === ticket.case.id)?.expert, declined: declined.get(session) });
  }

  /** The AI pays over x402 to page an expert. If that payment fails, the support desk pays. */
  async function request(ws) {
    const { session } = ws;
    if (paging.has(session)) return;
    const ticket = chats.ticket(session);
    const last = seatWith(session)?.desk;
    if (last && !last.free()) throw new Error('You already have an expert.');
    last?.reset();
    const seat = choose(ws, ticket);
    const { desk } = seat;
    const handoff = randomUUID();
    const asked = { handoff, seat, cancelled: false };
    paging.set(session, asked);
    try {
      await seat.claim();
      if (asked.cancelled) return;
      tickets.set(handoff, { ticket, desk, payTo: seat.chain.address.david });
      await seat.page(handoff);
    } catch (e) {
      if (asked.cancelled) return;
      if (e.refused) throw e;
      console.error(e.message);
      if (!seat.chain) throw new Error('The expert\u2019s account is not ready yet. Please try again in a minute.');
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

  /** Tell the other side that someone is writing. Never what they are writing. */
  function showTyping(seat, from) {
    const { phase, ticket } = seat.desk.call;
    if (phase !== 'active') return;
    sockets().filter((c) => (from === 'expert' ? c.session === ticket.session : c.seat === seat)).forEach((c) => send(c, { type: 'TYPING', from }));
  }

  const forVisitor = {
    async ask({ session }, { text }) { await chats.ask(session, text); },
    async handOver({ session }, message) { chats.handOver(session, message); },
    async request(ws) { await request(ws); },
  };
  // These need a case of the visitor's own. `seat` is the expert who has it.
  const forCaller = {
    async cancel(_ws, _m, { desk }) { desk.cancel(); },
    async hangUp(_ws, _m, { desk }) { await desk.end('customer'); },
    async say(_ws, { text, photo }, { desk }) { desk.say('customer', { text, photo }); },
    async typing(_ws, _m, seat) { showTyping(seat, 'customer'); },
    async askCall(ws, _m, { desk, audioEnd }) { audioEnd.customer = ws; desk.offerCall('customer'); },
    async answerCall(ws, { yes }, { desk, audioEnd }) { if (yes) audioEnd.customer = ws; await desk.answerCall('customer', yes === true); },
    async rate(_ws, { solved }, { desk }) { await desk.verdict(solved === true); },
    async reset(_ws, _m, { desk }) { desk.reset(); },
  };
  // Here `seat` is the expert's own.
  const forStaff = {
    async accept(_ws, _m, { desk }) { await desk.accept(); },
    async offerCall(ws, _m, { desk, audioEnd }) { audioEnd.expert = ws; desk.offerCall('expert'); },
    async takeCall(ws, { yes }, { desk, audioEnd }) { if (yes) audioEnd.expert = ws; await desk.answerCall('expert', yes === true); },
    async decline(_ws, _m, { desk }) { desk.cancel('CALL_DECLINED'); },
    async settle(_ws, _m, { desk }) { await desk.end('expert'); },
    async reply(_ws, { text }, { desk }) { desk.say('expert', { text }); },
    async expertTyping(_ws, _m, seat) { showTyping(seat, 'expert'); },
    async approve(_ws, _m, { desk }) { desk.approve(); },
    async note(_ws, { caseId, text }, seat) { rowsOf(seat.rows(), caseId); seat.desk.addNote(caseId, text); },
    async acceptRate(ws, { perHour }, seat) {
      if (!seat.chain) throw new Error('There is no rate offer to accept yet.');
      await seat.chain.acceptRate(amount(perHour, 1, 2000));
      await done(ws, 'acceptRate', seat);
    },
    /** They agree that a held case should not be paid. */
    async giveBack(ws, { caseId }, seat) {
      await each(rowsOf(seat.rows(), caseId, 'held'), async (id) => ({ pay: 'returned', payTx: (await seat.chain.giveBack(id)).hash }));
      await done(ws, 'giveBack', seat);
    },
    /** The company did not review in time. The contract checks the date, not this server. */
    async collect(ws, _m, seat) {
      const due = seat.rows().filter((r) => r.pay === 'pending' && r.reviewBy * 1000 < Date.now()).map((r) => r.callId);
      if (!due.length) throw new Error('Nothing is ready to collect yet.');
      await payAll(due, seat.chain.collect);
      await done(ws, 'collect', seat);
    },
  };
  /** The team changed, so what customers read about "your expert" may have too. */
  function refreshCompany({ restart = false } = {}) {
    company = build();
    assistant = makeAssistant({ company, env });
    chats.use(company, { restart });
    store();
    sockets().forEach((c) => send(c, { type: 'CONFIG', config: configFor(c) }));
    sendTeam();
  }
  // The company's page: its rate, its budget and its monthly review.
  const forOwner = {
    /** Everything on the setup page. Applies at once, on every website that has this company's line. */
    async saveSetup(ws, { setup }) {
      const restart = !saved.setup;
      saved.setup = cleanSetup(setup);
      refreshCompany({ restart });
      send(ws, { type: 'ACTION_DONE', action: 'saveSetup' });
    },
    /** Another expert gets a private link of their own. Their account is made when money is first involved. */
    async invite(ws, { name, role }) {
      if (!saved.setup) throw new Error('Create your company first.');
      if (hired().length >= MAX_EXPERTS) throw new Error(`A company can have up to ${MAX_EXPERTS} experts for now.`);
      const who = cleanSetup({ name: 'x', expert: { name, role } }).expert;
      if (!who.name) throw new Error('Enter their name first.');
      const added = { id: token(3), key: token(16), name: who.name, role: who.role || 'Support specialist' };
      saved.team.push(added);
      seats.push(seatFor(added));
      refreshCompany();
      send(ws, { type: 'ACTION_DONE', action: 'invite', who: added.name.split(' ')[0] });
    },
    /** No new cases for them. What they already earned stays theirs, and their link still opens their pay page. */
    async letGo(ws, { expertId }) {
      const seat = seatById(expertId);
      if (seat.id === LEAD) throw new Error('Change the name on the setup page instead.');
      if (!seat.desk.free()) throw new Error(`${seat.first} is with a customer. Try again when that case ends.`);
      if (seat.chain) await seat.chain.endDeal();
      seat.saved.left = true;
      refreshCompany();
      await done(ws, 'letGo', seat);
    },
    async setCap(ws, { cap }) {
      await seats[0].claim();
      await seats[0].chain.setLimit('bot', { cap: amount(cap, 0, 500) });
      await done(ws, 'setCap');
    },
    async offerRate(ws, { expertId, perHour }) {
      const seat = seatById(expertId);
      const value = amount(perHour, 1, 2000);
      if (value === seat.deal.perHour && !seat.deal.offered) throw new Error('That is already the agreed rate.');
      await seat.claim();
      await seat.chain.offerRate(value);
      await done(ws, 'offerRate', seat);
    },
    /** Pays exactly the cases the company was looking at, so nothing newer slips in. */
    async approvePay(ws, { cases }) {
      if (!Array.isArray(cases) || !cases.length) throw new Error('There is nothing to approve.');
      const rows = [...new Set(cases)].flatMap((id) => rowsOf(history.rows(), id, 'pending', 'held'));
      const paid = new Set(rows.map((r) => seatById(r.expertId)));
      for (const seat of paid) await payAll(rows.filter((r) => seatById(r.expertId) === seat).map((r) => r.callId), seat.chain.approve);
      await done(ws, 'approvePay', ...paid);
    },
    async holdPay(ws, { caseId, reason }) {
      const why = String(reason ?? '').trim().slice(0, 300);
      if (!why) throw new Error('Say why, so the specialist can answer.');
      const rows = rowsOf(history.rows(), caseId, 'pending');
      await each(rows, async (id) => { await seatById(rows[0].expertId).chain.hold(id); return { pay: 'held', holdReason: why }; });
      await done(ws, 'holdPay');
    },
  };

  const amount = (value, min, max) => {
    const n = Math.round(Number(value) * 100) / 100;
    if (!(n >= min && n <= max)) throw new Error(`Enter an amount between $${min} and $${max}.`);
    return n;
  };
  /** The chat and call that make up a case, optionally only those with a given pay status. */
  function rowsOf(from, caseId, ...pay) {
    const rows = from.filter((r) => r.caseId === caseId && r.status === 'settled' && (!pay.length || pay.includes(r.pay)));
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
  async function done(ws, action, ...changed) {
    await pushTreasury(...changed);
    if (ws.readyState === ws.OPEN) send(ws, { type: 'ACTION_DONE', action, who: changed.map((s) => s.first).join(' and ') });
  }

  function configFor(ws) {
    const { name, suggestions, cases } = company;
    return {
      company: {
        name, suggestions, several: several(), expert: (ws.seat ?? seats[0]).face(), cases: cases.map(({ title, maxWords, maxCallSecs }) => ({ title, maxWords, maxCallSecs })),
      },
      id,
      contractUrl: explorer.contract(base.contractId),
      // Only the company sees its own setup and the private link for its expert.
      ...(ws.seat?.saved.left && { left: true }),
      ...(ws.owner && { setup: saved.setup ?? null, staffKey, site: saved.site ?? null }),
    };
  }

  function join(ws, { session, view, customer, key }) {
    if (ws.view && ws.view !== view) setTimeout(checkAway, AWAY_MS).unref(); // they may have walked away from a live case
    const chat = chats.join(session, customer);
    const owning = ['company', 'setup'].includes(view);
    const wantsStaff = owning || ['both', 'expert'].includes(view);
    // The company's pages have their own key, so a specialist cannot approve their own pay.
    const known = typeof key === 'string';
    const seat = wantsStaff && !owning && known ? seats.find((s) => sameText(key, s.saved.key)) ?? null : null;
    const owner = owning && known && sameText(key, ownerKey);
    const allowed = Boolean(seat) || owner;
    Object.assign(ws, { session, view, seat, owner });
    clients.add(ws);
    send(ws, { type: 'JOINED', ...viewsFor(ws), chat: chatFor(chat), treasury: treasuryFor(ws), team: owner ? team() : null, locked: wantsStaff && !allowed, config: configFor(ws) });
    if (treasury.balance === null && wantsStaff) pushTreasury();
    sendTeam();
  }

  async function handle(ws, message) {
    const { type } = message;
    if (type === 'rtc') {
      // Signaling goes only to the browser that holds the other end of this call.
      const audioEnd = seats.find((s) => Object.values(s.audioEnd).includes(ws))?.audioEnd;
      if (!audioEnd) return;
      const from = ws === audioEnd.customer ? 'customer' : ws === audioEnd.expert ? 'expert' : null;
      const target = from && Object.hasOwn(audioEnd, message.to) ? audioEnd[message.to] : null;
      if (target?.readyState === ws.OPEN) send(target, message);
      return;
    }
    if (Object.hasOwn(forVisitor, type)) return forVisitor[type](ws, message);
    if (Object.hasOwn(forCaller, type)) {
      if (type === 'cancel') cancelPaging(ws.session);
      const seat = seatWith(ws.session);
      if (!seat) {
        if (type === 'cancel') return;
        throw new Error('This call has already ended.');
      }
      return forCaller[type](ws, message, seat);
    }
    if (Object.hasOwn(forOwner, type)) {
      if (!ws.owner) throw new Error('Only the company can do that.');
      return forOwner[type](ws, message);
    }
    if (Object.hasOwn(forStaff, type)) {
      if (!ws.seat) throw new Error('Only the specialist can do that.');
      return forStaff[type](ws, message, ws.seat);
    }
  }

  /** Someone closed their browser. After a short wait, stop the clock so nobody pays for silence. */
  function checkAway() {
    for (const seat of seats) {
      const { desk } = seat;
      const { phase, ticket } = desk.call;
      if (!ticket) continue;
      const visitor = sockets().some((c) => c.session === ticket.session);
      const specialist = sockets().some((c) => c.seat === seat);
      if (visitor && specialist) continue;
      if (['checking', 'ringing'].includes(phase)) desk.cancel();
      if (phase === 'active') desk.end(visitor ? 'customer' : 'expert').catch((e) => console.error('Could not end the call:', e.message));
    }
  }

  if (saved.kit) pushTreasury(...seats).then(() => seats.filter((s) => s.chain).forEach((s) => s.recover()));

  return {
    id,
    join,
    handle,
    leave(ws) {
      clients.delete(ws);
      for (const { audioEnd } of seats) for (const role of ['customer', 'expert']) if (audioEnd[role] === ws) audioEnd[role] = null;
      if (ws.seat) sendTeam();
      setTimeout(checkAway, AWAY_MS).unref();
    },
    openCase: () => seats.some((s) => !s.desk.free()) || history.rows().some((r) => r.status === 'active'),
    busy: () => sockets().length > 0 || seats.some((s) => s.desk.call.phase !== 'idle' || s.claiming()),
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
