// Draws the customer, expert and company views from the server's call state.
import { clock, connect, costSoFar, txLink, usd } from './stellar-client.js';
import { CallAudio } from './webrtc.js';
import { sampleId, shrink } from './photo.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const VIEWS = ['customer', 'expert', 'company'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let state = null;
let treasury = null;
let config = null;
let receivedAt = 0;
let busy = null; // action waiting on the server
let expertTab = 'live';
let pager = 'support'; // who calls David: the support desk, or the AI bot over x402
const ends = { customer: null, expert: null }; // audio ends held by this window
const audio = { customer: { status: 'off' }, expert: { status: 'off' } };

// First lines to start the demo conversation. They sit in the message box and can be changed.
const DRAFTS = {
  expert: 'Hi Amara! I’m David from compliance. I see the name match hold. If you have your secondary ID, I can verify and clear this in 30 seconds.',
  customer: 'Yes, uploading it right now.',
};
const drafts = { expert: '', customer: '' };

const elapsedNow = () => Math.min(state.elapsed + (performance.now() - receivedAt) / 1000, state.terms.maxSecs);
const inCall = () => ['active', 'settling'].includes(state.phase);
const firstName = () => state.ticket.customer.split(' ')[0];

// ---------- Shared pieces ----------

const ICONS = {
  chat: '<path d="M12 4a8 8 0 0 0-6.900 12L4 20l4.100-1.100A8 8 0 1 0 12 4z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>',
  micOff: '<path d="M15 10V6a3 3 0 0 0-5.700-1.300M9 9v2.500a3 3 0 0 0 4.500 2.600M5.500 11.500a6.500 6.500 0 0 0 10.300 5.200M18.500 11.500a6 6 0 0 1-.5 2.300M12 18v3M4 4l16 16"/>',
  sound: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>',
  soundOff: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  hangup: '<path d="M3.500 14.500c4.700-5 12.300-5 17 0l-2.300 2.300-3.200-1.600v-2.400a10 10 0 0 0-6 0v2.400l-3.200 1.600z" fill="currentColor"/>',
  check: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="M8 12.300l2.700 2.700L16 9.500" stroke="#fff"/>',
  bot: '<rect x="5" y="8" width="14" height="10" rx="3"/><path d="M12 8V4.500M9.500 12.500v1M14.500 12.500v1"/>',
};
const icon = (name, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const FACES = {
  customer: () => ({ small: 'img/amara.jpg', large: 'img/amara.jpg', name: state.ticket.customer }),
  expert: () => ({ small: 'img/david.jpg', large: 'img/david-large.jpg', name: 'David' }),
};
const face = (who, size) => {
  const f = FACES[who]();
  return `<img class="face" src="${size > 40 ? f.large : f.small}" width="${size}" height="${size}" alt="${esc(f.name)}">`;
};

const button = (action, label, kind = '', attrs = '') =>
  `<button type="button" class="btn ${kind}" data-action="${action}" ${busy ? 'disabled' : ''} ${attrs}>${busy === action ? 'One moment…' : label}</button>`;

const wave = (role) => `<span class="wave" data-wave="${role}" aria-hidden="true">${'<i></i>'.repeat(20)}</span>`;
const stamp = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const out = (hash, label) => `<a href="${txLink(hash)}" target="_blank" rel="noopener">${label}</a>`;

function chat(viewer) {
  const names = { customer: `${firstName()} (${viewer === 'customer' ? 'You' : 'Customer'})`, expert: `David (${viewer === 'expert' ? 'You' : 'Expert'})` };
  const lines = state.messages.map((m) => `
    <li>${face(m.from, 28)}<div>
      <div class="top"><b>${esc(names[m.from])}</b><time>${stamp(m.at)}</time></div>
      ${m.photo ? `<img class="photo" src="${esc(m.photo)}" alt="Photo sent by ${esc(firstName())}">` : `<p>${esc(m.text)}</p>`}
    </div></li>`);
  if (state.cleared) lines.push('<li class="event">David cleared the hold.</li>');
  return `<ul class="chat" data-chat="${viewer}" tabindex="0" aria-label="Messages">${lines.join('')}</ul>`;
}

const composer = (role) => `
  <form class="composer" data-composer="${role}">
    <label class="sr" for="say-${role}">Message</label>
    <input id="say-${role}" maxlength="500" autocomplete="off" placeholder="Write a message" value="${esc(drafts[role])}">
    <button class="btn" ${state.phase === 'active' ? '' : 'disabled'}>Send</button>
  </form>`;

function audioNote(role) {
  const { status, hasMic } = audio[role];
  if (status === 'off') return 'Sound is in the window that took this call';
  if (status === 'connecting') return 'Connecting sound…';
  if (status === 'failed') return 'Sound could not connect. You can still write';
  if (!hasMic) return 'Allow your microphone to speak';
  return '';
}

// ---------- Customer: the phone ----------

const phoneHead = (line) => `<header class="app-head"><h1>Human on Call</h1><p>${line}</p></header>`;

function drawCustomer() {
  const { phase } = state;
  if (phase === 'ringing' || phase === 'connecting') {
    return `${phoneHead(phase === 'ringing' ? 'Calling a compliance expert' : 'David is joining')}
      <div class="live">
        <span class="online calling">${face('expert', 60)}</span>
        <p style="margin-top:12px">David S.<span class="sep">•</span><span class="muted">Senior Specialist</span></p>
        <p class="small muted" style="margin-top:4px">${phase === 'ringing' ? 'He’s reading your case now' : 'Connecting your call…'}</p>
      </div>
      ${chat('customer')}
      <div class="actions">
        ${phase === 'ringing' ? button('cancel', 'Cancel', 'full') : '<p class="note">This takes a few seconds.</p>'}
      </div>`;
  }
  if (inCall()) {
    const end = ends.customer;
    const note = audioNote('customer');
    return `${phoneHead('Live with Compliance Expert')}
      <div class="live">
        <span class="online">${face('expert', 60)}</span>
        <p style="margin:9px 0 6px">David S.<span class="sep">•</span><span class="muted">Senior Specialist</span></p>
        <div class="faces">${wave('customer')}<span class="clock num" data-live="time"></span>${wave('customer')}</div>
        <p class="badge" style="margin-top:9px"><span class="good" style="display:flex">${icon('check', 13)}</span>Covered by support<span>•</span>${note || 'Active voice call'}</p>
      </div>
      ${chat('customer')}
      ${composer('customer')}
      <div class="actions">
        ${button('mute', `${icon(end?.micOn === false ? 'micOff' : 'mic')}${end?.micOn === false ? 'Unmute' : 'Mute'}`, '', `data-role="customer" aria-pressed="${end?.micOn === false}" ${end ? '' : 'disabled'}`)}
        ${button('sound', `${icon(end?.soundOn === false ? 'soundOff' : 'sound')}${end?.soundOn === false ? 'Sound off' : 'Speaker'}`, '', `data-role="customer" aria-pressed="${end?.soundOn === false}" ${end ? '' : 'disabled'}`)}
        ${button('photo', `${icon('plus')}Send ID / Photo`, '', phase === 'active' ? '' : 'disabled')}
        ${phase === 'settling' ? '<button class="btn stop" disabled>Ending…</button>' : button('end', `${icon('hangup')}End Call`, 'stop', 'data-role="customer"')}
        <p class="note">Voice goes directly to David<span class="sep">•</span>Powered by Stellar</p>
      </div>`;
  }
  if (phase === 'settled') {
    return `${phoneHead('Call ended')}
      <div class="live stack">
        <span class="online">${face('expert', 60)}</span>
        <h2 style="font-size:17px;font-weight:600">${state.cleared ? 'Your transfer is on its way' : 'Your transfer is still on hold'}</h2>
        <p class="muted small">${state.cleared ? 'David cleared the hold.' : 'David didn’t clear the hold on this call.'}</p>
      </div>
      <div class="chat">
        <dl class="rows num">
          <div><dt>Time with David</dt><dd>${clock(state.receipt.seconds)}</dd></div>
          <div><dt>You paid</dt><dd>$0.00, covered by support</dd></div>
        </dl>
      </div>
      <div class="actions">
        ${button('reset', 'Done', 'main full')}
        ${state.disputed ? `<p class="note">${state.disputeTx ? 'Thanks. Support will review this call.' : 'Sending your report…'}</p>` : button('dispute', 'Report a problem', 'full')}
      </div>`;
  }
  const bot = pager === 'bot';
  return `${phoneHead('Support for your transfer')}
    <div class="live stack">
      <p class="big">$5,000</p>
      <p>USD → NGN<span class="sep">•</span><span class="muted">On hold</span></p>
    </div>
    <ul class="chat">
      <li>${face('customer', 28)}<div><div class="top"><b>${esc(firstName())} (You)</b></div><p>${esc(state.ticket.opening)}</p></div></li>
      <li><span class="bot">${icon('bot', 18)}</span><div><div class="top"><b>Support bot</b></div>
        <p>${bot
          ? 'It’s held because your name is close to one on a watch list. I’m not sure enough to clear it, so I can pay a specialist to join.'
          : 'It’s held because your name is close to one on a watch list. I can’t clear that myself, but a person can.'}</p></div></li>
    </ul>
    <div class="actions">
      ${button(bot ? 'askBot' : 'escalate', 'Talk to a specialist', 'main full')}
      <p class="note">Covered by support. You pay nothing.</p>
    </div>`;
}

// ---------- Expert: the browser window ----------

const cardTitle = (text) => `<h1 class="card-title">${text}<span class="sep">•</span>Ticket #${esc(state.ticket.id)}</h1>`;
const customerRow = (tools = '') => `
  <div class="row person">${face('customer', 32)}<div><b>${esc(state.ticket.customer)}</b><span class="small muted">${esc(state.ticket.transfer)}</span></div>${tools}</div>`;
const expertTools = (end) => (end ? `<div class="tools">
  ${button('mute', `${icon(end.micOn ? 'mic' : 'micOff', 14)}${end.micOn ? 'Mute' : 'Unmute'}`, '', `data-role="expert" aria-pressed="${!end.micOn}"`)}
  ${button('sound', `${icon(end.soundOn ? 'sound' : 'soundOff', 14)}${end.soundOn ? 'Speaker' : 'Sound off'}`, '', `data-role="expert" aria-pressed="${!end.soundOn}"`)}</div>` : '');
const rateLine = () => {
  const { ratePerSec } = state.terms;
  return `Rate: $${ratePerSec}/sec (${usd(ratePerSec * 60)}/min)<span class="sep">•</span>Escrow: ${usd(state.deposit)} USDC locked<span class="sep">•</span>Stellar Testnet`;
};

function drawLive() {
  const { phase, terms } = state;
  if (phase === 'ringing') {
    return `<div class="card">
      ${cardTitle(`Incoming call from ${esc(state.ticket.customer)}`)}
      ${customerRow()}
      <div class="row"><ul class="facts">${state.ticket.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>
      <div class="row"><dl class="rows num">
        <div><dt>You earn</dt><dd>$${terms.ratePerSec}/sec, ${usd(terms.minFee)} minimum</dd></div>
        <div><dt>Paid by</dt><dd>${state.source === 'bot' ? 'The company’s AI bot' : 'The company’s support desk'}</dd></div>
        ${state.summon ? `<div><dt>Paging fee, already yours</dt><dd>${usd(state.summon.fee)} ${out(state.summon.tx, 'x402 payment')}</dd></div>` : ''}
      </dl></div>
      <div class="actions">
        ${button('decline', 'Decline')}
        ${button('accept', 'Accept call', 'main')}
        <p class="note">The clock starts when you accept.</p>
      </div></div>`;
  }
  if (phase === 'connecting') {
    return `<div class="card">${cardTitle(`Joining ${esc(state.ticket.customer)}`)}${customerRow()}
      <div class="live"><p>Locking ${usd(terms.ratePerSec * terms.maxSecs)} USDC on Stellar</p>
      <p class="small muted">Your pay is secured before you say a word. This takes a few seconds.</p></div></div>`;
  }
  if (inCall()) {
    const end = ends.expert;
    const note = audioNote('expert');
    return `<div class="card">
      ${cardTitle(`Live Call with ${esc(state.ticket.customer)}`)}
      ${customerRow(expertTools(end))}
      <div class="live">
        <div class="faces">${wave('expert')}${face('customer', 64)}${wave('expert')}</div>
        <p class="earned num"><span data-live="time"></span> elapsed<span class="sep">•</span><span class="good">+<span data-live="cost"></span> USDC</span></p>
        <p class="small muted num" style="margin-top:4px">${rateLine()}</p>
        ${note ? `<p class="small" style="margin-top:6px">${note}</p>` : ''}
      </div>
      ${chat('expert')}
      ${composer('expert')}
      <div class="actions">
        ${state.cleared ? '<button class="btn" disabled>Compliance Override Approved</button>' : button('approve', 'Approve Compliance Override', '', phase === 'active' ? '' : 'disabled')}
        ${phase === 'settling' ? '<button class="btn" disabled>Settling on Stellar…</button>' : button('end', 'End &amp; Settle Payout', '', 'data-role="expert"')}
        ${state.error ? `<p class="note" role="alert">${esc(state.error)}</p>` : '<p class="note">Settles to your wallet via Stellar Soroban escrow when you hang up.</p>'}
      </div></div>`;
  }
  if (phase === 'settled') {
    const { receipt } = state;
    return `<div class="card">
      ${cardTitle(`Call with ${esc(state.ticket.customer)}`)}
      <div class="live"><p class="big good num">+${usd(receipt.paid)} USDC</p><p class="muted">Paid to your wallet</p></div>
      <div class="row"><dl class="rows num">
        <div><dt>Time on the call</dt><dd>${receipt.seconds} seconds</dd></div>
        <div><dt>Locked by the company</dt><dd>${usd(receipt.deposit)}</dd></div>
        <div><dt>Returned to the company</dt><dd>${usd(receipt.refund)}</dd></div>
        <div><dt>Hold</dt><dd>${state.cleared ? 'Cleared' : 'Not cleared'}</dd></div>
      </dl></div>
      <p class="row links">${out(state.endTx, 'Payout on Stellar')}${out(state.startTx, 'Deposit')}${state.summon ? out(state.summon.tx, 'x402 paging fee') : ''}${state.disputeTx ? out(state.disputeTx, 'Review flag') : ''}</p>
    </div>`;
  }
  return `<div class="empty"><h1>No calls right now</h1><p class="muted">When a customer needs you, their case shows up here before you accept.</p></div>`;
}

const settledCalls = () => (treasury?.calls ?? []).filter((c) => c.status === 'settled');
const payerName = (c) => (c.source === 'bot' ? 'AI bot' : 'Support desk');
const when = (c) => (c.startedAt ? new Date(c.startedAt * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not recorded');
const paidToday = () => settledCalls()
  .filter((c) => c.settledAt && new Date(c.settledAt * 1000).toDateString() === new Date().toDateString())
  .reduce((sum, c) => sum + c.paid, 0);

const table = (title, head, rows, none) => `
  <div class="card wide"><h1 class="card-title">${title}</h1>
  ${rows.length ? `<div class="table"><table class="num"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="row muted">${none}</p>`}</div>`;

const drawHistory = () => table('Past calls',
  '<th>Started</th><th>Paid by</th><th class="r">Time</th><th class="r">Earned</th><th>Status</th>',
  settledCalls().map((c) => `<tr><td>${when(c)}</td><td>${payerName(c)}</td><td class="r">${clock(c.seconds)}</td><td class="r">${usd(c.paid)}</td><td>${c.disputed ? 'In review' : 'Settled'}</td></tr>`),
  'No calls yet.');

const drawPayouts = () => `
  <div class="duo">
    <div class="card"><div class="row"><p class="muted">Paid today</p><p class="big num">${usd(paidToday())}</p></div></div>
    <div class="card"><div class="row"><p class="muted">In your wallet</p><p class="big num">${treasury ? usd(treasury.expertBalance) : '…'}</p></div></div>
  </div>
  ${table('Payouts', '<th>Settled call</th><th class="r">Amount</th><th>Transaction</th>',
    settledCalls().map((c) => `<tr><td>${when(c)}</td><td class="r">${usd(c.paid)} USDC</td><td>${c.endTx ? out(c.endTx, 'View on Stellar') : 'Not recorded'}</td></tr>`),
    'No payouts yet.')}`;

function drawExpert() {
  const tabs = [['live', `Live Call${inCall() ? ' [Active]' : state.phase === 'ringing' ? ' [Incoming]' : ''}`], ['history', 'History'], ['payouts', `Payouts (${usd(paidToday())} today)`]];
  return `
    <header class="site-head">
      <p class="brand">${icon('chat', 21)}Human on Call</p>
      <div class="tabs" role="tablist" aria-label="Expert pages">${tabs.map(([id, label]) =>
        `<button role="tab" id="tab-${id}" data-tab="${id}" aria-controls="expert-body" aria-selected="${id === expertTab}" tabindex="${id === expertTab ? 0 : -1}" class="num">${label}</button>`).join('')}</div>
    </header>
    <div class="body" id="expert-body" role="tabpanel" aria-labelledby="tab-${expertTab}">${{ live: drawLive, history: drawHistory, payouts: drawPayouts }[expertTab]()}</div>`;
}

// ---------- Company ----------

const capMeter = (name, l) => `
  <div><b>${name}</b>
    <div class="meter" role="meter" aria-label="${name}, used today" aria-valuemin="0" aria-valuemax="${l.cap}" aria-valuenow="${l.spent}"><i style="width:${l.cap ? Math.min(l.spent / l.cap, 1) * 100 : 0}%"></i></div>
    <p class="small muted num">${usd(l.spent)} of ${usd(l.cap)} used today</p></div>`;

function drawCompany() {
  const head = `<header class="site-head"><p class="brand">${icon('chat', 21)}Human on Call</p></header>`;
  if (!treasury) return `${head}<div class="body"><p class="empty muted">Reading balances from Stellar…</p></div>`;
  const { balance, limits, calls } = treasury;
  return `${head}<div class="body">
    <div class="duo">
      <div class="card"><h1 class="card-title">Company balance</h1><div class="row stack">
        <p class="big num">${usd(balance)}</p>
        <p class="small muted">USDC on Stellar Testnet. <a href="${esc(config.contractUrl)}" target="_blank" rel="noopener">View the escrow contract</a></p>
        <form class="cap-form" id="cap-form">
          <div><label for="cap">Support desk daily cap ($)</label>
          <input id="cap" type="number" inputmode="decimal" min="0" max="500" step="0.01" required value="${limits.support.cap}"></div>
          <button class="btn" ${busy ? 'disabled' : ''}>${busy === 'setCap' ? 'Saving…' : 'Save cap'}</button>
        </form></div></div>
      <div class="card"><h2 class="card-title">Spending today</h2><div class="row stack">
        ${capMeter('Support desk', limits.support)}${capMeter('AI bot', limits.bot)}
        <p class="small muted">The contract enforces these caps. A live call counts its full deposit until it settles. Caps reset at midnight UTC.</p></div></div>
    </div>
    ${table('Calls', '<th>No.</th><th>Started</th><th>Paid by</th><th class="r">Time</th><th class="r">Paid</th><th class="r">Returned</th><th>On Stellar</th>',
      calls.map((c) => {
        const done = c.status === 'settled';
        return `<tr><td>${c.callId}</td><td>${when(c)}</td><td>${payerName(c)}</td><td class="r">${done ? clock(c.seconds) : 'Live'}</td>
          <td class="r">${done ? usd(c.paid) : ''}</td><td class="r">${done ? usd(c.refund) : ''}</td>
          <td>${c.startTx ? out(c.startTx, 'Deposit') : ''} ${c.endTx ? out(c.endTx, 'Settlement') : ''}</td></tr>`;
      }), 'No calls yet.')}
  </div>`;
}

const drawControls = () => {
  const view = document.body.dataset.view;
  const lock = state.phase !== 'idle';
  const option = (id, label) => `<button type="button" data-pager="${id}" aria-pressed="${pager === id}" ${lock ? 'disabled' : ''}>${label}</button>`;
  return `
    ${view === 'company' || view === 'expert' ? '' : `<div class="switch"><span id="pager-label">Who calls David?</span>
      <div class="options" role="group" aria-labelledby="pager-label">${option('support', 'Support desk')}${option('bot', `AI bot, pays ${usd(config.summonFee)} over x402`)}</div></div>`}
    ${view === 'both' ? '' : '<a href="#">See both sides</a>'}
    ${view === 'company' ? '' : '<a href="#company">Company balance and caps</a>'}`;
};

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
  el.innerHTML = html;
  const again = (id && document.getElementById(id)) || (action && $(`[data-action="${action}"]`, el));
  again?.focus({ preventScroll: true });
  if (cursor && again) again.setSelectionRange(...cursor);
  const list = $('[data-chat]', el);
  if (list) list.scrollTop = list.scrollHeight;
}

function render() {
  if (!state) return;
  const hash = location.hash.slice(1);
  const view = document.body.dataset.view = VIEWS.includes(hash) ? hash : 'both';
  const shown = { customer: ['both', 'customer'], expert: ['both', 'expert'], company: ['company'] };
  if (shown.customer.includes(view)) paint('#view-customer', drawCustomer());
  if (shown.expert.includes(view)) paint('#view-expert', drawExpert());
  if (shown.company.includes(view)) paint('#view-company', drawCompany());
  paint('#controls', drawControls());
  document.title = `${state.phase === 'ringing' && view === 'expert' ? 'Incoming call: ' : ''}${{ both: 'Demo', customer: 'Customer', expert: 'Expert', company: 'Company' }[view]} | Human on Call`;
  tick();
}

function tick() {
  $('#phone-time').textContent = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/ [AP]M/, '');
  if (!state || !inCall()) return;
  const elapsed = elapsedNow();
  $$('[data-live="time"]').forEach((el) => { el.textContent = clock(elapsed); });
  $$('[data-live="cost"]').forEach((el) => { el.textContent = usd(costSoFar(elapsed, state.terms)); });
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
  INCOMING_CALL: 'Calling David.',
  CALL_ACCEPTED: 'Call connected.',
  CALL_DECLINED: 'David declined the call.',
  CALL_CANCELLED: 'Call cancelled.',
  HOLD_CLEARED: 'David cleared the hold.',
  CALL_SETTLED: 'Call ended and settled on Stellar.',
};

function onMessage(message) {
  if (message.type === 'rtc') return ends[message.to]?.receive(message);
  if (message.type === 'TREASURY') { treasury = message.treasury; return render(); }
  if (message.type === 'CAP_CHANGED') { if (busy === 'setCap') notice('Daily cap saved on Stellar.'); busy = null; return render(); }
  if (message.type === 'ACTION_FAILED') {
    busy = null;
    if (['escalate', 'askBot', 'accept'].includes(message.action)) dropAudio();
    render();
    return notice(message.error);
  }

  state = message.state;
  receivedAt = performance.now();
  if (message.type !== 'MESSAGE') busy = null;
  if (message.type === 'HELLO') ({ treasury, config } = message);
  if (message.type === 'INCOMING_CALL') expertTab = 'live';
  if (message.type === 'CALL_ACCEPTED') { drafts.expert = DRAFTS.expert; drafts.customer = ''; startAudio(); }
  if (message.type === 'MESSAGE' && state.messages.at(-1).from === 'expert' && state.messages.length === 2) drafts.customer ||= DRAFTS.customer;
  if (['idle', 'settling', 'settled'].includes(state.phase)) dropAudio();
  if (message.type === 'CALL_DECLINED') notice('David declined the call. Nothing was charged.');
  if (['CALL_FAILED', 'CALL_BLOCKED'].includes(message.type)) notice(state.error);
  if (ANNOUNCE[message.type]) $('#announce').textContent = ANNOUNCE[message.type];
  render();
}

const send = connect({
  onMessage,
  onOpen: () => notice(null),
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
  const sendPhoto = (photo) => { send('say', { role: 'customer', photo }); dialog.close(); };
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
};

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { expertTab = tab.dataset.tab; return render(); }
  const choice = e.target.closest('[data-pager]');
  if (choice) { pager = choice.dataset.pager; return render(); }
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const { action, role } = target.dataset;
  if (local[action]) { local[action](role); return render(); }
  if (action === 'escalate' || action === 'askBot') takeEnd('customer');
  if (action === 'accept') takeEnd('expert');
  act(action, { role });
});

document.addEventListener('input', (e) => {
  const role = e.target.closest('[data-composer]')?.dataset.composer;
  if (role) drafts[role] = e.target.value;
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'cap-form') return act('setCap', { cap: $('#cap').value });
  const role = e.target.dataset.composer;
  if (!role || !drafts[role].trim()) return;
  if (!send('say', { role, text: drafts[role] })) return notice('Not connected to the server. Trying again now.');
  drafts[role] = '';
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

addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
