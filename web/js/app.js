// Draws the three screens from the server's call state and wires up the buttons.
import { clock, connect, costSoFar, txLink, usd } from './stellar-client.js';
import { WhisperEnd } from './webrtc.js';

const $ = (sel, root = document) => root.querySelector(sel);
const VIEWS = ['maya', 'david', 'treasury'];
const TITLES = { maya: 'Maya’s desk', david: 'David’s console', treasury: 'Treasury' };

let state = null;
let treasury = null;
let config = null;
let receivedAt = 0;
let busy = null; // action waiting on the server
let audio = { status: 'off', hasMic: true };
const ends = { maya: null, david: null }; // audio ends held by this window

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const elapsedNow = () => Math.min(state.elapsed + (performance.now() - receivedAt) / 1000, state.terms.maxSecs);

// ---------- Shared pieces ----------

const button = (action, label, kind = 'plain', extra = '') =>
  `<button class="btn ${kind}" data-action="${action}" ${busy ? 'disabled' : ''} ${extra}>${busy === action ? 'One moment…' : label}</button>`;

const waiting = (title, text) => `
  <div class="wait"><span class="spin" aria-hidden="true"></span><div><h2>${title}</h2><p class="muted small">${text}</p></div></div>`;

const errorLine = () => (state.error ? `<p class="error" role="alert">${esc(state.error)}</p>` : '');

const splitBar = () => `
  <div>
    <div class="split" aria-hidden="true"><i data-live="bar"></i></div>
    <p class="split-key num"><span data-live="paid"></span><span data-live="back"></span></p>
  </div>`;

const receiptLinks = () => `
  <p class="links">
    <a href="${txLink(state.endTx)}" target="_blank" rel="noopener">Settlement on Stellar Expert</a>
    <a href="${txLink(state.startTx)}" target="_blank" rel="noopener">Deposit</a>
    ${state.disputeTx ? `<a href="${txLink(state.disputeTx)}" target="_blank" rel="noopener">Review flag</a>` : ''}
  </p>`;

function audioLine() {
  if (state.source === 'bot') return '';
  const both = ends.maya && ends.david;
  const text = {
    off: 'The audio is in the window that took this call.',
    connecting: 'Connecting private audio…',
    connected: !audio.hasMic
      ? 'Connected, listen only. Allow the microphone in your browser to speak.'
      : both
        ? 'Private audio connected. Both ends are in this window, so sound is muted to stop echo.'
        : 'Private audio connected. The customer can’t hear this.',
    failed: 'The audio could not connect. The call is still billing: hang up if you can’t hear each other.',
  }[audio.status];
  return `<div class="audio"><span class="level" aria-hidden="true">${'<i></i>'.repeat(5)}</span><span>${text}</span></div>`;
}

const liveCall = (heading, role, extra = '') => `
  <div class="panel call stack">
    <h2>${heading}</h2>
    <div class="clock num"><span class="time" data-live="time"></span><span class="cost" data-live="cost"></span></div>
    ${splitBar()}
    ${audioLine()}
    ${errorLine()}
    ${extra}
    ${state.phase === 'settling'
      ? waiting('Settling on Stellar', 'Paying David and returning the rest in one transaction.')
      : role === 'david' && state.source === 'bot'
        ? button('end', 'End without answering', 'plain wide', 'data-role="david"')
        : button('end', 'End call and settle', 'stop wide', `data-role="${role}"`)}
  </div>`;

// ---------- Maya's desk ----------

function chat() {
  const bot = state.source === 'bot';
  const lines = [
    ['customer', esc(state.ticket.customer), 'My $5,000 has been stuck since yesterday. My sister needs it for her surgery deposit. What is going on?'],
  ];
  if (bot) {
    lines.push(['bot', 'Support bot', 'I can see it’s on a compliance hold because of a name mismatch. I’m not certain how to clear it, so I’m asking a specialist.']);
    if (state.ruling) lines.push(['bot', 'Support bot, with David’s answer', esc(state.ruling)]);
  } else {
    lines.push(['maya', 'Maya', state.phase === 'settled'
      ? 'Thanks for staying on the line. I have the answer from our compliance specialist now.'
      : 'I’m so sorry, Tomás. Stay on the line with me, I’m checking the hold now.']);
  }
  return `<ul class="chat">${lines.map(([who, name, text]) => `<li class="from-${who}"><b>${name}</b>${text}</li>`).join('')}</ul>`;
}

function mayaSide() {
  const { terms } = state;
  const deposit = usd(terms.ratePerSec * terms.maxSecs);
  const byBot = state.source === 'bot';
  switch (state.phase) {
    case 'ringing': return `
      <div class="panel stack">
        ${waiting('Calling David', 'He’s reading the case. Nothing is billed until he accepts.')}
        ${byBot ? `<p class="small">The bot paid a ${usd(state.summon.fee)} paging fee with x402.
          <a href="${txLink(state.summon.tx)}" target="_blank" rel="noopener">See the payment</a></p>` : ''}
        <div class="row">${button('goDavid', 'Answer as David', 'main')}${button('cancel', 'Cancel')}</div>
      </div>`;
    case 'connecting': return `<div class="panel">${waiting('David accepted', `Locking a ${deposit} deposit on Stellar. This takes a few seconds.`)}</div>`;
    case 'active':
    case 'settling':
      return liveCall(byBot ? 'David is answering the bot' : 'David is in your ear', byBot ? 'bot' : 'maya',
        byBot && state.phase === 'active' ? `<div class="row">${button('goDavid', 'Write the answer as David', 'main wide')}</div>` : '');
    case 'settled': return `
      <div class="panel stack">
        <h2>Call settled</h2>
        <dl class="rows num">
          <div><dt>Time on the call</dt><dd>${state.receipt.seconds} seconds</dd></div>
          <div><dt>Paid to David</dt><dd>${usd(state.receipt.paid)} USDC</dd></div>
          <div><dt>Returned to treasury</dt><dd>${usd(state.receipt.refund)} USDC</dd></div>
          ${state.summon ? `<div><dt>Paging fee (x402)</dt><dd>${usd(state.summon.fee)} USDC</dd></div>` : ''}
        </dl>
        ${receiptLinks()}
        ${errorLine()}
        <div class="row">
          ${button('reset', 'Back to the ticket', 'main')}
          ${state.disputeTx ? '<p class="muted small">Flagged for quality review.</p>'
            : state.disputed ? '<p class="muted small">Flagging…</p>' : button('dispute', 'Flag for review')}
        </div>
      </div>`;
    default: return `
      <div class="panel stack">
        <h2>Need a second opinion?</h2>
        <p class="muted">A vetted compliance specialist joins in your headset. The customer stays with you.</p>
        ${errorLine()}
        ${button('escalate', 'Escalate to compliance specialist', 'main wide')}
        <p class="terms num">$${terms.ratePerSec}/sec, ${usd(terms.minFee)} minimum, covered by the company cap</p>
      </div>
      <div class="panel stack">
        <h2>What if a bot had this ticket?</h2>
        <p class="muted small">It pays ${usd(config.summonFee)} over x402 to page David, then uses its own daily cap for the call.</p>
        ${button('askBot', 'Simulate AI bot escalation', 'plain wide')}
      </div>`;
  }
}

const drawMaya = () => `
  <h1>${esc(state.ticket.title)}</h1>
  <p class="lead">${state.source === 'bot'
    ? 'A support bot has this ticket. It isn’t sure enough to answer, so it is paying for a person.'
    : 'Maya handles first-line support. She has the customer on the phone and a hold she isn’t trained to clear.'}</p>
  <div class="cols">
    <div class="panel">
      <p class="ticket-head"><span>${esc(state.ticket.id)}</span><span class="hold">${esc(state.ticket.hold)}</span><span>${esc(state.ticket.customer)}, ${esc(state.ticket.route)}</span></p>
      ${chat()}
    </div>
    <div class="side">${mayaSide()}</div>
  </div>`;

// ---------- David's console ----------

const contextCard = () => `
  <div class="panel stack">
    <h2>${esc(state.ticket.title)}</h2>
    <p class="ticket-head"><span>${esc(state.ticket.id)}</span><span class="hold">${esc(state.ticket.hold)}</span><span>${esc(state.ticket.route)}</span></p>
    <ul class="facts">${state.ticket.facts.map((f) => `<li>${esc(state.source === 'bot' ? f.replace('Maya can’t', 'The bot can’t') : f)}</li>`).join('')}</ul>
  </div>`;

function drawDavid() {
  const { terms } = state;
  const byBot = state.source === 'bot';
  const caller = byBot ? 'A support bot' : 'Maya';
  let heading = 'No calls right now';
  let lead = 'When someone needs you, the case shows up here first so you can read it before you accept.';
  let side = '';
  if (state.phase === 'ringing') {
    heading = `${caller} needs you`;
    lead = 'Read the case first. The clock starts when you accept.';
    side = `
      <div class="panel stack">
        <dl class="rows num">
          <div><dt>You earn</dt><dd>$${terms.ratePerSec} per second</dd></div>
          <div><dt>Minimum</dt><dd>${usd(terms.minFee)}</dd></div>
          <div><dt>Time limit</dt><dd>${terms.maxSecs / 60} minutes</dd></div>
          ${byBot ? `<div><dt>Paging fee already paid</dt><dd>${usd(state.summon.fee)}</dd></div>` : ''}
        </dl>
        ${button('accept', byBot ? 'Accept and answer' : 'Accept whisper call', 'main wide')}
        ${button('decline', 'Decline', 'plain wide')}
      </div>`;
  } else if (state.phase === 'connecting') {
    heading = 'Connecting';
    lead = 'The company’s deposit is being locked, so your pay is guaranteed before you start.';
    side = `<div class="panel">${waiting('Locking the deposit', 'This takes a few seconds.')}</div>`;
  } else if (state.phase === 'active' || state.phase === 'settling') {
    heading = byBot ? 'The bot is waiting for your answer' : 'You’re on with Maya';
    lead = byBot ? 'Write what it should tell the customer.' : 'Only she can hear you.';
    side = liveCall('Your earnings', 'david', byBot && state.phase === 'active' ? `
      <div><label for="ruling">Your answer</label>
      <textarea id="ruling" maxlength="500" placeholder="Middle names alone don’t need a new ID. Add a note and release it."></textarea></div>
      ${button('answerBot', 'Send answer and settle', 'main wide')}` : '');
  } else if (state.phase === 'settled') {
    heading = `You earned ${usd(state.receipt.paid)}`;
    lead = `${state.receipt.seconds} seconds with ${byBot ? 'a support bot' : 'Maya'}. The USDC is already in your account.`;
    side = `<div class="panel stack">${receiptLinks()}</div>`;
  }
  const showCase = !['idle', 'checking', 'settled'].includes(state.phase);
  return `
    <h1>${heading}</h1><p class="lead">${lead}</p>
    ${showCase ? `<div class="cols">${contextCard()}<div class="side">${side}</div></div>` : side && `<div class="cols"><div>${side}</div></div>`}`;
}

// ---------- Treasury ----------

const capMeter = (name, l) => `
  <div>
    <h2>${name}</h2>
    <div class="meter" role="meter" aria-label="${name}, used today" aria-valuemin="0" aria-valuemax="${l.cap}" aria-valuenow="${l.spent}">
      <i style="width:${l.cap ? Math.min(l.spent / l.cap, 1) * 100 : 0}%"></i></div>
    <p class="num">${usd(l.spent)} of ${usd(l.cap)} used today</p>
  </div>`;

function callRow(c) {
  const link = (hash, label) => (hash ? `<a href="${txLink(hash)}" target="_blank" rel="noopener">${label}</a>` : 'Not recorded');
  const when = c.startedAt ? new Date(c.startedAt * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const settled = c.status === 'settled';
  return `<tr>
    <td>${c.callId}</td><td>${when}</td><td>${c.source === 'bot' ? 'Support bot' : 'Maya'}${c.disputed ? ' (flagged)' : ''}</td>
    <td class="r">${settled ? `${c.seconds}s` : 'Live'}</td>
    <td class="r">${settled ? usd(c.paid) : ''}</td><td class="r">${settled ? usd(c.refund) : ''}</td>
    <td>${link(c.startTx, 'Deposit')}</td><td>${settled ? link(c.endTx, 'Settlement') : ''}</td></tr>`;
}

function drawTreasury() {
  if (!treasury) return `<h1>Treasury</h1><p class="lead">Reading balances from Stellar…</p>`;
  const { balance, limits, calls } = treasury;
  return `
    <h1>Treasury</h1>
    <p class="lead">Finance sets a daily cap once. The contract enforces it on every call, so nobody has to approve calls one by one.</p>
    <div class="duo">
      <div class="panel stack">
        <h2>Company balance</h2>
        <p class="big num">${usd(balance)}</p>
        <p class="muted small">USDC on Stellar Testnet. <a href="${esc(config.contractUrl)}" target="_blank" rel="noopener">View the escrow contract</a></p>
        <form class="cap-form" id="cap-form">
          <div><label for="cap">Maya’s daily cap ($)</label>
          <input id="cap" name="cap" type="number" inputmode="decimal" min="0" max="500" step="0.01" required value="${limits.maya.cap}"></div>
          <button class="btn plain" ${busy ? 'disabled' : ''}>${busy === 'setCap' ? 'Saving…' : 'Save cap'}</button>
        </form>
      </div>
      <div class="panel stack">
        ${capMeter('Maya', limits.maya)}
        ${capMeter('Support bot', limits.bot)}
        <p class="muted small">A live call counts its full deposit until it settles. Caps reset at midnight UTC.</p>
      </div>
    </div>
    <div class="panel table-wrap">
      ${calls.length ? `<table>
        <caption>Calls</caption>
        <thead><tr><th>No.</th><th>Started</th><th>Agent</th><th class="r">Time</th><th class="r">Paid</th><th class="r">Returned</th><th colspan="2">On Stellar</th></tr></thead>
        <tbody class="num">${calls.map(callRow).join('')}</tbody></table>`
      : '<h2>Calls</h2><p class="muted">No calls yet. Start one from Maya’s desk.</p>'}
    </div>`;
}

// ---------- Drawing ----------

const draw = { maya: drawMaya, david: drawDavid, treasury: drawTreasury };
const currentView = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'maya');

function render() {
  if (!state) return;
  const view = currentView();
  for (const v of VIEWS) {
    const on = v === view;
    $(`#view-${v}`).hidden = !on;
    const tab = $(`#tab-${v}`);
    tab.setAttribute('aria-selected', on);
    tab.tabIndex = on ? 0 : -1;
  }
  document.title = `${state.phase === 'ringing' && view === 'david' ? 'Incoming call: ' : ''}${TITLES[view]} | Human on Call`;
  $('.dot').hidden = state.phase !== 'ringing';

  // Keep whatever the person is typing across a redraw.
  const typed = $('#ruling')?.value;
  const focused = document.activeElement?.id;
  $(`#view-${view}`).innerHTML = draw[view]();
  if (typed && $('#ruling')) $('#ruling').value = typed;
  if (['ruling', 'cap'].includes(focused)) $(`#${focused}`)?.focus();
  tickLive();
}

function tickLive() {
  if (!state || !['active', 'settling'].includes(state.phase)) return;
  const elapsed = elapsedNow();
  const cost = costSoFar(elapsed, state.terms);
  const set = (name, text) => document.querySelectorAll(`[data-live="${name}"]`).forEach((el) => { el.textContent = text; });
  set('time', clock(elapsed));
  set('cost', usd(cost));
  set('paid', `${usd(cost)} to David`);
  set('back', `${usd(state.deposit - cost)} back to treasury`);
  document.querySelectorAll('[data-live="bar"]').forEach((el) => { el.style.transform = `scaleX(${cost / state.deposit})`; });
}
setInterval(tickLive, 200);

let noticeTimer;
function notice(text) {
  const el = $('#notice');
  el.textContent = text ?? '';
  el.hidden = !text;
  clearTimeout(noticeTimer);
  if (text) noticeTimer = setTimeout(() => notice(null), 9000);
}

// ---------- Audio ----------

function takeEnd(role) {
  ends[role]?.close();
  ends[role] = new WhisperEnd({
    role,
    muted: false,
    send: (data) => send('rtc', data),
    onStatus: (status, hasMic) => { audio = { status, hasMic }; if (currentView() !== 'treasury') render(); },
    onLevel: (level) => document.querySelectorAll('.level i').forEach((bar, i) => {
      bar.style.transform = `scaleY(${Math.max(0.18, Math.min(1, level * [0.6, 0.85, 1, 0.8, 0.55][i] * 1.4))})`;
    }),
  });
}

function dropAudio() {
  for (const role of ['maya', 'david']) { ends[role]?.close(); ends[role] = null; }
  audio = { status: 'off', hasMic: true };
}

// ---------- Messages ----------

const ANNOUNCE = {
  INCOMING_CALL: 'Calling David.',
  CALL_ACCEPTED: 'Call connected. Billing has started.',
  CALL_DECLINED: 'David declined the call. Nothing was charged.',
  CALL_CANCELLED: 'Call cancelled. Nothing was charged.',
  CALL_SETTLED: 'Call settled on Stellar.',
};

function onMessage(message) {
  if (message.type === 'rtc') return ends[message.to]?.receive(message);
  if (message.type === 'TREASURY') {
    treasury = message.treasury;
    if (currentView() === 'treasury') render();
    return;
  }
  if (message.type === 'CAP_CHANGED') { busy = null; $('#announce').textContent = 'Daily cap saved on Stellar.'; return render(); }
  if (message.type === 'ACTION_FAILED') {
    busy = null;
    if (['escalate', 'accept'].includes(message.action)) dropAudio();
    render();
    return notice(message.error);
  }

  state = message.state;
  receivedAt = performance.now();
  busy = null;
  if (message.type === 'HELLO') ({ treasury, config } = message);
  if (message.type === 'CALL_ACCEPTED' && state.source === 'maya') {
    const both = Boolean(ends.maya && ends.david);
    for (const end of Object.values(ends)) if (end) { end.muted = both; end.start(); }
  }
  if (['idle', 'settling', 'settled'].includes(state.phase)) dropAudio();
  if (message.type === 'CALL_DECLINED') notice('David declined the call. Nothing was charged.');
  if (message.type === 'CALL_FAILED') notice(state.error);
  if (ANNOUNCE[message.type]) $('#announce').textContent = ANNOUNCE[message.type];
  render();
}

const send = connect({
  onMessage,
  onOpen: () => { $('#link-state').textContent = 'Stellar Testnet'; },
  onClose: () => { $('#link-state').textContent = 'Reconnecting…'; },
});

function act(type, data) {
  if (!send(type, data)) return notice('Not connected to the server. Trying again now.');
  busy = type;
  notice(null);
  render();
}

// ---------- Clicks and keys ----------

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-view]');
  if (tab) { location.hash = tab.dataset.view; return; }
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const { action, role } = target.dataset;
  if (action === 'goDavid') { location.hash = 'david'; return; }
  if (action === 'escalate') takeEnd('maya');
  if (action === 'accept' && state.source === 'maya') takeEnd('david');
  act(action, action === 'answerBot' ? { text: $('#ruling').value } : { role });
});

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'cap-form') return;
  e.preventDefault();
  act('setCap', { cap: $('#cap').value });
});

$('.tabs').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  const next = VIEWS[(VIEWS.indexOf(currentView()) + step + VIEWS.length) % VIEWS.length];
  location.hash = next;
  $(`#tab-${next}`).focus();
});

addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
