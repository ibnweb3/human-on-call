// Draws the customer, expert and company views, and the widget, from the server's state.
import { clock, connect, costSoFar, txLink, usd } from './stellar-client.js';
import { CallAudio } from './webrtc.js';
import { sampleId, shrink } from './photo.js';
import { animate, bump, snapshot } from './motion.js';
import { countWords } from './words.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const VIEWS = ['customer', 'expert', 'company'];
const WIDGET = location.pathname === '/widget';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let state = null; // the specialist's desk; staff views only
let mine = null; // this visitor's own call
let chat = null; // this visitor's chat with the assistant
let locked = false; // the staff password is needed
let treasury = null;
let config = null;
let receivedAt = 0;
let busy = null; // action waiting on the server
let finding = false; // asked for an expert, and the server is still paying to page them
let expertTab = 'live';
const ends = { customer: null, expert: null }; // audio ends held by this window
const audio = { customer: { status: 'off' }, expert: { status: 'off' } };

const drafts = { expert: '', customer: '' };
let side = 'customer'; // which side a narrow screen shows

const elapsedNow = (s) => s.elapsed + (performance.now() - receivedAt) / 1000;
const most = ({ rate, maxUnits, minFee }) => Math.max(rate * maxUnits, minFee); // what the contract locks
const atLimit = (s) => unitsNow(s) >= s.terms.maxUnits;
const paidInAll = (s) => s.receipt.paid + (s.chatPart?.paid ?? 0);
const inCall = (s) => ['active', 'settling'].includes(s?.phase);
const expertName = () => config.company.expert.name;
const expertFirst = () => expertName().split(' ')[0];
const myPhase = () => (finding ? 'checking' : mine.phase);
const byWord = (s) => s.ticket?.mode === 'chat';
const word = (s) => (byWord(s) ? 'Chat' : 'Call');
const unitsNow = (s) => (byWord(s) ? s.words : elapsedNow(s));
const count = (n, thing) => `${n} ${thing}${n === 1 ? '' : 's'}`;
const price = ({ rate, per }) => `$${rate.toFixed(2)} a ${per}`;
const used = (c) => (c.mode === 'chat' ? count(c.units, 'word') : clock(c.units));

// ---------- Shared pieces ----------

const ICONS = {
  chat: '<path d="M12 4a8 8 0 0 0-6.900 12L4 20l4.100-1.100A8 8 0 1 0 12 4z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>',
  micOff: '<path d="M15 10V6a3 3 0 0 0-5.700-1.300M9 9v2.500a3 3 0 0 0 4.500 2.600M5.500 11.500a6.500 6.500 0 0 0 10.300 5.200M18.500 11.500a6 6 0 0 1-.5 2.300M12 18v3M4 4l16 16"/>',
  sound: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>',
  soundOff: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  hangup: '<path d="M3.500 14.500c4.700-5 12.300-5 17 0l-2.300 2.300-3.200-1.600v-2.400a10 10 0 0 0-6 0v2.400l-3.200 1.600z" fill="currentColor"/>',
  phone: '<path d="M6.500 4h3l1.500 4-2 1.500a11 11 0 0 0 5.500 5.500l1.500-2 4 1.500v3a2 2 0 0 1-2 2A15.500 15.500 0 0 1 4.500 6a2 2 0 0 1 2-2z"/>',
  send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="M8 12.300l2.700 2.700L16 9.500" stroke="#fff"/>',
  bot: '<rect x="5" y="8" width="14" height="10" rx="3"/><path d="M12 8V4.500M9.500 12.500v1M14.500 12.500v1"/>',
};
const icon = (name, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const face = (who, size, customer) => {
  if (who === 'expert') return `<img class="face" src="img/${size > 30 ? 'david-large' : 'david'}.jpg" width="${size}" height="${size}" alt="${esc(expertName())}">`;
  if (who === 'assistant') return `<span class="bot">${icon('bot', 18)}</span>`;
  if (customer.photo) return `<img class="face" src="${esc(customer.photo)}" width="${size}" height="${size}" alt="${esc(customer.name)}">`;
  return `<span class="face letter" style="width:${size}px;height:${size}px;font-size:${size * 0.42}px" aria-hidden="true">${esc(customer.name[0]?.toUpperCase())}</span>`;
};

const button = (action, label, kind = '', attrs = '') =>
  `<button type="button" class="btn ${kind}" data-action="${action}" ${busy ? 'disabled' : ''} ${attrs}>${busy === action ? 'One moment…' : label}</button>`;

const wave = (role) => `<span class="wave" data-wave="${role}" aria-hidden="true">${'<i></i>'.repeat(20)}</span>`;
const stamp = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const out = (hash, label) => `<a href="${txLink(hash)}" target="_blank" rel="noopener">${label}</a>`;

/** Bubbles, like any messaging app: yours on the right, the other person on the left. */
function messageList(viewer, messages, customer, { note = '', typing = false, words = false } = {}) {
  const first = customer.name.split(' ')[0];
  const names = { customer: first, expert: expertFirst(), assistant: viewer === 'expert' ? 'AI assistant' : `${config.company.name} assistant` };
  const lines = messages.map((m, i) => {
    if (m.from === 'event') return `<li class="event">${esc(m.text)}</li>`;
    const own = m.from === viewer;
    const starts = messages[i - 1]?.from !== m.from;
    const ends = messages[i + 1]?.from !== m.from;
    const foot = [ends && stamp(m.at), words && m.from === 'expert' && count(countWords(m.text), 'word')].filter(Boolean).join(' · ');
    return `<li class="${own ? 'own' : 'other'}">
      ${own ? '' : `<span class="pic">${ends ? face(m.from, 24, customer) : ''}</span>`}
      <div>${starts ? `<span class="${own ? 'sr' : 'name'}">${own ? 'You' : esc(names[m.from])}</span>` : ''}
        ${m.photo ? `<img class="photo" src="${esc(m.photo)}" alt="Photo sent by ${esc(first)}">` : `<p class="bubble">${esc(m.text)}</p>`}
        ${foot ? `<time>${foot}</time>` : ''}</div></li>`;
  });
  if (typing) lines.push(`<li class="other is-typing"><span class="pic">${face(typing, 24, customer)}</span><p class="bubble typing"><span class="sr">Writing</span><i></i><i></i><i></i></p></li>`);
  if (note) lines.push(`<li class="event good">${esc(note)}</li>`);
  return `<ul class="chat" data-chat="${viewer}" tabindex="0" aria-label="Messages">${lines.join('')}</ul>`;
}

// Who is writing right now, as told by the server. Forgotten a moment after the last key.
const TYPING_MS = 2500;
const typingTimer = { customer: 0, expert: 0 };
const typingNow = (who) => (typingTimer[who] ? who : false);
function setTyping(who, on) {
  clearTimeout(typingTimer[who]);
  typingTimer[who] = on ? setTimeout(() => setTyping(who, false), TYPING_MS) : 0;
  render();
}
let toldTyping = 0;
function tellTyping(role) {
  if (Date.now() - toldTyping < 1000 || !inCall(role === 'expert' ? state : mine)) return;
  toldTyping = Date.now();
  send(role === 'expert' ? 'expertTyping' : 'typing');
}

const composer = (role, ready, { photo = false, tally = false } = {}) => `
  <form class="composer" data-composer="${role}">
    ${photo ? `<button type="button" class="round" data-action="photo" aria-label="Send an ID or photo" ${ready ? '' : 'disabled'}>${icon('plus', 18)}</button>` : ''}
    <label class="sr" for="say-${role}">Message</label>
    <input id="say-${role}" maxlength="500" autocomplete="off" placeholder="Message" value="${esc(drafts[role])}">
    <button class="round send" aria-label="Send" ${ready ? '' : 'disabled'}>${icon('send', 18)}</button>
    ${tally ? '<p class="tally num" id="tally"></p>' : ''}
  </form>`;

/** What the message being typed would earn. */
function drawTally() {
  const el = $('#tally');
  if (!el || !state) return;
  const { rate, maxUnits } = state.terms;
  const n = countWords(drafts.expert);
  el.textContent = state.words >= maxUnits ? 'You have reached the most this chat can pay.'
    : n ? `${count(n, 'word')}, ${usd(n * rate)}` : `You earn ${price(state.terms)}`;
}

function audioNote(role) {
  const { status, hasMic } = audio[role];
  if (status === 'off') return 'Sound is in the window that took this call';
  if (status === 'connecting') return 'Connecting sound…';
  if (status === 'failed') return 'Sound could not connect. You can still write';
  if (!hasMic) return 'Allow your microphone to speak';
  return '';
}

// ---------- Moving a chat to a call ----------

/** A call is the last step: both have to write first, and then both have to want it. */
function bothWrote(s) {
  const since = s.messages.slice(s.joinedAt);
  return ['customer', 'expert'].every((who) => since.some((m) => m.from === who));
}

/** The question on the screen of whoever was asked, or a short wait for whoever asked. */
function drawCallOffer(role, s) {
  const asker = role === 'expert' ? state.ticket.customer.split(' ')[0] : expertFirst();
  if (s.phase !== 'active' || !s.callOffer) return '';
  if (s.callOffer === role) return `<p class="hint">Waiting for ${esc(asker)} to agree to a call</p>`;
  const answer = role === 'expert' ? 'takeCall' : 'answerCall';
  return `<div class="offer ask"><p><b>${esc(asker)} would like to talk by phone.</b>
    <span class="small muted">${role === 'expert' ? `${price(config.terms.call)}, up to ${usd(s.ticket.case.maxCallSecs * config.terms.call.rate)}` : 'Still free for you'}</span></p>
    ${button(answer, `${icon('phone', 15)}Call`, 'main', 'data-yes="1"')}${button(answer, 'Stay in chat')}</div>`;
}

// ---------- Customer: the phone ----------

const shut = () => (WIDGET ? `<button type="button" class="shut" data-action="shut" aria-label="Close chat">${icon('close', 18)}</button>` : '');
const phoneHead = (pic, title, line, tools = '') => `<header class="app-head">
  ${pic}<div><h1>${title}</h1><p class="num">${line}</p></div>${tools}${shut()}</header>`;
const botHead = () => phoneHead(face('assistant', 32), esc(config.company.name), '<i class="dot"></i>Assistant, replies right away');
const key = (action, glyph, label, kind = '', attrs = '') => `<button type="button" class="key ${kind}" data-action="${action}" ${busy ? 'disabled' : ''} ${attrs}><span>${icon(glyph, 20)}</span>${label}</button>`;

function drawCustomer() {
  const phase = myPhase();
  const { name, role } = config.company.expert;
  if (['checking', 'ringing', 'connecting'].includes(phase)) {
    const line = {
      checking: 'Finding an expert…',
      ringing: `${esc(expertFirst())} is reading your messages`,
      connecting: mine.chatPart || busy === 'answerCall' ? 'Starting the call…' : 'Connecting…',
    }[phase];
    return `<div class="ringing">${shut()}
      <span class="calling">${face('expert', 96)}</span>
      <h1>${esc(name)}</h1><p class="muted">${esc(role)}</p><p class="ring-line">${line}</p>
      <div class="keys">${phase === 'connecting' ? '' : key('cancel', 'hangup', 'Cancel', 'stop')}</div></div>`;
  }
  if (inCall(mine)) {
    const voice = !byWord(mine);
    const end = ends.customer;
    const live = phase === 'active';
    const list = messageList('customer', mine.messages, chat.customer, { typing: typingNow('expert'), note: mine.cleared && mine.ticket.case.action.event });
    const pic = face('expert', 32);
    if (!voice) {
      return `${phoneHead(pic, esc(name), live ? '<i class="dot"></i>Free for you' : 'Ending…',
        button('hangUp', 'End', 'small', live ? '' : 'disabled'))}
        ${list}${drawCallOffer('customer', mine)}
        ${live && !mine.callOffer && bothWrote(mine) ? `<p class="hint">Chat not working? <button type="button" class="link" data-action="askCall" ${busy ? 'disabled' : ''}>Ask for a call</button></p>` : ''}
        ${composer('customer', live, { photo: true })}`;
    }
    const muted = end?.micOn === false;
    const quiet = end?.soundOn === false;
    const note = audioNote('customer');
    return `${phoneHead(pic, esc(name), live ? '<i class="dot"></i><span data-live="time"></span>, free for you' : 'Ending…')}
      <div class="voice">${wave('customer')}${wave('customer')}</div>
      ${note ? `<p class="hint">${note}</p>` : ''}
      ${list}${composer('customer', live, { photo: true })}
      <div class="keys">
        ${key('mute', muted ? 'micOff' : 'mic', muted ? 'Unmute' : 'Mute', muted ? 'on' : '', `data-role="customer" aria-pressed="${muted}" ${end ? '' : 'disabled'}`)}
        ${key('sound', quiet ? 'soundOff' : 'sound', quiet ? 'Sound off' : 'Speaker', quiet ? 'on' : '', `data-role="customer" aria-pressed="${!quiet}" ${end ? '' : 'disabled'}`)}
        ${key('hangUp', 'hangup', 'End', 'stop', live ? '' : 'disabled')}
      </div>`;
  }
  if (phase === 'settled') {
    return `<div class="ringing">${shut()}
      ${face('expert', 72)}
      <h1>${mine.cleared ? esc(mine.ticket.case.action.headline) : `${word(mine)} ended`}</h1>
      <p class="muted">You spent ${clock(mine.receipt.seconds + (mine.chatPart?.seconds ?? 0))} with ${esc(expertFirst())}.<br>You paid nothing.</p>
      <div class="ends">
        ${mine.solved === null ? `<p><b>Did ${esc(expertFirst())} solve it?</b></p>
        <div class="pair">${button('rate', 'Yes', 'main', 'data-yes="1"')}${button('rate', 'No', 'main')}</div>`
    : `<p class="small muted">${mine.solved ? 'Thanks. Glad it’s sorted.' : 'Thanks for telling us. The company will review this one.'}</p>`}
        ${button('reset', 'Back to chat', 'plain')}
      </div></div>`;
  }
  const fresh = !chat.messages.some((m) => m.from === 'customer');
  return `${botHead()}
    ${messageList('customer', chat.messages, chat.customer, { typing: chat.thinking && 'assistant' })}
    ${fresh ? `<div class="chips">${config.company.suggestions.map((q) => `<button type="button" data-suggest="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
    ${chat.handoff && !chat.thinking ? `<div class="offer">
      ${face('expert', 36)}<div><b>${esc(name)}</b><span class="small muted">Free for you</span></div>
      ${button('request', `${icon('chat', 15)}Chat with ${esc(expertFirst())}`, 'main')}</div>` : ''}
    ${composer('customer', !chat.thinking)}`;
}

// ---------- Expert: the browser window ----------

const caller = () => ({ name: state.ticket.customer, photo: state.ticket.photo });
const rows = (list) => `<dl class="rows num">${list.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

/** The money side of the desk. It changes with each step; the conversation stays put beside it. */
function drawRail() {
  const { phase, terms, receipt, summon } = state;
  const voice = !byWord(state);
  const kind = word(state).toLowerCase();
  const job = state.ticket.case;
  const steps = `<div class="todo"><h3>What to do</h3><ol>${job.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>`;
  if (phase === 'ringing') {
    return `<h2>${esc(job.title)}</h2>
      ${rows([
        ['You earn', price(terms)], ['At least', usd(terms.minFee)], ['At most', usd(most(terms))],
        ['Paid by', state.source === 'bot' ? 'The company’s AI' : 'Support desk'],
        summon && ['For reading this', out(summon.tx, `${usd(summon.fee)} paid`)],
      ])}
      ${state.ticket.facts.length ? `<ul class="facts">${state.ticket.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
      <div class="ends">${button('accept', `Accept ${kind}`, 'go')}${button('decline', 'Decline')}</div>`;
  }
  if (phase === 'connecting') {
    return `<h2>Locking ${usd(most(terms))}</h2>
      <p class="muted small">Your pay is being set aside on Stellar before you start. This takes a few seconds.</p>`;
  }
  if (phase === 'settled') {
    const { chatPart, solved } = state;
    return `<h2>Paid to you</h2><p class="big good num">${usd(paidInAll(state))}</p>
      ${rows([
        chatPart && [`Chat, ${count(chatPart.units, 'word')}`, usd(chatPart.paid)],
        voice ? ['Call time', clock(receipt.units)] : ['Your words', receipt.units],
        chatPart && ['Call', usd(receipt.paid)],
        ['Sent back', usd(receipt.refund + (chatPart?.refund ?? 0))],
        ['Solved?', solved === null ? 'Waiting for the customer' : solved ? 'Yes' : 'No, in review'],
      ])}
      <p class="links">${out(state.endTx, 'See the payment')}${chatPart ? out(chatPart.endTx, 'Chat payment') : ''}${out(state.startTx, 'Deposit')}${summon ? out(summon.tx, 'Paging fee') : ''}${state.disputeTx ? out(state.disputeTx, 'Review flag') : ''}</p>`;
  }
  const end = voice ? ends.expert : null;
  const note = voice ? audioNote('expert') : '';
  const cap = usd(most(terms));
  return `<h2>You’ve earned</h2><p class="big good num" data-live="cost"></p>
    ${rows([
      voice ? ['Call time', '<span data-live="time"></span>'] : ['Your words', `${state.words} of ${terms.maxUnits}`],
      ['Rate', price(terms)], ['Most this can pay', cap],
      state.chatPart && ['Chat, already paid', usd(state.chatPart.paid)],
    ])}
    <p class="small limit" data-live="limit" hidden>You’ve reached the most this can pay. Please finish up.</p>
    ${voice ? '' : steps}
    ${voice ? `<div class="voice">${wave('expert')}${wave('expert')}</div>${note ? `<p class="hint">${note}</p>` : ''}` : ''}
    ${voice ? steps : ''}
    <div class="ends">
      ${end ? `<div class="pair">
        ${button('mute', `${icon(end.micOn ? 'mic' : 'micOff', 15)}${end.micOn ? 'Mute' : 'Unmute'}`, '', `data-role="expert" aria-pressed="${!end.micOn}"`)}
        ${button('sound', `${icon(end.soundOn ? 'sound' : 'soundOff', 15)}${end.soundOn ? 'Sound' : 'Off'}`, '', `data-role="expert" aria-pressed="${!end.soundOn}"`)}</div>` : ''}
      ${!job.action ? '' : state.cleared ? `<button class="btn" disabled>${esc(job.action.done)}</button>` : button('approve', esc(job.action.label), '', phase === 'active' ? '' : 'disabled')}
      ${!voice && phase === 'active' && !state.callOffer && bothWrote(state) ? button('offerCall', 'Suggest a call') : ''}
      ${phase === 'settling' ? '<button class="btn" disabled>Paying you…</button>' : button('settle', `End ${kind} and get paid`, 'stop')}
      ${state.error ? `<p class="small" role="alert">${esc(state.error)}</p>` : ''}
    </div>`;
}

function drawLive() {
  if (!state.ticket || state.phase === 'checking') return `<div class="empty">${face('expert', 56)}<h2>You’re online as ${esc(expertFirst())}</h2><p class="muted">When a customer needs a person, their case opens here.</p></div>`;
  const live = state.phase === 'active';
  return `<div class="desk">
    <section class="thread" aria-label="Conversation">
      <header class="person">${face('customer', 32, caller())}<div><b>${esc(state.ticket.customer)}</b><span class="small muted">${esc(state.ticket.reason || state.ticket.summary || 'Passed on by the assistant')}</span></div></header>
      ${messageList('expert', state.messages, caller(), { typing: inCall(state) && typingNow('customer'), note: state.cleared && state.ticket.case.action.event, words: byWord(state) })}
      ${drawCallOffer('expert', state)}
      ${inCall(state) ? composer('expert', live, { tally: byWord(state) }) : ''}
    </section>
    <aside class="rail" aria-label="Your pay">${drawRail()}</aside>
  </div>`;
}

const settledCalls = () => (treasury?.calls ?? []).filter((c) => c.status === 'settled');
const payerName = (c) => (c.source === 'bot' ? 'AI assistant' : 'Support desk');
const when = (c) => (c.startedAt ? new Date(c.startedAt * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not recorded');
const paidToday = () => settledCalls()
  .filter((c) => c.settledAt && new Date(c.settledAt * 1000).toDateString() === new Date().toDateString())
  .reduce((sum, c) => sum + c.paid, 0);

const verdict = (c) => (c.solved === undefined ? (c.disputed ? 'In review' : 'Not answered') : c.solved ? 'Yes' : 'No, in review');

const table = (title, head, rows, none) => `
  <div class="card wide"><h1 class="card-title">${title}</h1>
  ${rows.length ? `<div class="table"><table class="num"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="row muted">${none}</p>`}</div>`;

const drawHistory = () => table('Past calls and chats',
  '<th>Started</th><th>Problem</th><th>Type</th><th class="r">Billed</th><th class="r">Earned</th><th>Solved</th>',
  settledCalls().map((c) => `<tr><td>${when(c)}</td><td>${esc(c.case ?? 'Not recorded')}</td><td>${c.mode === 'chat' ? 'Chat' : 'Call'}</td><td class="r">${used(c)}</td><td class="r">${usd(c.paid)}</td><td>${verdict(c)}</td></tr>`),
  'No calls yet.');

const drawPayouts = () => `
  <div class="duo">
    <div class="card"><div class="row"><p class="muted">Paid today</p><p class="big num">${usd(paidToday())}</p></div></div>
    <div class="card"><div class="row"><p class="muted">In your wallet</p><p class="big num">${treasury ? usd(treasury.expertBalance) : '…'}</p></div></div>
  </div>
  ${table('Payouts', '<th>Started</th><th class="r">Amount</th><th>Transaction</th>',
    settledCalls().map((c) => `<tr><td>${when(c)}</td><td class="r">${usd(c.paid)} USDC</td><td>${c.endTx ? out(c.endTx, 'View on Stellar') : 'Not recorded'}</td></tr>`),
    'No payouts yet.')}`;

const drawLock = () => `<header class="site-head"><p class="brand">${icon('chat', 21)}Human on Call</p></header>
  <div class="body"><form class="card" id="lock-form"><div class="row stack">
    <h1>Staff sign-in</h1>
    <div><label for="staff-key">Password</label><input id="staff-key" type="password" autocomplete="current-password" required></div>
    <button class="btn main">Sign in</button></div></form></div>`;

function drawExpert() {
  if (locked) return drawLock();
  const tabs = [['live', state.phase === 'ringing' ? 'Inbox (1)' : 'Inbox'], ['history', 'History'], ['payouts', 'Payouts']];
  return `
    <header class="site-head">
      <div class="tabs" role="tablist" aria-label="Expert pages">${tabs.map(([id, label]) =>
        `<button role="tab" id="tab-${id}" data-tab="${id}" aria-controls="expert-body" aria-selected="${id === expertTab}" tabindex="${id === expertTab ? 0 : -1}" class="num">${label}</button>`).join('')}</div>
      <p class="small muted num">${usd(paidToday())} today</p>
    </header>
    <div class="body ${expertTab === 'live' ? 'flush' : ''}" id="expert-body" role="tabpanel" aria-labelledby="tab-${expertTab}">${{ live: drawLive, history: drawHistory, payouts: drawPayouts }[expertTab]()}</div>`;
}

// ---------- Company ----------

const capMeter = (name, l) => `
  <div><b>${name}</b>
    <div class="meter" role="meter" aria-label="${name}, used today" aria-valuemin="0" aria-valuemax="${l.cap}" aria-valuenow="${l.spent}"><i style="width:${l.cap ? Math.min(l.spent / l.cap, 1) * 100 : 0}%"></i></div>
    <p class="small muted num">${usd(l.spent)} of ${usd(l.cap)} used today</p></div>`;

const snippet = () => `<script src="${location.origin}/widget.js" data-name="Customer name" data-reference="Ticket id" async></script>`;
const drawInstall = () => `<div class="card wide" style="margin-bottom:18px"><h1 class="card-title">Add it to your website</h1><div class="row stack">
  <p>Paste this line before <code>&lt;/body&gt;</code> on any page. Edit <code>company.json</code> to change the name, the help answers and when to hand over.</p>
  <pre tabindex="0"><code>${esc(snippet())}</code></pre>
  <p>${button('copy', 'Copy the line', 'main')} <a class="btn" href="/example.html" target="_blank" rel="noopener">See it on a sample website</a></p>
  <p class="small muted">${{ 'built-in': 'Answers now come from simple keyword matching, not an AI model. Connect your own bot or model in .env.', bot: 'Answers come from your own bot.', model: 'Answers come from the AI model you connected.' }[config.assistant]}</p>
</div></div>`;

/** The most each kind of problem can cost, next to what it usually costs, so slow work stands out. */
function drawLimits(calls) {
  const { chat: byChat, call: byCall } = config.terms;
  const usual = (title, mode) => {
    const paid = calls.filter((c) => c.status === 'settled' && c.case === title && c.mode === mode).map((c) => c.paid);
    return paid.length ? usd(paid.reduce((a, b) => a + b, 0) / paid.length) : 'None yet';
  };
  return `${table('Most you can pay for each problem',
    '<th>Problem</th><th class="r">Chat limit</th><th class="r">Usual chat</th><th class="r">Call limit</th><th class="r">Usual call</th>',
    config.company.cases.map(({ title, maxWords, maxCallSecs }) => `<tr><td>${esc(title)}</td>
      <td class="r">${usd(maxWords * byChat.rate)}</td><td class="r">${usual(title, 'chat')}</td>
      <td class="r">${usd(maxCallSecs * byCall.rate)}</td><td class="r">${usual(title, 'call')}</td></tr>`))}
    <p class="small muted under">The contract can’t pay more than the limit. Change the limits in <code>company.json</code>.</p>`;
}

function drawCompany() {
  if (locked) return drawLock();
  const head = '<header class="site-head"><p class="brand">Your company</p></header>';
  if (!treasury) return `${head}<div class="body"><p class="empty muted">Reading balances from Stellar…</p></div>`;
  const { balance, limits, calls } = treasury;
  return `${head}<div class="body">
    ${drawInstall()}
    <div class="duo">
      <div class="card"><h1 class="card-title">Company balance</h1><div class="row stack">
        <p class="big num">${usd(balance)}</p>
        <p class="small muted">USDC on Stellar Testnet. <a href="${esc(config.contractUrl)}" target="_blank" rel="noopener">View the escrow contract</a></p>
        <form class="cap-form" id="cap-form">
          <div><label for="cap">AI assistant daily cap ($)</label>
          <input id="cap" type="number" inputmode="decimal" min="0" max="500" step="0.01" required value="${limits.bot.cap}"></div>
          <button class="btn" ${busy ? 'disabled' : ''}>${busy === 'setCap' ? 'Saving…' : 'Save cap'}</button>
        </form></div></div>
      <div class="card"><h2 class="card-title">Spending today</h2><div class="row stack">
        ${capMeter('Support desk', limits.support)}${capMeter('AI assistant', limits.bot)}
        <p class="small muted">The contract enforces these caps. The support desk only pays if the assistant’s x402 payment fails. A live call counts its full deposit until it settles. Caps reset at midnight UTC.</p></div></div>
    </div>
    ${drawLimits(calls)}
    ${table('Calls and chats', '<th>No.</th><th>Started</th><th>Problem</th><th>Type</th><th>Paid by</th><th class="r">Billed</th><th class="r">Paid</th><th class="r">Returned</th><th>Solved</th><th>On Stellar</th>',
      calls.map((c) => {
        const done = c.status === 'settled';
        return `<tr><td>${c.callId}</td><td>${when(c)}</td><td>${esc(c.case ?? 'Not recorded')}</td><td>${c.mode === 'chat' ? 'Chat' : 'Call'}</td><td>${payerName(c)}</td><td class="r">${done ? used(c) : 'Live'}</td>
          <td class="r">${done ? usd(c.paid) : ''}</td><td class="r">${done ? usd(c.refund) : ''}</td><td>${done ? verdict(c) : ''}</td>
          <td>${c.startTx ? out(c.startTx, 'Deposit') : ''} ${c.endTx ? out(c.endTx, 'Settlement') : ''}</td></tr>`;
      }), 'No calls yet.')}
  </div>`;
}

const drawTop = () => `<a class="brand" href="#">${icon('chat', 20)}Human on Call</a>
  <nav>${currentView() === 'both' ? '' : '<a href="#">Try it live</a>'}<a href="/example.html" target="_blank" rel="noopener">Sample website</a><a href="#company">For your website</a></nav>`;

/** One line that says what to do next, because the person trying it plays both sides. */
function drawGuide() {
  const phase = myPhase();
  const first = esc(expertFirst());
  const flip = (to, label) => `<button type="button" class="flip" data-side="${to}">${label}</button>`;
  if (phase === 'checking') return `The AI is paying ${first} $0.10 to look at your case.`;
  if (phase === 'ringing') return `Now you’re ${first}. Read the problem, then accept. ${flip('expert', 'Go to the expert side')}`;
  if (phase === 'connecting') return `Locking ${usd(most(mine.terms))} on Stellar. That is the most ${first} can earn on this ${word(mine).toLowerCase()}.`;
  if (phase === 'active') {
    if (!byWord(mine)) return `${first} earns ${price(mine.terms)}, up to ${usd(most(mine.terms))}. End the call from either side.`;
    if (mine.callOffer) return `${mine.callOffer === 'expert' ? first : 'The customer'} asked for a call. It starts only if the other side agrees. ${mine.callOffer === 'expert' ? flip('customer', 'Answer as the customer') : flip('expert', `Answer as ${first}`)}`;
    const last = mine.messages.slice(mine.joinedAt).at(-1)?.from;
    if (!last) return `As ${first}, follow “What to do” and write the first message. ${flip('expert', 'Go to the expert side')}`;
    if (last === 'expert') return `Now answer as the customer. Make up the details. ${flip('customer', 'Go to the customer side')}`;
    return `Reply as ${first}, fix the problem, then end the chat. If chat isn’t enough, either side can ask for a call. ${flip('expert', 'Go to the expert side')}`;
  }
  if (phase === 'settling') return `Paying ${first} on Stellar.`;
  if (phase === 'settled') {
    const { receipt } = mine;
    const { chatPart } = mine;
    const work = `${chatPart ? `${count(chatPart.units, 'word')} and ` : ''}${count(receipt.units, byWord(mine) ? 'word' : 'second')}`;
    return `${first} was paid ${usd(paidInAll(mine))} for ${work}${!chatPart && receipt.paid <= mine.terms.minFee ? ' (the minimum)' : ''}. ${mine.solved === null ? `As the customer, say if it was solved. ${flip('customer', 'Go to the customer side')}` : ''} ${state?.endTx ? out(state.endTx, 'See it on Stellar') : ''}`;
  }
  if (chat.handoff) return `Tap “Chat with ${first}” on the phone. ${flip('customer', 'Go to the customer side')}`;
  return chat.messages.some((m) => m.from === 'customer') ? 'You’re the customer. Tell the assistant what went wrong.'
    : 'You play both sides. Start as the customer: pick a problem on the phone, or write your own.';
}

const drawSwitch = () => [['customer', 'Customer'], ['expert', 'Expert']].map(([id, label]) =>
  `<button type="button" data-side="${id}" aria-pressed="${side === id}">${label}${id === 'expert' && state?.phase === 'ringing' ? '<i class="dot"></i><span class="sr">, someone is waiting</span>' : ''}</button>`).join('');

const drawMore = () => `
  <div class="why"><h2>The problem with paying by the month</h2>
    <p>Some questions need an expert: a transfer on hold, a medical bill, a contract. They don’t come all day, but a monthly salary runs all day. So companies pay for the waiting as well as the work, or they hire nobody and leave customers in a queue.</p>
    <p>Here an expert is paid when they help. A five-minute call costs $9. A day with no hard questions costs nothing.</p></div>
  <div class="why"><h2>What stops an expert dragging it out</h2>
    <p><b>A limit for each kind of problem.</b> A transfer on hold can earn at most $5.00 by chat and $7.20 by call. Only that much is locked, so the contract can’t pay more.</p>
    <p><b>Chat first.</b> A call starts only after both have written, and only if both agree.</p>
    <p><b>The customer has the last word.</b> They say if it was solved. A “no” is recorded on Stellar for the company to review. It doesn’t take the money back.</p></div>
  <div><h2>What it costs</h2>${rows([
    ['Call', '$0.03 a second'], ['Chat', '$0.05 for each word the expert writes'], ['Minimum', '$1.50 a case'], ['The customer', 'Pays nothing'],
  ])}<p class="small muted">Payments here are real transactions on Stellar’s test network, using test USDC.</p></div>
  <div><h2>Add it to your website</h2><pre tabindex="0"><code>${esc(snippet())}</code></pre>
  <p>${button('copy', 'Copy the line', 'main')} <a class="btn" href="#company">Set it up</a></p></div>`;

// ---------- Drawing ----------

const drawn = new Map();

/** Replace a region only when it changed, keeping what is typed, the focus and the scroll. */
function paint(sel, html) {
  if (drawn.get(sel) === html) return;
  drawn.set(sel, html);
  const el = $(sel);
  const active = el.contains(document.activeElement) ? document.activeElement : null;
  const id = active?.id;
  const action = active?.dataset.action;
  const cursor = active?.matches('input:not([type=number])') ? [active.selectionStart, active.selectionEnd] : null;
  const before = snapshot(el);
  el.innerHTML = html;
  const again = (id && document.getElementById(id)) || (action && $(`[data-action="${action}"]`, el));
  again?.focus({ preventScroll: true });
  if (cursor && again) again.setSelectionRange(...cursor);
  animate(el, before);
}

const currentView = () => {
  const hash = location.hash.slice(1);
  return WIDGET ? 'widget' : VIEWS.includes(hash) ? hash : 'both';
};

function render() {
  if (!config) return;
  const view = document.body.dataset.view = currentView();
  if (!state && !locked && ['both', 'expert', 'company'].includes(view)) return; // waiting to rejoin
  const shown = { customer: ['both', 'customer', 'widget'], expert: ['both', 'expert'], company: ['company'] };
  if (shown.customer.includes(view)) paint('#view-customer', drawCustomer());
  if (shown.expert.includes(view)) paint('#view-expert', drawExpert());
  if (shown.company.includes(view)) paint('#view-company', drawCompany());
  if (!WIDGET) paint('#top', drawTop());
  if (view === 'both') {
    document.body.dataset.side = side;
    paint('#guide', drawGuide());
    paint('#switch', drawSwitch());
    paint('#more', drawMore());
  }
  $('#address').textContent = `${location.host}/#expert`;
  const title = { widget: 'Chat', customer: 'Customer', expert: 'Expert', company: 'Your company' }[view];
  document.title = `${state?.phase === 'ringing' ? 'Incoming: ' : ''}${title ? `${title} | ` : ''}Human on Call`;
  tick();
}

let lastCost = '';
function tick() {
  $('#phone-time').textContent = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/ [AP]M/, '');
  drawTally();
  for (const [where, s] of [['#view-customer', mine], ['#view-expert', state]]) {
    if (!inCall(s)) continue;
    const elapsed = elapsedNow(s);
    $$(`${where} [data-live="time"]`).forEach((el) => { el.textContent = clock(elapsed); });
    $$(`${where} [data-live="cost"]`).forEach((el) => {
      const cost = usd(costSoFar(unitsNow(s), s.terms));
      if (byWord(s) && lastCost && cost !== lastCost) bump(el);
      lastCost = el.textContent = cost;
    });
    $$(`${where} [data-live="limit"]`).forEach((el) => { el.hidden = !atLimit(s); });
  }
}
setInterval(tick, 250);

// The waves show the last second or so of the voice each side is hearing.
const heard = { customer: [], expert: [] };
const SHAPE = Array.from({ length: 20 }, (_, i) => 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)));
function drawWave(role, level) {
  const levels = heard[role];
  levels.push(level);
  if (levels.length > 60) levels.shift();
  $$(`[data-wave="${role}"]`).forEach((el, right) => {
    [...el.children].forEach((bar, i) => {
      const age = right ? i : 19 - i; // newest sound sits next to the middle
      const value = levels[levels.length - 1 - age * 3] ?? 0;
      bar.style.transform = `scaleY(${Math.max(0.07, Math.min(1, value * 1.3) * SHAPE[i])})`;
    });
  });
}

let noticeTimer;
function notice(text) {
  const el = $('#notice');
  el.textContent = text ?? '';
  el.hidden = !text;
  clearTimeout(noticeTimer);
  if (text) noticeTimer = setTimeout(notice, 8000);
}

// ---------- Audio ----------

const wantsCall = new Set(); // sides of this window that asked for a call or agreed to one

function takeEnd(role) {
  ends[role]?.close();
  heard[role] = [];
  ends[role] = new CallAudio({
    role,
    send: (data) => send('rtc', data),
    onStatus: (status, hasMic) => { audio[role] = { status, hasMic }; render(); },
    onLevel: (level) => drawWave(role, level),
  });
}

function startAudio() {
  const both = Boolean(ends.customer && ends.expert);
  for (const end of Object.values(ends)) {
    if (!end) continue;
    if (both) end.setSound(false); // both sides in one window would echo
    end.start();
  }
  if (both) notice('Both sides are in this window, so sound is off to stop an echo. Open the expert side in its own window to hear the call.');
}

function dropAudio() {
  for (const role of ['customer', 'expert']) {
    ends[role]?.close();
    ends[role] = null;
    audio[role] = { status: 'off' };
  }
}

// ---------- Messages from the server ----------

const ANNOUNCE = {
  INCOMING_CALL: 'Asking the specialist.',
  CALL_ACCEPTED: 'Connected.',
  CALL_OFFERED: 'A phone call was suggested.',
  CALL_OFFER_DECLINED: 'Staying in the chat.',
  CALL_DECLINED: 'The specialist can’t answer right now.',
  CALL_UNANSWERED: 'The specialist didn’t answer.',
  CALL_CANCELLED: 'Call cancelled.',
  HOLD_CLEARED: 'The specialist fixed the problem.',
  CALL_SETTLED: 'Call ended and settled on Stellar.',
};

function onMessage(message) {
  const { type } = message;
  if (type === 'rtc') return ends[message.to]?.receive(message);
  if (type === 'TYPING') return setTyping(message.from, true);
  if (type === 'CHAT') { ({ chat } = message); if (busy === 'ask') busy = null; return render(); }
  if (type === 'TREASURY') { ({ treasury } = message); return render(); }
  if (type === 'CAP_CHANGED') { if (busy === 'setCap') notice('Daily cap saved on Stellar.'); busy = null; return render(); }
  if (type === 'ACTION_FAILED') {
    busy = null;
    if (message.action === 'request') finding = false;
    render();
    return notice(message.error);
  }

  ({ state, mine } = message);
  receivedAt = performance.now();
  if (mine.phase !== 'idle' || type === 'JOINED') finding = false;
  if (type !== 'MESSAGE') busy = null;
  if (type === 'JOINED') {
    ({ treasury, config, chat, locked } = message);
    if (locked && staffKey()) { keep('hoc-staff', ''); notice('That password is not right.'); }
    if (WIDGET && !greeted) { greeted = true; tellHost('ready'); }
  }
  if (type === 'INCOMING_CALL') expertTab = 'live';
  const call = state?.ticket ? state : mine;
  if (type === 'MESSAGE') {
    const { from } = call.messages.at(-1);
    clearTimeout(typingTimer[from]);
    typingTimer[from] = 0;
  }
  // The microphone opens once both agreed, and only in the windows where they did.
  if (type === 'CALL_CONNECTING') for (const role of wantsCall) takeEnd(role);
  if (['CALL_CONNECTING', 'CALL_OFFER_DECLINED', 'CALL_SETTLING'].includes(type)) wantsCall.clear();
  if (type === 'SETTLE_FAILED' && call.ticket.mode === 'chat') dropAudio();
  if (type === 'CALL_SETTLED' && call.error) notice(call.error);
  if (type === 'CALL_ACCEPTED') {
    lastCost = '';
    drafts.customer = '';
    if (call.ticket.mode === 'call') startAudio();
  }
  if (!finding && ['idle', 'settling', 'settled'].includes(call.phase)) dropAudio();
  if (type === 'CALL_FAILED') notice(call.error ?? 'The call could not start. Please try again.');
  if (ANNOUNCE[type]) $('#announce').textContent = ANNOUNCE[type];
  render();
}

// ---------- Who is here ----------

const keep = (key, value) => { try { sessionStorage.setItem(key, value); } catch { /* storage is off */ } };
const kept = (key) => { try { return sessionStorage.getItem(key); } catch { return null; } };
const staffKey = () => kept('hoc-staff') || undefined;
const session = kept('hoc-session') || crypto.randomUUID();
keep('hoc-session', session);
let visitor = {};
let greeted = false;
const join = () => send('join', { session, view: currentView(), customer: visitor, key: staffKey() });

// Only the page that embeds the widget may identify the visitor or hand over a chat.
const tellHost = (type) => parent !== window && parent.postMessage({ hoc: true, type }, '*');
if (WIDGET) {
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data?.hoc) return;
    if (e.data.type === 'identify') { visitor = e.data.customer ?? {}; join(); }
    if (e.data.type === 'handOver') send('handOver', { reason: e.data.reason, messages: e.data.messages, case: e.data.case });
  });
}

const send = connect({
  onMessage,
  onOpen: () => { notice(null); join(); },
  onClose: () => { notice('Lost the connection to the server. Reconnecting…'); },
});

function act(type, data) {
  if (!send(type, data)) return notice('Not connected to the server. Trying again now.');
  busy = type;
  notice(null);
  render();
}

// ---------- Photo dialog ----------

function openPhotoDialog() {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'photo-title');
  dialog.innerHTML = `<div class="stack">
    <h2 id="photo-title">Send an ID or photo</h2>
    <p class="muted small">This is a demo, so please don’t use a real ID. Photos go to David’s screen and are not saved.</p>
    <button type="button" class="btn main" data-pick="sample">Use the sample ID</button>
    <button type="button" class="btn" data-pick="file">Choose a photo</button>
    <button type="button" class="btn" data-pick="close">Cancel</button>
    <input type="file" accept="image/*" hidden></div>`;
  const file = $('input', dialog);
  const sendPhoto = (photo) => { send('say', { photo }); dialog.close(); };
  dialog.addEventListener('click', (e) => {
    const pick = e.target.closest('[data-pick]')?.dataset.pick;
    if (pick === 'sample') sendPhoto(sampleId());
    if (pick === 'file') file.click();
    if (pick === 'close') dialog.close();
  });
  file.addEventListener('change', () => file.files[0] && shrink(file.files[0]).then(sendPhoto, (e) => { dialog.close(); notice(e.message); }));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// ---------- Clicks, forms and keys ----------

const local = {
  mute: (role) => ends[role]?.setMic(!ends[role].micOn),
  sound: (role) => ends[role]?.setSound(!ends[role].soundOn),
  photo: openPhotoDialog,
  shut: () => tellHost('close'),
  copy: () => navigator.clipboard.writeText(snippet()).then(() => notice('Copied.'), () => notice('Could not copy. Select the line and copy it.')),
};

function ask() {
  if (!send('request')) return notice('Not connected to the server. Trying again now.');
  finding = true;
  render();
}

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { expertTab = tab.dataset.tab; return render(); }
  const flip = e.target.closest('button[data-side]');
  if (flip) {
    side = flip.dataset.side;
    render();
    // A hidden list can't scroll, so catch up to the newest message now that it shows.
    const list = $(`#view-${side} [data-chat]`);
    if (list) list.scrollTop = list.scrollHeight;
    return;
  }
  const suggested = e.target.closest('[data-suggest]');
  if (suggested) return act('ask', { text: suggested.dataset.suggest });
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const { action, role, yes } = target.dataset;
  if (local[action]) { local[action](role); return render(); }
  if (action === 'request') return ask();
  if (action === 'cancel' && finding) {
    finding = false;
    dropAudio();
    send('cancel');
    return render();
  }
  if (action === 'askCall' || (action === 'answerCall' && yes)) wantsCall.add('customer');
  if (action === 'offerCall' || (action === 'takeCall' && yes)) wantsCall.add('expert');
  act(action, { yes: Boolean(yes), solved: Boolean(yes) });
});

document.addEventListener('input', (e) => {
  const role = e.target.closest('[data-composer]')?.dataset.composer;
  if (role) { drafts[role] = e.target.value; if (drafts[role].trim()) tellTyping(role); }
  if (role === 'expert') drawTally();
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'cap-form') return act('setCap', { cap: $('#cap').value });
  if (e.target.id === 'lock-form') { keep('hoc-staff', $('#staff-key').value); return join(); }
  const role = e.target.dataset.composer;
  if (!role || !drafts[role].trim()) return;
  // "Yes" or "chat, please" typed after the offer works like the button.
  const typed = role === 'customer' && mine.phase === 'idle' && chat.handoff && /^(?:yes|ok|okay|sure|(?:yes,? )?chat)(?:,? please)?[.!]?$/i.test(drafts[role].trim());
  if (typed) { drafts[role] = ''; return ask(); }
  const type = role === 'expert' ? 'reply' : inCall(mine) ? 'say' : 'ask';
  if (!send(type, { text: drafts[role] })) return notice('Not connected to the server. Trying again now.');
  drafts[role] = '';
  toldTyping = 0;
  render();
});

document.addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step || !e.target.matches?.('[data-tab]')) return;
  const tabs = ['live', 'history', 'payouts'];
  expertTab = tabs[(tabs.indexOf(expertTab) + step + 3) % 3];
  render();
  $(`#tab-${expertTab}`).focus();
});

addEventListener('hashchange', () => { join(); scrollTo(0, 0); });
