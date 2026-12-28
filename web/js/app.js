// Draws the customer, expert and company views, and the widget, from the server's state.
import { clock, connect, txLink, usd } from './stellar-client.js';
import { cost } from './pay.js';
import { CallAudio } from './webrtc.js';
import { sampleId, shrink } from './photo.js';
import { animate, bump, snapshot } from './motion.js';
import { countWords } from './words.js';
import { drawPlay, drawQuestions, fillPlay, HOME, PILES, startLanding, TECH } from './landing.js';
import {
  addRow, clampField, drawForm, fillFields, loadSetup, PLACES, removeRow, setField, setupForm, STEPS, usePaymentProblems,
} from './setup.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const VIEWS = ['customer', 'expert', 'company', 'setup'];
const WIDGET = location.pathname === '/widget';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let state = null; // the specialist's desk; staff views only
let mine = null; // this visitor's own call
let chat = null; // this visitor's chat with the assistant
let locked = false; // the staff password is needed
let treasury = null;
let team = []; // the company's experts and what each is doing now. Company views only
let config = null;
let receivedAt = 0;
let busy = null; // action waiting on the server
let busyKey = null; // specific button waiting on the server
let finding = false; // asked for an expert, and the server is still paying to page them
let joinedView = null; // view confirmed by the server's latest JOINED message
let copiedKey = null;
let copiedTimer = 0;
let setupTimer = 0;
let expertTab = 'live';
let companyTab = 'home';
let setupStep = 0;
let editRate = null; // the expert whose hourly rate the company is changing
const reading = new Set(); // cases whose conversation is open on the review page
const ends = { customer: null, expert: null }; // audio ends held by this window
const audio = { customer: { status: 'off' }, expert: { status: 'off' } };

const drafts = { expert: '', customer: '' };
let side = 'customer'; // which side a narrow screen shows

const elapsedNow = (s) => Math.max(0, s.phase === 'active' ? s.elapsed + (performance.now() - receivedAt) / 1000 : s.elapsed);
const most = (terms) => cost(terms.maxUnits, terms); // what the contract locks
const atLimit = (s) => unitsNow(s) >= s.terms.maxUnits;
const earnedInAll = (s) => s.receipt.earned + (s.chatPart?.earned ?? 0);
const inCall = (s) => ['active', 'settling'].includes(s?.phase);
const firstOf = (person) => person.name.split(' ')[0];
// The expert at this desk, or the company's first one.
const expertName = () => config.company.expert.name;
const expertFirst = () => firstOf(config.company.expert);
/** The expert a customer has, or will get. With several, nobody knows who until one is free. */
const helper = () => mine?.expert ?? (config.company.several ? { name: 'An expert', role: `${config.company.name} expert`, any: true } : config.company.expert);
const helperFirst = () => (helper().any ? 'an expert' : firstOf(helper()));
const member = (id) => team.find((m) => m.id === (id ?? 'lead')) ?? { id: 'lead', ...config.company.expert, deal: treasury.deal };
const hired = () => team.filter((m) => !m.left);
const myPhase = () => (finding ? 'checking' : mine.phase);
const byWord = (s) => s.ticket?.mode === 'chat';
const word = (s) => (byWord(s) ? 'Chat' : 'Call');
const unitsNow = (s) => (byWord(s) ? s.words : elapsedNow(s));
const count = (n, thing) => `${n} ${thing}${n === 1 ? '' : 's'}`;
const price = ({ per, perHour }) => (per === 'word' ? `$${cost(1, { per, perHour, maxUnits: 1 }).toFixed(3)} a word` : `${usd(perHour / 60)} a minute`);
const hourly = (perHour) => `${usd(perHour).replace('.00', '')} an hour`;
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

const letter = (name, size) => `<span class="face letter" style="width:${size}px;height:${size}px;font-size:${size * 0.42}px" aria-hidden="true">${esc((name?.trim()[0] || '?').toUpperCase())}</span>`;
const portrait = ({ name, photo, any }, size) => (any ? `<span class="face letter" style="width:${size}px;height:${size}px">${icon('chat', size * 0.5)}</span>`
  : photo ? `<img class="face" src="img/${esc(photo)}${size > 30 ? '-large' : ''}.jpg" width="${size}" height="${size}" alt="${esc(name)}">` : letter(name, size));
const face = (who, size, customer, expert = config.company.expert) => {
  if (who === 'expert') return portrait(expert, size);
  if (who === 'assistant') return `<span class="bot">${icon('bot', 18)}</span>`;
  if (customer.photo) return `<img class="face" src="${esc(customer.photo)}" width="${size}" height="${size}" alt="${esc(customer.name)}">`;
  return letter(customer?.name, size);
};

const button = (action, label, kind = '', attrs = '', key = action, wait = 'One moment…') =>
  `<button type="button" class="btn ${kind}" data-action="${action}" data-key="${key}" ${busy ? 'disabled' : ''} ${attrs}>${busyKey === key ? wait : label}</button>`;
const localBtn = (action, label, kind = '', attrs = '') =>
  `<button type="button" class="btn ${kind}" data-action="${action}" ${attrs}>${label}</button>`;

const wave = (role) => `<span class="wave" data-wave="${role}" aria-hidden="true">${'<i></i>'.repeat(20)}</span>`;
const stamp = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const out = (hash, label) => `<a href="${txLink(hash)}" target="_blank" rel="noopener">${label}</a>`;

/** Bubbles, like any messaging app: yours on the right, the other person on the left. */
function messageList(viewer, messages, customer, { note = '', noteAt = 0, typing = false, words = false } = {}) {
  const first = (customer?.name || 'Guest').trim().split(/\s+/)[0] || 'Guest';
  // A finished case keeps the name of whoever wrote it, because the next one may go to someone else.
  const by = (m) => m.by ?? (viewer === 'expert' ? config.company.expert : helper());
  const names = { customer: first, assistant: viewer === 'expert' ? 'AI assistant' : `${config.company.name} assistant` };
  const lines = messages.map((m, i) => {
    if (m.from === 'event') return `<li class="event">${esc(m.text)}</li>`;
    const own = m.from === viewer;
    const starts = messages[i - 1]?.from !== m.from;
    const ends = messages[i + 1]?.from !== m.from;
    const foot = [ends && stamp(m.at), words && m.from === 'expert' && count(countWords(m.text), 'word')].filter(Boolean).join(' · ');
    return `<li class="${own ? 'own' : 'other'}">
      ${own ? '' : `<span class="pic">${ends ? face(m.from, 24, customer, by(m)) : ''}</span>`}
      <div>${starts ? `<span class="${own ? 'sr' : 'name'}">${own ? 'You' : esc(m.from === 'expert' ? firstOf(by(m)) : names[m.from])}</span>` : ''}
        ${m.photo ? `<img class="photo" src="${esc(m.photo)}" alt="Photo sent by ${esc(first)}">` : `<p class="bubble">${esc(m.text)}</p>`}
        ${foot ? `<time>${foot}</time>` : ''}</div></li>`;
  });
  // The fix stays where it happened, so a later "thank you" comes after it.
  const after = messages.findIndex((m) => m.at > noteAt);
  if (note) lines.splice(after < 0 ? lines.length : after, 0, `<li class="event good">${esc(note)}</li>`);
  if (typing) lines.push(`<li class="other is-typing"><span class="pic">${face(typing, 24, customer, by({}))}</span><p class="bubble typing"><span class="sr">Writing</span><i></i><i></i><i></i></p></li>`);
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
    ${photo ? `<button type="button" class="round" data-action="photo" aria-label="${config.company.name === 'Sample Pay' ? 'Send an ID or photo' : 'Send a photo'}" ${ready ? '' : 'disabled'}>${icon('plus', 18)}</button>` : ''}
    <label class="sr" for="say-${role}">Message</label>
    <input id="say-${role}" maxlength="500" autocomplete="off" placeholder="Message" value="${esc(drafts[role])}">
    <button class="round send" aria-label="Send" ${ready ? '' : 'disabled'}>${icon('send', 18)}</button>
    ${tally ? '<p class="tally num" id="tally"></p>' : ''}
  </form>`;

/** What the message being typed would earn. */
function drawTally() {
  const el = $('#tally');
  if (!el || !state) return;
  const { maxUnits } = state.terms;
  const n = countWords(drafts.expert);
  el.textContent = state.words >= maxUnits ? 'You have reached the most this chat can pay.'
    : n ? `${count(n, 'word')}, ${usd(cost(n, state.terms))}` : `You earn ${price(state.terms)}`;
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

const limitOf = (per, maxUnits, rate = treasury?.deal.perHour ?? 0) => most({ per, maxUnits, perHour: rate });

/** The question on the screen of whoever was asked, or a short wait for whoever asked. */
function drawCallOffer(role, s) {
  const asker = role === 'expert' ? state.ticket.customer.split(' ')[0] : helperFirst();
  if (s.phase !== 'active' || !s.callOffer) return '';
  if (s.callOffer === role) return `<p class="hint">Waiting for ${esc(asker)} to agree to a call</p>`;
  const answer = role === 'expert' ? 'takeCall' : 'answerCall';
  const rate = treasury?.deal.perHour ?? s.terms.perHour;
  return `<div class="offer ask"><p><b>${esc(asker)} would like to talk by phone.</b>
    <span class="small muted">${role === 'expert' ? `${price({ per: 'second', perHour: rate })}, up to ${usd(limitOf('second', s.ticket.case.maxCallSecs, rate))}` : 'Still free for you'}</span></p>
    ${button(answer, `${icon('phone', 15)}Call`, 'main', 'data-yes="1"', `${answer}:yes`)}${button(answer, 'Stay in chat', '', '', `${answer}:no`)}</div>`;
}

// ---------- Customer: the phone ----------

const shut = () => (WIDGET ? `<button type="button" class="shut" data-action="shut" aria-label="Close chat">${icon('close', 18)}</button>` : '');
const phoneTag = () => (currentView() === 'both' ? 'h2' : 'h1');
const phoneHead = (pic, title, line, tools = '') => {
  const tag = phoneTag();
  return `<header class="app-head">${pic}<div><${tag}>${title}</${tag}><p class="num">${line}</p></div>${tools}${shut()}</header>`;
};
const botHead = () => phoneHead(face('assistant', 32), esc(config.company.name), '<i class="dot"></i>Assistant, replies right away');
const key = (action, glyph, label, kind = '', attrs = '', isLocal = false) => `<button type="button" class="key ${kind}" data-action="${action}" ${!isLocal && busy ? 'disabled' : ''} ${attrs}><span>${icon(glyph, 20)}</span>${label}</button>`;

function drawCustomer() {
  const phase = myPhase();
  const { name, role } = helper();
  const tag = phoneTag();
  if (['checking', 'ringing', 'connecting'].includes(phase)) {
    const line = {
      checking: 'Finding an expert…',
      ringing: `${esc(firstOf(helper()))} is reading your messages`,
      connecting: mine.callId !== null || mine.chatPart || busy === 'answerCall' ? 'Starting the call…' : 'Connecting…',
    }[phase];
    return `<div class="ringing">${shut()}
      <span class="calling">${face('expert', 96, null, helper())}</span>
      <${tag}>${esc(name)}</${tag}><p class="muted">${esc(role)}</p><p class="ring-line">${line}</p>
      <div class="keys">${phase === 'connecting' ? '' : key('cancel', 'hangup', 'Cancel', 'stop')}</div></div>`;
  }
  if (inCall(mine)) {
    const voice = !byWord(mine);
    const end = ends.customer;
    const live = phase === 'active';
    const list = messageList('customer', mine.messages, chat.customer, { typing: typingNow('expert'), note: mine.cleared && mine.ticket.case.action?.event, noteAt: mine.clearedAt });
    const pic = face('expert', 32, null, helper());
    if (!voice) {
      return `${phoneHead(pic, esc(name), live ? '<i class="dot"></i>Free for you' : 'Ending…',
        live ? button('hangUp', 'End', 'small', '', 'hangUp', 'Ending…') : '<button type="button" class="btn small" disabled>Ending…</button>')}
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
        ${key('mute', muted ? 'micOff' : 'mic', muted ? 'Unmute' : 'Mute', muted ? 'on' : '', `data-role="customer" aria-pressed="${muted}" ${end ? '' : 'disabled'}`, true)}
        ${key('sound', quiet ? 'soundOff' : 'sound', quiet ? 'Sound off' : 'Speaker', quiet ? 'on' : '', `data-role="customer" aria-pressed="${quiet}" ${end ? '' : 'disabled'}`, true)}
        ${key('hangUp', 'hangup', 'End', 'stop', live ? '' : 'disabled')}
      </div>`;
  }
  if (phase === 'settled') {
    return `<div class="ringing">${shut()}
      ${face('expert', 72, null, helper())}
      <${tag}>${mine.cleared ? esc(mine.ticket.case.action?.headline ?? `${word(mine)} ended`) : `${word(mine)} ended`}</${tag}>
      <p class="muted">You spent ${clock(mine.receipt.seconds + (mine.chatPart?.seconds ?? 0))} with ${esc(helperFirst())}.<br>You paid nothing.</p>
      <div class="ends">
        ${mine.solved === null ? `<p><b>Did ${esc(helperFirst())} solve it?</b></p>
        <div class="pair">${button('rate', 'Yes', 'main', 'data-yes="1"', 'rate:yes')}${button('rate', 'No', '', '', 'rate:no')}</div>`
    : `<p class="small muted">${mine.solved ? 'Thanks. Glad it’s sorted.' : 'Thanks for telling us. The company will review this one.'}</p>`}
        ${button('reset', 'Back to chat', 'plain')}
      </div></div>`;
  }
  const fresh = !chat.messages.some((m) => m.from === 'customer');
  return `${botHead()}
    ${messageList('customer', chat.messages, chat.customer, { typing: chat.thinking && 'assistant' })}
    ${fresh && config.company.suggestions.length ? `<div class="chips">${config.company.suggestions.map((q) => `<button type="button" data-suggest="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
    ${chat.handoff && !chat.thinking ? `<div class="offer">
      ${face('expert', 36, null, helper())}<div><b>${esc(name)}</b><span class="small muted">Free for you. The chat is saved so ${esc(config.company.name)} can improve.</span></div>
      ${button('request', `${icon('chat', 15)}Chat with ${esc(helperFirst())}`, 'main')}</div>` : ''}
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
        ['You earn', price(terms)], ['At most', usd(most(terms))],
        ['Paid by', state.source === 'bot' ? 'The company’s AI' : 'Support desk'],
        summon && ['For reading this', out(summon.tx, `${usd(summon.fee)} paid`)],
      ])}
      ${state.ticket.facts.length ? `<ul class="facts">${state.ticket.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
      <div class="ends">${button('accept', `Accept ${kind}`, 'go')}${button('decline', 'Decline')}</div>`;
  }
  if (phase === 'connecting') {
    return `<h2>Locking ${usd(most(terms))}</h2>
      <p class="muted small">The company’s money for this case is being set aside on Stellar first. This takes a few seconds.</p>`;
  }
  if (phase === 'settled') {
    const { chatPart, solved } = state;
    return `<h2>Added to your balance</h2><p class="big good num">${usd(earnedInAll(state))}</p>
      <p class="small muted">${esc(config.company.name)} reviews it, then pays you.</p>
      ${rows([
        chatPart && [`Chat, ${count(chatPart.units, 'word')}`, usd(chatPart.earned)],
        voice ? ['Call time', clock(receipt.units)] : ['Your words', receipt.units],
        chatPart && ['Call', usd(receipt.earned)],
                ['Solved?', solved === null ? 'Waiting for the customer' : solved ? 'Yes' : 'No, in review'],
      ])}
      ${state.note ? `<p class="small"><b>You told the company:</b> ${esc(state.note)}</p>` : localBtn('note', 'Say what caused it', '', `data-case="${state.caseId}"`)}
      <p class="links small">${state.endTx ? out(state.endTx, 'See it on Stellar') : ''}${summon ? out(summon.tx, 'Reading fee') : ''}</p>`;
  }
  const end = voice ? ends.expert : null;
  const note = voice ? audioNote('expert') : '';
  const cap = usd(most(terms));
  return `<h2>You’ve earned</h2><p class="big good num" data-live="cost"></p>
    ${rows([
      voice ? ['Call time', '<span data-live="time"></span>'] : ['Your words', `${state.words} of ${terms.maxUnits}`],
      ['Rate', price(terms)], ['Most this can pay', cap],
      state.chatPart && ['Chat before this', usd(state.chatPart.earned)],
    ])}
    <p class="small limit" data-live="limit" hidden>You’ve reached the most this can pay. Please finish up.</p>
    ${voice ? '' : steps}
    ${voice ? `<div class="voice">${wave('expert')}${wave('expert')}</div>${note ? `<p class="hint">${note}</p>` : ''}` : ''}
    ${voice ? steps : ''}
    <div class="ends">
      ${end ? `<div class="pair">
        ${localBtn('mute', `${icon(end.micOn ? 'mic' : 'micOff', 15)}${end.micOn ? 'Mute' : 'Unmute'}`, '', `data-role="expert" aria-pressed="${!end.micOn}"`)}
        ${localBtn('sound', `${icon(end.soundOn ? 'sound' : 'soundOff', 15)}${end.soundOn ? 'Sound' : 'Off'}`, '', `data-role="expert" aria-pressed="${!end.soundOn}"`)}</div>` : ''}
      ${!job.action ? '' : state.cleared ? `<button type="button" class="btn" disabled>${esc(job.action.done)}</button>` : button('approve', esc(job.action.label), '', phase === 'active' ? '' : 'disabled')}
      ${!voice && phase === 'active' && !state.callOffer && bothWrote(state) ? button('offerCall', 'Suggest a call') : ''}
      ${phase === 'settling' ? '<button type="button" class="btn" disabled>Ending…</button>' : button('settle', `End ${kind}`, 'stop')}
      ${state.error ? `<p class="small" role="alert">${esc(state.error)}</p>` : ''}
    </div>`;
}

/** A new hourly rate does nothing until the expert accepts it. */
function drawOffer() {
  const deal = treasury?.deal;
  if (!deal?.offered) return '';
  return `<div class="deal"><p><b>${esc(config.company.name)} offers you ${hourly(deal.offered)}.</b>
    <span class="small muted">${deal.perHour ? `You’re on ${hourly(deal.perHour)} now. ` : ''}It starts with your next case.</span></p>
    ${button('acceptRate', `Accept ${hourly(deal.offered)}`, 'main', `data-amount="${deal.offered}"`)}</div>`;
}

function drawLive() {
  if (config.left) return `<div class="empty">${face('expert', 56)}<h2>You no longer take cases for ${esc(config.company.name)}</h2><p class="muted">Anything you already earned is still yours. You can follow it on the Pay tab.</p></div>`;
  if (!state.ticket || state.phase === 'checking') return `<div class="empty">${face('expert', 56)}<h2>You’re online as ${esc(expertFirst())}</h2><p class="muted">When a customer needs a person, their case opens here.</p>${drawOffer()}</div>`;
  const live = state.phase === 'active';
  return `<div class="desk">
    <section class="thread" aria-label="Conversation">
      <header class="person">${face('customer', 32, caller())}<div><b>${esc(state.ticket.customer)}</b><span class="small muted">${esc(state.ticket.reason || state.ticket.summary || 'Passed on by the assistant')}</span></div></header>
      ${messageList('expert', state.messages, caller(), { typing: inCall(state) && typingNow('customer'), note: state.cleared && state.ticket.case.action?.event, noteAt: state.clearedAt, words: byWord(state) })}
      ${drawCallOffer('expert', state)}
      ${inCall(state) ? composer('expert', live, { tally: byWord(state) }) : ''}
    </section>
    <aside class="rail" aria-label="Your pay">${drawRail()}</aside>
  </div>`;
}

const settledCalls = () => (treasury?.calls ?? []).filter((c) => c.status === 'settled');
const day = (secs) => new Date(secs * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const when = (c) => new Date(c.startedAt * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const sum = (list, key) => list.reduce((total, c) => total + c[key], 0);

/** A chat and the call it became are two entries on Stellar but one case for people. Newest first. */
function allCases() {
  const cases = new Map();
  for (const c of settledCalls()) cases.set(c.caseId, [c, ...(cases.get(c.caseId) ?? [])]);
  return [...cases.values()].map((parts) => {
    const first = parts[0];
    const has = (pay) => parts.some((p) => p.pay === pay);
    return {
      ...first, id: first.caseId, parts, earned: sum(parts, 'earned'),
      pay: ['held', 'pending', 'returned', 'paid'].find(has),
      work: parts.map(used).join(' + '),
      holdReason: parts.find((p) => p.holdReason)?.holdReason,
      payTx: parts.find((p) => p.payTx)?.payTx,
      disputeTx: parts.find((p) => p.disputeTx)?.disputeTx,
      endTx: parts.at(-1)?.endTx,
    };
  });
}
const waitingCases = () => allCases().filter((c) => ['pending', 'held'].includes(c.pay));
const verdict = (c) => (c.solved === undefined ? 'No answer' : c.solved ? 'Yes' : 'No');
const PAY = { pending: 'Waiting', held: 'On hold', paid: 'Paid', returned: 'Given back' };
const payState = (c) => (['paid', 'returned'].includes(c.pay) && c.payTx ? out(c.payTx, PAY[c.pay]) : PAY[c.pay]);

const table = (title, head, rows, none) => `
  <div class="card wide"><h2 class="card-title">${title}</h2>
  ${rows.length ? `<div class="table"><table class="num"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="row muted">${none}</p>`}</div>`;

const drawHistory = () => table('Your cases',
  '<th>Started</th><th>Problem</th><th>Work</th><th class="r">Earned</th><th>Solved</th><th>What caused it</th>',
  allCases().map((c) => `<tr><td data-label="Started">${when(c)}</td><td data-head data-label="Problem">${esc(c.case)}</td><td data-label="Work">${c.work}</td><td class="r" data-label="Earned">${usd(c.earned)}</td><td data-label="Solved">${verdict(c)}</td>
    <td class="wrap" data-label="What caused it">${c.note ? esc(c.note) : localBtn('note', 'Add a note', 'small', `data-case="${c.id}"`)}</td></tr>`),
  'No cases yet.');

function drawPayouts() {
  if (!treasury) return '<p class="empty muted">Reading balances from Stellar…</p>';
  const { deal } = treasury;
  const waiting = waitingCases();
  const held = waiting.filter((c) => c.pay === 'held');
  const due = waiting.filter((c) => c.pay === 'pending' && c.reviewBy * 1000 < Date.now());
  const next = waiting.filter((c) => c.pay === 'pending').at(-1);
  return `${drawOffer()}
  <div class="trio">
    <div class="card"><div class="row"><p class="muted">Your rate</p><p class="big num">${usd(deal.perHour).replace('.00', '')}</p><p class="small muted">${treasury.ready ? 'an hour, agreed on Stellar' : 'an hour, starting rate'}</p></div></div>
    <div class="card"><div class="row"><p class="muted">Waiting for approval</p><p class="big num">${usd(sum(waiting, 'earned'))}</p><p class="small muted">locked in the contract</p></div></div>
    <div class="card"><div class="row"><p class="muted">In your wallet</p><p class="big num">${usd(treasury.expertBalance)}</p><p class="small muted">test USDC</p></div></div>
  </div>
  ${due.length ? `<div class="deal"><p><b>The review time is over.</b> <span class="small muted">You can collect ${usd(sum(due, 'earned'))} without an approval.</span></p>${button('collect', 'Collect it', 'main')}</div>`
    : next ? `<p class="small muted under">If ${esc(config.company.name)} hasn’t reviewed these by ${day(next.reviewBy)}, you can collect them yourself.</p>` : ''}
  ${held.map((c) => `<div class="deal"><p><b>${esc(c.case)}, ${usd(c.earned)}, is on hold.</b> <span class="small muted">${esc(config.company.name)} says: ${esc(c.holdReason ?? '')}</span></p>${button('giveBack', 'Agree and give it back', '', `data-case="${c.id}"`, `giveBack:${c.id}`)}</div>`).join('')}
  ${table('Pay', '<th>Started</th><th>Problem</th><th class="r">Amount</th><th>Status</th>',
    allCases().map((c) => `<tr><td data-label="Started">${when(c)}</td><td data-head data-label="Problem">${esc(c.case)}</td><td class="r" data-label="Amount">${usd(c.earned)}</td><td data-label="Status">${payState(c)}</td></tr>`), 'Nothing earned yet.')}`;
}

const drawLock = () => `<div class="empty"><h2>This page is private</h2>
  <p class="muted">Open it with the private link ${currentView() === 'expert' ? `${esc(config.company.name)} sent you` : 'from your setup page'}.</p></div>`;

const drawTabs = (kind, tabs, current, label) => `<div class="tabs" role="tablist" aria-label="${label}">${tabs.map(([id, text]) =>
  `<button type="button" role="tab" id="${kind}-${id}" data-${kind}="${id}" aria-selected="${id === current}" tabindex="${id === current ? 0 : -1}" class="num">${text}</button>`).join('')}</div>`;

function drawExpert() {
  if (joinedView !== currentView() && !state && !locked) return '<p class="empty muted">Loading…</p>';
  if (locked) return drawLock();
  const tabs = [['live', state.phase === 'ringing' ? 'Inbox (1)' : 'Inbox'], ['history', 'History'], ['payouts', treasury?.deal.offered ? 'Pay (1)' : 'Pay']];
  return `${currentView() === 'expert' ? `<h1 class="sr">${esc(expertName())}’s inbox</h1>` : ''}
    <header class="site-head">
      ${drawTabs('tab', tabs, expertTab, 'Expert pages')}
      <p class="small muted num">${usd(sum(waitingCases(), 'earned'))} waiting</p>
    </header>
    <div class="body ${expertTab === 'live' ? 'flush' : ''}" id="expert-body" role="tabpanel" aria-labelledby="tab-${expertTab}">${{ live: drawLive, history: drawHistory, payouts: drawPayouts }[expertTab]()}</div>`;
}

// ---------- Company ----------

const capMeter = (name, l) => `
  <div><b>${name}</b>
    <div class="meter" role="meter" aria-label="${name}, used today" aria-valuemin="0" aria-valuemax="${l.cap}" aria-valuenow="${l.spent}"><i style="width:${l.cap ? Math.min(l.spent / l.cap, 1) * 100 : 0}%"></i></div>
    <p class="small muted num">${usd(l.spent)} of ${usd(l.cap)} used today</p></div>`;

/** The one line to paste. Everything else is changed on the setup page, never on the website. */
const snippet = () => `<script src="${location.origin}/widget.js?c=${config.id}" async></script>`;
const privateLink = (view, key) => `${location.origin}/#${view}/${config.id}/${key}`;

/** The most each kind of problem can cost at this rate, next to what it usually costs, so slow work stands out. */
function drawLimits() {
  const usual = (title, mode) => {
    const list = settledCalls().filter((c) => c.case === title && c.mode === mode);
    return list.length ? usd(sum(list, 'earned') / list.length) : 'None yet';
  };
  const rate = Math.max(...hired().map((m) => m.deal.perHour));
  return `${table('Most you can pay for each problem',
    '<th>Problem</th><th class="r">Chat limit</th><th class="r">Usual chat</th><th class="r">Call limit</th><th class="r">Usual call</th>',
    config.company.cases.map(({ title, maxWords, maxCallSecs }) => `<tr><td data-head data-label="Problem">${esc(title)}</td>
      <td class="r" data-label="Chat limit">${usd(limitOf('word', maxWords, rate))}</td><td class="r" data-label="Usual chat">${usual(title, 'chat')}</td>
      <td class="r" data-label="Call limit">${usd(limitOf('second', maxCallSecs, rate))}</td><td class="r" data-label="Usual call">${usual(title, 'call')}</td></tr>`),
    'No problem limits set.')}
    <p class="small muted under">${hired().length > 1 ? `Worked out at your highest rate, ${hourly(rate)}. ` : ''}Limits are set in words and minutes on the <a href="#setup" data-setup="2">setup page</a>, so they follow the rate. Only that much is ever locked for a case.</p>`;
}

/** One case on the review page: what happened, whether it helped, and what it costs. */
function drawCase(c) {
  const open = reading.has(c.id);
  const names = { customer: c.customer ?? 'Guest', expert: firstOf(member(c.expertId)), assistant: 'AI assistant' };
  const logLine = (m) => (m.from === 'event' ? `<li class="muted">${esc(m.text)}</li>` : `<li><b>${esc(names[m.from] ?? m.from)}:</b> ${esc(m.text)}</li>`);
  return `<li class="case ${c.pay}">
    <div class="case-top">
      <div><b>${esc(c.case)}</b><p class="small muted">${esc(c.customer ?? 'Guest')} with ${esc(names.expert)}, ${when(c)}. ${c.work}.</p></div>
      <span class="tag ${c.solved === false ? 'bad' : c.solved ? 'ok' : ''}">${c.solved === false ? 'Not solved' : c.solved ? 'Solved' : 'No answer'}</span>
      <b class="num">${usd(c.earned)}</b>
    </div>
    ${c.said ? `<p class="said">“${esc(c.said)}”</p>` : ''}
    ${c.note ? `<p class="small"><b>${esc(names.expert)}:</b> ${esc(c.note)}</p>` : ''}
    ${c.pay === 'held' ? `<p class="small limit">On hold: ${esc(c.holdReason ?? '')}</p>` : ''}
    ${open ? `<ul class="log">${(c.messages ?? []).map(logLine).join('') || '<li>This conversation was not saved.</li>'}</ul>` : ''}
    <div class="acts">
      <button type="button" class="link" data-read="${c.id}" aria-expanded="${open}">${open ? 'Hide the conversation' : 'Read the conversation'}</button>
      ${c.pay === 'pending' ? button('holdPay', 'Hold', 'small', `data-case="${c.id}" data-name="${esc(names.expert)}"`, `holdPay:${c.id}`) : ''}
      ${c.pay === 'held' ? button('approvePay', 'Approve it after all', 'small', `data-cases="${c.id}"`, `approvePay:${c.id}`) : ''}
      ${c.disputeTx ? `<span class="small muted">${out(c.disputeTx, 'Flagged on Stellar')}</span>` : ''}
      ${['paid', 'returned'].includes(c.pay) ? `<span class="small muted">${payState(c)}</span>` : ''}
    </div></li>`;
}

/** One expert's month: what they are owed, one button to pay it, and the cases it is for. */
function drawPayFor(m, waiting) {
  const ready = waiting.filter((c) => c.pay === 'pending');
  const held = waiting.filter((c) => c.pay === 'held');
  const total = usd(sum(ready, 'earned'));
  const line = ready.length
    ? `For ${count(ready.length, 'case')}. Review by ${day(ready.at(-1).reviewBy)}, or ${esc(firstOf(m))} can collect it.`
    : `${count(held.length, 'case')} on hold (${usd(sum(held, 'earned'))} locked until approved or given back).`;
  return `<section class="part-pay" aria-label="${esc(m.name)}"><div class="card pay"><div class="row">
      ${portrait(m, 48)}
      <div><p class="muted">${esc(m.name)}, ${m.left ? 'no longer on your team' : hourly(m.deal.perHour)}</p><p class="big num">${total}</p>
        <p class="small muted">${line}</p></div>
      ${ready.length ? button('approvePay', `Approve and pay ${total}`, 'go', `data-cases="${ready.map((c) => c.id).join()}"`, `approvePay:${m.id}`) : ''}
    </div></div>
    <ul class="cases">${waiting.map(drawCase).join('')}</ul></section>`;
}

function drawReview() {
  const waiting = Object.groupBy(waitingCases(), (c) => c.expertId ?? 'lead');
  const done = allCases().filter((c) => ['paid', 'returned'].includes(c.pay));
  const owed = Object.entries(waiting);
  return `${owed.map(([id, cases]) => drawPayFor(member(id), cases)).join('')
    || '<div class="empty"><h2>Nothing is waiting for your approval</h2><p class="muted">Finished cases collect here through the month. You read them, then pay each expert once.</p></div>'}
    ${done.length ? `<h2 class="part">Already settled</h2><ul class="cases">${done.map(drawCase).join('')}</ul>` : ''}`;
}

const problemGroups = (cases) => Object.values(Object.groupBy(cases, (c) => c.case)).sort((a, b) => b.length - a.length);

// ---------- Company: the first page a founder sees ----------

const DOING = { ringing: 'is reading a new case', connecting: 'is starting', settling: 'is finishing' };
const doing = ({ phase, mode }) => DOING[phase] ?? (mode === 'chat' ? 'is chatting' : 'is on a call');
const goTo = (tab, label, cls = 'btn') => `<button type="button" class="${cls}" data-ctab="${tab}">${label}</button>`;

/** What is left before customers can get through. Gone once everything is done. */
function drawReady() {
  const { setup, site } = config;
  if (!setup) {
    return `<div class="card start"><div class="row"><div><b>You’re looking at ${esc(config.company.name)}, our example company</b>
      <p class="small muted">Everything here works. Create your own to use your name, your problems and your experts.</p></div><a class="btn main" href="#setup">Create your company</a></div></div>`;
  }
  const steps = [
    [setup.problems.length > 0, 'Say which problems need a person', '<a href="#setup" data-setup="2">Add a problem</a>'],
    [hired().some((m) => m.ready), 'Agree a rate with your expert', goTo('team', 'Offer a rate', 'link')],
    [hired().some((m) => m.online), 'Have an expert online', goTo('team', 'Send them their link', 'link')],
    [Boolean(site), 'Connect your website', '<a href="#setup" data-setup="4">Connect it</a>'],
  ];
  const left = steps.filter(([ok]) => !ok).length;
  if (!left) return '';
  return `<div class="card start"><h2 class="card-title">${left === 1 ? 'One thing left' : `${left} things left`} to set up</h2>
    <ul class="ticks">${steps.map(([ok, what, go]) => `<li class="${ok ? 'ok' : ''}"><i aria-hidden="true">${ok ? icon('check', 20) : ''}</i><span>${what}${ok ? '<span class="sr">, done</span>' : ''}</span>${ok ? '' : go}</li>`).join('')}</ul></div>`;
}

function drawHome() {
  const cases = allCases();
  const ready = waitingCases().filter((c) => c.pay === 'pending');
  const thisMonth = new Date().toISOString().slice(0, 7); // the contract's months are in UTC too
  const recent = cases.filter((c) => new Date(c.startedAt * 1000).toISOString().startsWith(thisMonth));
  const cost = sum(recent.filter((c) => c.pay !== 'returned'), 'earned');
  const online = hired().filter((m) => m.online);
  const live = team.filter((m) => m.live);
  const { cap, spent } = treasury.limits.bot;
  const [top] = problemGroups(cases);
  const tile = (label, value, note, more = '') => `<div class="card"><div class="row"><p class="muted">${label}</p><p class="big num">${value}</p><p class="small muted">${note}</p>${more}</div></div>`;
  return `${drawReady()}
    <div class="trio">
      ${tile('Waiting for your approval', usd(sum(ready, 'earned')), ready.length ? count(ready.length, 'finished case') : 'Nothing to review', ready.length ? goTo('review', 'Review and pay', 'btn main') : '')}
      ${tile('Expert help this month', usd(cost), recent.length ? `for ${count(recent.length, 'case')}` : 'No cases, so nothing to pay')}
      ${tile('Used of today’s limit', usd(spent), `of ${usd(cap)}. The AI can’t go past it.`, `<div class="meter" aria-hidden="true"><i style="width:${cap ? Math.min(spent / cap, 1) * 100 : 0}%"></i></div>`)}
    </div>
    <div class="duo">
      <div class="card"><h2 class="card-title">Right now</h2><div class="row stack">
        ${live.length ? `<ul class="now">${live.map((m) => `<li>${portrait(m, 32)}<div><b>${esc(firstOf(m))} ${doing(m.live)}</b><span class="small muted">${esc(m.live.title)}, ${esc(m.live.customer)}. At most ${usd(m.live.most)}.</span></div></li>`).join('')}</ul>`
    : '<p>No customer needs an expert right now, so nobody is being paid.</p>'}
        <p class="small muted"><i class="dot ${online.length ? '' : 'off'}"></i>${online.length ? `${online.length} of ${count(hired().length, 'expert')} online: ${online.map((m) => esc(firstOf(m))).join(', ')}` : config.setup ? 'No expert is online, so customers can’t get through to one.' : 'David is online while the Try it live page is open.'}</p></div></div>
      <div class="card"><h2 class="card-title">Fix this first</h2><div class="row stack">
        ${top ? `<p><b>${esc(top[0].case)}</b> needed an expert ${top.length === 1 ? 'once' : `${top.length} times`}, out of ${count(cases.length, 'case')}.</p>
          ${top.find((c) => c.said) ? `<p class="said">“${esc(top.find((c) => c.said).said)}”</p>` : ''}${goTo('fix', 'See what to fix')}`
    : '<p>The problem that needs an expert most often will show here, in your customers’ own words.</p>'}</div></div>
    </div>`;
}

/** Support as product feedback: which problems keep coming back, and what people said about them. */
function drawFix() {
  const cases = allCases();
  if (!cases.length) return '<div class="empty"><h2>Nothing to learn from yet</h2><p class="muted">Every case an expert handles will show up here, grouped by problem.</p></div>';
  const groups = problemGroups(cases);
  return `<p class="muted lead">${count(cases.length, 'case')} needed an expert since ${day(cases.at(-1).startedAt)}. Fix the ones at the top and you pay for fewer.</p>
    <ul class="cases">${groups.map((list) => {
      const unsolved = list.filter((c) => c.solved === false).length;
      const said = [...new Set(list.map((c) => c.said).filter(Boolean))].slice(0, 4);
      const notes = [...new Set(list.map((c) => c.note).filter(Boolean))].slice(0, 4);
      return `<li class="case">
        <div class="case-top"><div><b>${esc(list[0].case)}</b><p class="small muted">Last seen ${day(list[0].startedAt)}</p></div>
          ${unsolved ? `<span class="tag bad">${unsolved} not solved</span>` : ''}<b class="num">${usd(sum(list.filter((c) => c.pay !== 'returned'), 'earned'))}</b></div>
        <div class="share"><div class="meter" aria-hidden="true"><i style="width:${(list.length / cases.length) * 100}%"></i></div><span class="small num">${list.length} of ${cases.length}</span></div>
        <div class="heard"><div><h3>What customers said</h3><ul>${said.map((t) => `<li>“${esc(t)}”</li>`).join('') || '<li class="muted">Not recorded</li>'}</ul></div>
        <div><h3>What your experts say caused it</h3><ul>${notes.map((t) => `<li>${esc(t)}</li>`).join('') || '<li class="muted">No notes yet</li>'}</ul></div></div></li>`;
    }).join('')}</ul>`;
}

/** One expert: their rate, their private link and whether they are there. */
function drawMember(m) {
  const { deal, ready, id } = m;
  const first = esc(firstOf(m));
  const note = deal.offered
    ? `You offered ${hourly(deal.offered)}. It starts when ${first} accepts on their Pay tab. Until then, new cases use ${hourly(deal.perHour)}.`
    : ready ? `Agreed on Stellar. A new rate starts when ${first} accepts it.`
      : `This is the starting rate. Edit it to offer your own, which starts when ${first} accepts.`;
  const owed = sum(waitingCases().filter((c) => (c.expertId ?? 'lead') === id), 'earned');
  return `<div class="card member"><div class="row stack">
    <div class="member-top">${portrait(m, 40)}<div><h3>${esc(m.name)}</h3><p class="small muted">${esc(m.role)}</p></div>
      <span class="tag ${m.online ? 'ok' : ''}">${m.live ? 'With a customer' : m.online ? 'Online' : 'Offline'}</span></div>
    <div class="rate"><p><span class="big num">${usd(deal.perHour).replace('.00', '')}</span> an hour</p>
      ${editRate === id ? '' : localBtn('editRate', 'Edit', '', `data-expert="${id}" aria-label="Edit ${first}’s rate"`)}</div>
    ${editRate === id ? `<form class="cap-form" id="rate-form" data-expert="${id}"><div><label for="rate">New hourly rate ($)</label>
      <input id="rate" type="number" inputmode="decimal" min="1" max="2000" step="0.01" required value="${deal.offered || deal.perHour}"></div>
      <button class="btn main" ${busy ? 'disabled' : ''}>${busy === 'offerRate' ? 'Sending…' : 'Send offer'}</button>${localBtn('editRate', 'Cancel', 'plain')}</form>` : ''}
    <p class="small muted">${note}</p>
    ${rows([['A minute on a call', usd(deal.perHour / 60)], ['A word in a chat', price({ per: 'word', perHour: deal.perHour }).replace(' a word', '')], owed > 0 && ['Waiting for your approval', usd(owed)]])}
    <div class="acts">${copyBtn(`expert:${id}`, 'Copy private link', 'main')}<a class="btn" href="${esc(privateLink('expert', m.key))}" target="_blank" rel="noopener">Open the inbox</a>
      ${id === 'lead' ? '' : button('letGo', 'Remove', 'plain', `data-expert="${id}"`, `letGo:${id}`)}</div></div></div>`;
}

const MOST_EXPERTS = 4;
function drawTeam() {
  const people = hired();
  const invite = !config.setup ? '<p class="muted under">Create your company to invite your own experts. <a href="#setup">Create your company</a></p>'
    : people.length >= MOST_EXPERTS ? `<p class="small muted under">A company can have up to ${MOST_EXPERTS} experts for now.</p>`
      : `<div class="card"><h2 class="card-title">Invite another expert</h2><form class="row stack" id="invite-form">
        <div class="fields"><div><label for="invite-name">Name</label><input id="invite-name" maxlength="40" autocomplete="off" required placeholder="e.g. Tunde Bello"></div>
        <div><label for="invite-role">Job title</label><input id="invite-role" maxlength="40" autocomplete="off" placeholder="e.g. Fraud specialist"></div></div>
        <button class="btn" ${busy ? 'disabled' : ''}>${busy === 'invite' ? 'Adding…' : 'Add to the team'}</button>
        <p class="small muted">They get their own inbox, rate and pay. A case goes to whoever is free, so two customers never wait for one person.</p></form></div>`;
  return `<div class="team">${people.map(drawMember).join('')}</div>${invite}
    <p class="small muted under">Each expert needs their inbox open for customers to get through. The word price assumes 40 typed words a minute.</p>`;
}

function drawSettings() {
  const { balance, limits } = treasury;
  return `<div class="duo">
      <div class="card"><h2 class="card-title">Budget</h2><div class="row stack">
        <p class="big num">${balance === null ? '…' : usd(balance)}</p>
        <p class="small muted">Shared test USDC on Stellar Testnet. <a href="${esc(config.contractUrl)}" target="_blank" rel="noopener">View the contract</a></p>
        <form class="cap-form" id="cap-form">
          <div><label for="cap">AI assistant daily cap ($)</label>
          <input id="cap" type="number" inputmode="decimal" min="0" max="500" step="0.01" required value="${limits.bot.cap}"></div>
          <button class="btn" ${busy ? 'disabled' : ''}>${busy === 'setCap' ? 'Saving…' : 'Save cap'}</button>
        </form>
        ${capMeter('AI assistant', limits.bot)}
        <p class="small muted">An open case counts its full limit until it ends. Your whole team shares this cap.</p></div></div>
      <div class="card"><h2 class="card-title">Your company</h2><div class="row stack">
        <p>${config.site ? `Connected to <b>${esc(config.site.host)}</b>` : config.setup ? 'No website is connected yet.' : 'This is our example company.'}</p>
        <p class="small muted">Change what the AI answers, which problems need a person, or how the chat button looks.</p>
        <a class="btn" href="#setup">${config.setup ? 'Open setup' : 'Create your company'}</a>
        ${config.setup ? copyBtn('owner', 'Copy the link back to this page') : ''}</div></div>
    </div>
    ${drawLimits()}`;
}

// ---------- Setup: create a company ----------

let saveState = ''; // '', 'saving' or 'saved'
const ago = (ms) => (Date.now() - ms < 90_000 ? 'just now' : stamp(ms));

const copyBtn = (kind, label, cls = '') =>
  localBtn('copy', copiedKey === kind ? `${icon('check', 15)}Copied` : label, cls, `data-copy="${kind}"`);

/** The last step: the line, what to do with it, and whether a website is using it yet. */
function drawConnect() {
  const { setup, site } = config;
  return `<div class="card"><h2 class="card-title">Your line</h2><div class="row stack">
      <pre tabindex="0" class="line"><code>${esc(snippet())}</code></pre>
      ${copyBtn('line', 'Copy the line', 'main')}
      <p class="status ${site ? 'on' : ''}" role="status"><i class="dot"></i>${site ? `<b>Connected to ${esc(site.host)}</b><span class="small muted">Last opened ${ago(site.at)}</span>` : '<b>Waiting for your site</b><span class="small muted">Open your page after you paste the line. This turns green.</span>'}</p>
      <div class="places">${PLACES.map(([name, how]) => `<details name="places"><summary>${name}</summary><p class="small">${how}</p></details>`).join('')}</div>
      <p class="small muted">No website yet? <a href="/example.html?name=${encodeURIComponent(setup.name)}&amp;c=${encodeURIComponent(config.id)}" target="_blank" rel="noopener">Try it on a test page</a></p>
    </div></div>`;
}

const drawSetupSteps = () => `<ol>${STEPS.map(([title, line], i) => `<li><button type="button" data-setup="${i}" ${i === setupStep ? 'aria-current="step"' : ''} ${i && !config.setup ? 'disabled' : ''}>
  <span aria-hidden="true">${i + 1}</span><span><b>${title}</b><span class="small muted">${line}</span></span></button></li>`).join('')}</ol>`;

function drawSetupNext() {
  const status = { saving: 'Saving…', saved: 'Saved', 'need-name': 'Enter your company name to save changes.' }[saveState] ?? (config.setup ? 'Changes save by themselves.' : '');
  const last = setupStep === STEPS.length - 1;
  return `${setupStep ? `<button type="button" class="btn" data-setup="${setupStep - 1}">Back</button>` : ''}
    ${last ? '<a class="btn main" href="#company" data-ctab="home">Open your home page</a>' : `<button type="button" class="btn main" data-setup="${setupStep + 1}">${config.setup ? 'Next' : 'Create company'}</button>`}
    <span class="small muted" role="status">${status}</span>`;
}

function drawCompany() {
  if (joinedView !== 'company') return '<p class="empty muted">Loading…</p>';
  if (locked) return drawLock();
  const waiting = treasury ? waitingCases().filter((c) => c.pay === 'pending').length : 0;
  const tabs = [['home', 'Home'], ['review', waiting ? `Review and pay (${waiting})` : 'Review and pay'], ['fix', 'What to fix'], ['team', 'Team'], ['settings', 'Settings']];
  return `<h1 class="sr">Founder’s page</h1>
    <header class="site-head">${drawTabs('ctab', tabs, companyTab, 'Founder’s pages')}<p class="small muted owner">${esc(config.company.name)}</p></header>
    <div class="body" id="company-body" role="tabpanel" aria-labelledby="ctab-${companyTab}">${treasury ? { home: drawHome, review: drawReview, team: drawTeam, fix: drawFix, settings: drawSettings }[companyTab]() : '<p class="empty muted">Reading balances from Stellar…</p>'}</div>`;
}

function drawTop() {
  const view = currentView();
  const staffOnly = !access.own && access.staff && !access.owner;
  if (staffOnly) return `<a class="brand" href="#expert">${icon('chat', 20)}Human on Call</a><p class="small muted">Expert inbox</p>`;
  const navLink = (href, label, active) => `<a href="${href}"${active ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<a class="brand" href="#">${icon('chat', 20)}Human on Call</a>
  <nav>${view === 'both' ? '' : navLink('#', 'Try it live', false)}${navLink('#setup', config?.setup ? 'Setup' : 'Create your company', view === 'setup')}${navLink('#company', 'Founder’s page', view === 'company')}</nav>`;
}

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
    if (last === 'expert') return `Now answer as the customer. Make up the details, and don’t send a real ID. ${flip('customer', 'Go to the customer side')}`;
    return `Reply as ${first}, fix the problem, then end the chat. If chat isn’t enough, either side can ask for a call. ${flip('expert', 'Go to the expert side')}`;
  }
  if (phase === 'settling') return `Adding it to ${first}’s balance on Stellar.`;
  if (phase === 'settled') {
    const { receipt, chatPart } = mine;
    const earned = earnedInAll(mine);
    const work = `${chatPart ? `${count(chatPart.units, 'word')} and ` : ''}${count(receipt.units, byWord(mine) ? 'word' : 'second')}`;
    const summary = earned > 0 ? `${usd(earned)} was added to ${first}’s balance for ${work}.` : `Nothing was billed (${work}).`;
    return `${summary} ${mine.solved === null ? `As the customer, say if it was solved. ${flip('customer', 'Go to the customer side')}` : `Now be the founder: <a href="#company" data-ctab="review">review it and pay ${first}</a>.`}`;
  }
  if (chat.handoff) return `Tap “Chat with ${first}” on the phone. ${flip('customer', 'Go to the customer side')}`;
  return chat.messages.some((m) => m.from === 'customer') ? 'You’re the customer. Tell the assistant what went wrong.'
    : config.company.suggestions.length
      ? 'You play both sides. Start as the customer: pick a problem on the phone, or write your own.'
      : 'You play both sides. Start as the customer and write a message on the phone.';
}

const drawSwitch = () => [['customer', 'Customer'], ['expert', 'Expert']].map(([id, label]) =>
  `<button type="button" data-side="${id}" aria-pressed="${side === id}">${label}${id === 'expert' && state?.phase === 'ringing' ? '<i class="dot"></i><span class="sr">, someone is waiting</span>' : ''}</button>`).join('');

const drawMore = () => `${drawPlay(esc(expertFirst()), config.company.cases[0])}
  <div class="why cream">${PILES}<h2>Every case shows you what to fix</h2>
    <p>The questions your AI can’t answer are the ones your product should. Your page groups them by problem, with your customers’ own words and your expert’s note on what caused it. Start with the tallest pile. <a href="#company" data-ctab="fix">See what to fix</a></p></div>
  <div class="why dark">${HOME}<h2>Run your expert support in one place</h2><ol>
    <li><b>Create your company.</b> Say which problems need a person, and the most each may cost.</li>
    <li><b>Invite your experts.</b> Agree a rate with each one. They get a private inbox.</li>
    <li><b>Connect your website.</b> Your customers chat there, and you see everything here.</li></ol>
  <p>${config.setup ? '<a class="btn main" href="#company" data-ctab="home">Open your home page</a>' : '<a class="btn main" href="#setup">Create your company</a>'} <a class="btn" href="#company" data-ctab="home" ${config.setup ? 'hidden' : ''}>Look around first</a></p>
  <p class="small muted">Payments here are real transactions on Stellar’s test network, using test USDC.</p></div>${TECH}`;

// ---------- Drawing ----------

const drawn = new Map();

/** Replace a region only when it changed, keeping what is typed, the focus and the scroll. */
function paint(sel, html) {
  if (drawn.get(sel) === html) return false;
  drawn.set(sel, html);
  const el = $(sel);
  const active = el.contains(document.activeElement) ? document.activeElement : null;
  const id = active?.id;
  const action = active?.dataset.action;
  const keyAttr = active?.dataset.key;
  const copyAttr = active?.dataset.copy;
  const cursor = active?.matches('input:not([type=number], [type=color])') ? [active.selectionStart, active.selectionEnd] : null;
  // Half-typed forms survive news from the server. Chat boxes and the setup form keep their own drafts.
  const typed = [...el.querySelectorAll('input[id]:not([data-f], .composer *)')].filter((x) => x.value !== x.defaultValue).map((x) => [x.id, x.value]);
  const before = snapshot(el);
  el.innerHTML = html;
  for (const [field, value] of typed) { const box = document.getElementById(field); if (box) box.value = value; }
  const again = (id && document.getElementById(id))
    || (copyAttr && $(`[data-copy="${copyAttr}"]`, el))
    || (keyAttr && $(`[data-key="${keyAttr}"]`, el))
    || (action && $(`[data-action="${action}"]`, el));
  again?.focus({ preventScroll: true });
  if (cursor && again) again.setSelectionRange(...cursor);
  animate(el, before);
  return true;
}

const currentView = () => {
  const [hash] = location.hash.slice(1).split('/'); // a private link adds the company's ID and a key
  return WIDGET ? 'widget' : VIEWS.includes(hash) ? hash : 'both';
};

// Leaving a field saves it, which redraws the page. If that happened between pressing a button and
// letting go, the button would be replaced and the click lost, so drawing waits for the click.
let pressing = false;
let drawLater = false;
document.addEventListener('pointerdown', (e) => { pressing = Boolean(e.target.closest('button, a')); }, true);
document.addEventListener('click', () => { pressing = false; }, true);
['pointerup', 'pointercancel'].forEach((name) => document.addEventListener(name, () => setTimeout(() => {
  pressing = false;
  if (drawLater) render();
}), true));

function render() {
  if (!config) return;
  drawLater = pressing;
  if (drawLater) return;
  const view = document.body.dataset.view = currentView();
  if (!state && !locked && ['both', 'expert'].includes(view)) return; // waiting to rejoin
  if (view === 'setup') return renderSetup();
  const shown = { customer: ['both', 'customer', 'widget'], expert: ['both', 'expert'], company: ['company'] };
  if (shown.customer.includes(view)) paint('#view-customer', drawCustomer());
  if (shown.expert.includes(view)) paint('#view-expert', drawExpert());
  if (shown.company.includes(view)) paint('#view-company', drawCompany());
  if (!WIDGET) paint('#top', drawTop());
  if (view === 'both') {
    document.body.dataset.side = side;
    paint('#guide', drawGuide());
    paint('#switch', drawSwitch());
    paint('#ask', drawQuestions(config.company.name, esc(expertFirst())));
    if (paint('#more', drawMore())) fillPlay();
  }
  $('#address').textContent = `${location.host}/#expert`;
  const title = { widget: 'Chat', customer: 'Customer', expert: 'Expert', company: 'Founder’s page' }[view];
  document.title = `${state?.phase === 'ringing' ? 'Incoming: ' : ''}${title ? `${title} | ` : ''}Human on Call`;
  tick();
}

function renderSetup() {
  paint('#top', drawTop());
  document.title = `${config.setup ? 'Setup' : 'Create your company'} | Human on Call`;
  const parts = ['#setup-steps', '#setup-more', '#setup-next'];
  const open = joinedView === 'setup' && !locked && treasury;
  if (!open) {
    parts.forEach((sel) => paint(sel, ''));
    return paint('#setup-form', joinedView === 'setup' && locked ? drawLock() : '<p class="empty muted">Loading…</p>');
  }
  loadSetup(config.id, config.setup);
  $('#setup-title').textContent = config.setup?.name ?? 'Create your company';
  paint('#setup-steps', drawSetupSteps());
  paint('#setup-form', drawForm(setupStep, hired()));
  fillFields($('#setup-form'));
  paint('#setup-more', setupStep === 1 ? drawTeam() : setupStep === 4 ? drawConnect() : '');
  paint('#setup-next', drawSetupNext());
}

/** Moves to another step. The first one has to be done first, because everything is saved under the company. */
function openStep(n) {
  if (n && !setupForm().name.trim()) return $('#name')?.reportValidity();
  setupStep = n;
  if (currentView() !== 'setup') return; // a link that also changes the page
  render();
  $('#setup-form h2')?.focus({ preventScroll: true });
  scrollTo(0, 0);
}

let lastCost = '';
function tick() {
  const view = document.body.dataset.view;
  if (view === 'both' || view === 'customer') {
    const nowTime = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/ [AP]M/, '');
    const pt = $('#phone-time');
    if (pt && pt.textContent !== nowTime) pt.textContent = nowTime;
  }
  drawTally();
  for (const [where, s] of [['#view-customer', mine], ['#view-expert', state]]) {
    if (!inCall(s)) continue;
    const elapsed = elapsedNow(s);
    const formatted = clock(elapsed);
    $$(`${where} [data-live="time"]`).forEach((el) => { if (el.textContent !== formatted) el.textContent = formatted; });
    $$(`${where} [data-live="cost"]`).forEach((el) => {
      const now = usd(cost(unitsNow(s), s.terms));
      if (byWord(s) && lastCost && now !== lastCost) bump(el);
      if (el.textContent !== now) el.textContent = now;
      lastCost = now;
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
  CALL_SETTLED: 'Ended and recorded on Stellar.',
};

const DONE = {
  setCap: () => 'Daily cap saved on Stellar.',
  offerRate: (who) => `Offer sent. It starts when ${who} accepts.`,
  invite: (who) => `${who} is on the team. Copy their private link and send it to them.`,
  letGo: (who) => `${who} gets no new cases. What they earned is still theirs.`,
  acceptRate: () => `Agreed: ${hourly(treasury.deal.perHour)}.`,
  approvePay: (who) => `Paid. ${who} has the money now.`,
  holdPay: () => 'On hold. Your expert can see the reason.',
  giveBack: () => 'The money went back to the company.',
  collect: () => 'Collected. The money is in your wallet.',
};

function onMessage(message) {
  const { type } = message;
  if (type === 'rtc') return ends[message.to]?.receive(message);
  if (type === 'TYPING') return setTyping(message.from, true);
  if (type === 'CHAT') { ({ chat } = message); if (busy === 'ask') { busy = null; busyKey = null; } return render(); }
  if (type === 'SPACE') { access = { ...message.keys, own: true }; return keep('hoc-space', JSON.stringify(message.keys), localStorage); }
  if (type === 'UNKNOWN_SPACE') {
    notice(WIDGET ? 'This chat is not set up right. The website needs to copy its line again.' : 'This link is not right. Ask for a new one.');
    return clearTimeout(noticeTimer);
  }
  if (type === 'CONFIG') { ({ config } = message); return render(); }
  if (type === 'SITE') { config.site = message.site; return render(); }
  if (type === 'TEAM') { ({ team } = message); return render(); }
  if (type === 'TREASURY') { ({ treasury } = message); return render(); }
  if (type === 'ACTION_DONE') {
    if (message.action === 'saveSetup') { saveState = 'saved'; return render(); }
    if (message.action === 'offerRate') editRate = null;
    if (message.action === 'invite') $('#invite-form')?.reset();
    busy = null;
    busyKey = null;
    notice(DONE[message.action](message.who));
    return render();
  }
  if (type === 'ACTION_FAILED') {
    busy = null;
    busyKey = null;
    if (message.action === 'request') finding = false;
    if (message.action === 'saveSetup') saveState = '';
    render();
    return notice(message.error);
  }

  ({ state, mine } = message);
  receivedAt = performance.now();
  if (mine.phase !== 'idle' || type === 'JOINED') finding = false;
  if (type !== 'MESSAGE') { busy = null; busyKey = null; }
  if (type === 'JOINED') {
    ({ treasury, config, chat, locked } = message);
    team = message.team ?? [];
    joinedView = currentView();
    // The company's own link works in a new browser too, and brings the expert's side with it.
    if (config.staffKey && !access.own) {
      access = { id: config.id, owner: access.owner, staff: config.staffKey, own: true };
      keep('hoc-space', JSON.stringify({ id: access.id, owner: access.owner, staff: access.staff }), localStorage);
      keep('hoc-link', '');
    }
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
  if (type === 'SETTLE_FAILED') {
    if (call.ticket?.mode === 'chat') dropAudio();
    if (call.error) notice(call.error);
  }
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

const keep = (key, value, where = sessionStorage) => { try { where.setItem(key, value); } catch { /* storage is off */ } };
const kept = (key, where = sessionStorage) => { try { return where.getItem(key); } catch { return null; } };

/**
 * Which company this page is for, and what it may open. A website's widget has the ID in its address.
 * A private link carries the ID and one key. Otherwise it is this browser's own company.
 */
function findAccess() {
  const own = JSON.parse(kept('hoc-space', localStorage) || 'null');
  const mineToo = (link) => (link.id === own?.id ? { ...own, own: true } : link);
  if (WIDGET) {
    const c = new URLSearchParams(location.search).get('c');
    return c ? { id: c } : { ...own, own: true };
  }
  const [view, id, secret] = location.hash.slice(1).split('/');
  if (secret) {
    const link = { id, [view === 'expert' ? 'staff' : 'owner']: secret };
    keep('hoc-link', JSON.stringify(link));
    return mineToo(link);
  }
  const link = JSON.parse(kept('hoc-link') || 'null');
  return link ? mineToo(link) : { ...own, own: true };
}
let access = {};
const SESSION_KEY = WIDGET ? 'hoc-widget-session' : 'hoc-session';
const session = kept(SESSION_KEY) || crypto.randomUUID();
keep(SESSION_KEY, session);
let visitor = {};
let greeted = false;
function join() {
  access = findAccess();
  const view = currentView();
  const key = ['company', 'setup'].includes(view) ? access.owner : access.staff;
  return send('join', { session, view, customer: visitor, c: access.id, own: access.own, key });
}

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

function act(type, data, key = type) {
  if (!send(type, data)) return notice('Not connected to the server. Trying again now.');
  busy = type;
  busyKey = key;
  notice(null);
  render();
}

// Paint header immediately before WS connects so there is no blank top bar.
if (!WIDGET) {
  access = findAccess();
  paint('#top', drawTop());
}

// ---------- Photo dialog ----------

function openPhotoDialog() {
  const isDemo = config.company.name === 'Sample Pay';
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'photo-title');
  dialog.innerHTML = `<div class="stack">
    <h2 id="photo-title">${isDemo ? 'Send an ID or photo' : 'Send a photo'}</h2>
    <p class="muted small">${isDemo ? `This is a demo, so please don’t use a real ID. Photos go to ${esc(firstOf(helper()))}’s screen and are not saved.` : `Photos go straight to ${esc(firstOf(helper()))}’s screen and are not saved.`}</p>
    ${isDemo ? '<button type="button" class="btn main" data-pick="sample">Use the sample ID</button>' : ''}
    <button type="button" class="btn ${isDemo ? '' : 'main'}" data-pick="file">Choose a photo</button>
    <button type="button" class="btn" data-pick="close">Cancel</button>
    <input type="file" accept="image/*" hidden></div>`;
  const file = $('input', dialog);
  const sendPhoto = (photo) => { send('say', { photo }); dialog.close(); };
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) return dialog.close();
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

/** Ask for one short text, then hand it over. */
function askText({ title, hint, label, go }) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'ask-title');
  dialog.innerHTML = `<form class="stack"><h2 id="ask-title">${esc(title)}</h2><p class="muted small">${esc(hint)}</p>
    <div><label for="ask-text">${esc(label)}</label><textarea id="ask-text" maxlength="300" rows="3" required></textarea></div>
    <button class="btn main">Send</button><button type="button" class="btn">Cancel</button></form>`;
  const ta = $('textarea', dialog);
  ta.addEventListener('input', () => ta.setCustomValidity(''));
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  $('[type=button]', dialog).addEventListener('click', () => dialog.close());
  $('form', dialog).addEventListener('submit', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const text = ta.value.trim();
    if (!text) { ta.setCustomValidity('Please write a short note first.'); ta.reportValidity(); return; }
    dialog.close();
    go(text);
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// ---------- Clicks, forms and keys ----------

const local = {
  mute: (role) => ends[role]?.setMic(!ends[role].micOn),
  sound: (role) => ends[role]?.setSound(!ends[role].soundOn),
  photo: openPhotoDialog,
  editRate: (_role, { expert }) => { editRate = expert ?? null; },
  note: (_role, { case: id }) => askText({
    title: 'What caused this?', label: 'Your note', hint: `${config.company.name} uses this to improve the product. The customer won’t see it.`,
    go: (text) => {
      if (!send('note', { caseId: Number(id), text })) return notice('Not connected to the server. Trying again now.');
      notice('Thanks. The company can see your note.');
    },
  }),
  holdPay: (_role, { case: id, name }) => askText({
    title: 'Hold this case?', label: 'What looks wrong?', hint: `${name} will see your reason. The money stays locked until you approve it or ${name} gives it back.`,
    go: (reason) => act('holdPay', { caseId: Number(id), reason }, `holdPay:${id}`),
  }),
  shut: () => tellHost('close'),
  copy: (_role, { copy }) => navigator.clipboard.writeText(
    copy === 'line' ? snippet() : copy === 'owner' ? privateLink('company', access.owner) : privateLink('expert', member(copy.split(':')[1]).key),
  ).then(() => {
    copiedKey = copy;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copiedKey = null; render(); }, 2000);
    $('#announce').textContent = 'Copied to clipboard.';
    render();
  }, () => notice('Could not copy. Select the text and copy it.')),
};

function ask() {
  if (!send('request')) return notice('Not connected to the server. Trying again now.');
  finding = true;
  render();
}

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { expertTab = tab.dataset.tab; return render(); }
  const add = e.target.closest('[data-add]');
  if (add) {
    const id = addRow(add.dataset.add);
    render();
    return document.getElementById(id)?.focus();
  }
  const gone = e.target.closest('[data-remove]');
  if (gone) {
    const [kind, i] = gone.dataset.remove.split('.');
    removeRow(kind, Number(i));
    drawn.delete('#setup-form'); // the same number of fields can hold different answers
    saveSetup();
    return render();
  }
  const toStep = e.target.closest('[data-setup]');
  if (toStep) return openStep(Number(toStep.dataset.setup));
  if (e.target.closest('[data-template]')) {
    usePaymentProblems();
    drawn.delete('#setup-form');
    saveSetup();
    return render();
  }
  const page = e.target.closest('[data-ctab]');
  if (page) { companyTab = page.dataset.ctab; return render(); } // a link also changes the address, which opens the page
  const read = e.target.closest('[data-read]');
  if (read) {
    const id = Number(read.dataset.read);
    if (!reading.delete(id)) reading.add(id);
    return render();
  }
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
  if (local[action]) { local[action](role, target.dataset); return render(); }
  if (action === 'request') return ask();
  if (action === 'cancel' && finding) {
    finding = false;
    dropAudio();
    send('cancel');
    return render();
  }
  if (action === 'askCall' || (action === 'answerCall' && yes)) wantsCall.add('customer');
  if (action === 'offerCall' || (action === 'takeCall' && yes)) wantsCall.add('expert');
  const { case: caseId, cases, amount, expert: expertId, key: btnKey } = target.dataset;
  act(action, {
    yes: Boolean(yes), solved: Boolean(yes), expertId, caseId: Number(caseId), perHour: Number(amount), cases: cases?.split(',').map(Number),
  }, btnKey || action);
});

function saveSetup() {
  clearTimeout(setupTimer);
  if (!setupForm().name.trim()) {
    if (config?.setup) { saveState = 'need-name'; render(); }
    return;
  }
  saveState = send('saveSetup', { setup: setupForm() }) ? 'saving' : '';
  if (currentView() === 'setup') render();
}
document.addEventListener('change', (e) => {
  if (!e.target.dataset.f) return;
  clampField(e.target);
  saveSetup();
});

document.addEventListener('input', (e) => {
  if (e.target.dataset.f) {
    setField(e.target);
    clearTimeout(setupTimer);
    setupTimer = setTimeout(saveSetup, 500);
    return;
  }
  const role = e.target.closest('[data-composer]')?.dataset.composer;
  if (role) { drafts[role] = e.target.value; if (drafts[role].trim()) tellTyping(role); }
  if (role === 'expert') drawTally();
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'cap-form') return act('setCap', { cap: $('#cap').value });
  if (e.target.id === 'rate-form') return act('offerRate', { expertId: e.target.dataset.expert, perHour: $('#rate').value });
  if (e.target.id === 'invite-form') return act('invite', { name: $('#invite-name').value, role: $('#invite-role').value });
  const role = e.target.dataset.composer;
  if (!role || !drafts[role].trim()) return;
  if (role === 'customer' && (!inCall(mine) ? chat?.thinking : mine?.phase === 'settling')) return;
  if (role === 'expert' && state?.phase === 'settling') return;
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
  if (WIDGET && e.key === 'Escape' && !document.querySelector('dialog[open]')) return tellHost('close');
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  const tab = step && e.target.closest?.('[role=tab]');
  if (!tab) return;
  const all = [...tab.parentElement.children];
  const next = all[(all.indexOf(tab) + step + all.length) % all.length].id;
  document.getElementById(next).click();
  document.getElementById(next).focus();
});

/** A question picked further down the page: show the phone, and send it from there. */
function tryQuestion(text) {
  $('#try').scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  side = 'customer';
  render();
  if (myPhase() !== 'idle') return notice('Finish the case on the phone first, then pick another question.');
  if (!busy && !chat.thinking) act('ask', { text });
}
if (!WIDGET) {
  startLanding({
    tryQuestion,
    onLanding: () => Boolean(config) && currentView() === 'both',
    canType: () => mine?.phase === 'idle' && chat && !chat.messages.some((m) => m.from === 'customer'),
  });
}

addEventListener('hashchange', () => {
  joinedView = null;
  document.body.dataset.view = currentView();
  if (!WIDGET) paint('#top', drawTop());
  join();
  scrollTo(0, 0);
});
