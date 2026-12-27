// Draws the customer, expert and company views, and the widget, from the server's state.
import { clock, connect, costSoFar, txLink, usd } from './stellar-client.js';
import { CallAudio } from './webrtc.js';
import { sampleId, shrink } from './photo.js';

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
let expertTab = 'live';
const ends = { customer: null, expert: null }; // audio ends held by this window
const audio = { customer: { status: 'off' }, expert: { status: 'off' } };

// First lines for the sample ticket. They sit in the message box and can be changed.
const SAMPLE = 'TX-8841';
const DRAFTS = {
  expert: 'Hi Amara! I’m David from compliance. I see the name match hold. If you have your secondary ID, I can verify and clear this in 30 seconds.',
  customer: 'Yes, uploading it right now.',
};
const drafts = { expert: '', customer: '' };

const elapsedNow = (s) => Math.min(s.elapsed + (performance.now() - receivedAt) / 1000, s.terms.maxSecs);
const inCall = (s) => ['active', 'settling'].includes(s?.phase);
const expertName = () => config.company.expert.name;
const expertFirst = () => expertName().split(' ')[0];
const word = (s) => (s.ticket?.mode === 'chat' ? 'Chat' : 'Call');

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
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="M8 12.300l2.700 2.700L16 9.500" stroke="#fff"/>',
  bot: '<rect x="5" y="8" width="14" height="10" rx="3"/><path d="M12 8V4.500M9.500 12.500v1M14.500 12.500v1"/>',
};
const icon = (name, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const face = (who, size, customer) => {
  if (who === 'expert') return `<img class="face" src="img/${size > 40 ? 'david-large' : 'david'}.jpg" width="${size}" height="${size}" alt="${esc(expertName())}">`;
  if (who === 'assistant') return `<span class="bot">${icon('bot', 18)}</span>`;
  if (customer.photo) return `<img class="face" src="${esc(customer.photo)}" width="${size}" height="${size}" alt="${esc(customer.name)}">`;
  return `<span class="face letter" style="width:${size}px;height:${size}px;font-size:${size * 0.42}px" aria-hidden="true">${esc(customer.name[0]?.toUpperCase())}</span>`;
};

const button = (action, label, kind = '', attrs = '') =>
  `<button type="button" class="btn ${kind}" data-action="${action}" ${busy ? 'disabled' : ''} ${attrs}>${busy === action ? 'One moment…' : label}</button>`;

const wave = (role) => `<span class="wave" data-wave="${role}" aria-hidden="true">${'<i></i>'.repeat(20)}</span>`;
const stamp = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const out = (hash, label) => `<a href="${txLink(hash)}" target="_blank" rel="noopener">${label}</a>`;

function messageList(viewer, messages, customer, { note = '', typing = false } = {}) {
  const first = customer.name.split(' ')[0];
  const names = {
    customer: `${first} (${viewer === 'customer' ? 'You' : 'Customer'})`,
    expert: `${expertFirst()} (${viewer === 'expert' ? 'You' : 'Expert'})`,
    assistant: `${config.company.name} assistant`,
  };
  const lines = messages.map((m) => (m.from === 'event' ? `<li class="event">${esc(m.text)}</li>` : `
    <li>${face(m.from, 28, customer)}<div>
      <div class="top"><b>${esc(names[m.from])}</b><time>${stamp(m.at)}</time></div>
      ${m.photo ? `<img class="photo" src="${esc(m.photo)}" alt="Photo sent by ${esc(first)}">` : `<p>${esc(m.text)}</p>`}
    </div></li>`));
  if (typing) lines.push(`<li>${face('assistant', 28)}<p class="muted">Writing…</p></li>`);
  if (note) lines.push(`<li class="event good">${esc(note)}</li>`);
  return `<ul class="chat" data-chat="${viewer}" tabindex="0" aria-label="Messages">${lines.join('')}</ul>`;
}

const composer = (role, ready) => `
  <form class="composer" data-composer="${role}">
    <label class="sr" for="say-${role}">Message</label>
    <input id="say-${role}" maxlength="500" autocomplete="off" placeholder="Write a message" value="${esc(drafts[role])}">
    <button class="btn" ${ready ? '' : 'disabled'}>Send</button>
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

const phoneHead = (line) => `<header class="app-head">
  <h1>${WIDGET ? esc(config.company.name) : 'Human on Call'}</h1><p>${line}</p>
  ${WIDGET ? `<button type="button" class="shut" data-action="shut" aria-label="Close chat">${icon('close', 18)}</button>` : ''}</header>`;

function drawCustomer() {
  const { phase } = mine;
  const { name, team, role } = config.company.expert;
  const who = `<p class="who">${esc(name)}<span class="sep">•</span><span class="muted">${esc(role)}</span></p>`;
  if (['checking', 'ringing', 'connecting'].includes(phase)) {
    const [head, line] = {
      checking: ['Finding a specialist', 'Paging the specialist…'],
      ringing: [`Calling a ${esc(team)}`, `${esc(expertFirst())} is reading your case`],
      connecting: [`${esc(expertFirst())} is joining`, 'Connecting you…'],
    }[phase];
    return `${phoneHead(head)}
      <div class="live"><span class="online calling">${face('expert', 60)}</span>${who}<p class="small muted">${line}</p></div>
      ${messageList('customer', mine.messages, chat.customer)}
      <div class="actions">${phase === 'connecting' ? '<p class="note">This takes a few seconds.</p>' : button('cancel', 'Cancel', 'full')}</div>`;
  }
  if (inCall(mine)) {
    const voice = mine.ticket.mode === 'call';
    const end = ends.customer;
    const live = phase === 'active';
    const note = voice ? audioNote('customer') || 'Active voice call' : 'Live chat';
    const time = '<span class="clock num" data-live="time"></span>';
    return `${phoneHead(`Live with ${esc(team)}`)}
      <div class="live">
        <span class="online">${face('expert', 60)}</span>${who}
        <div class="faces">${voice ? `${wave('customer')}${time}${wave('customer')}` : time}</div>
        <p class="badge"><span class="good" style="display:flex">${icon('check', 13)}</span>Covered by support<span>•</span>${note}</p>
      </div>
      ${messageList('customer', mine.messages, chat.customer, { note: mine.cleared && config.company.action.event })}
      ${composer('customer', live)}
      <div class="actions">
        ${voice ? `
        ${button('mute', `${icon(end?.micOn === false ? 'micOff' : 'mic')}${end?.micOn === false ? 'Unmute' : 'Mute'}`, '', `data-role="customer" aria-pressed="${end?.micOn === false}" ${end ? '' : 'disabled'}`)}
        ${button('sound', `${icon(end?.soundOn === false ? 'soundOff' : 'sound')}${end?.soundOn === false ? 'Sound off' : 'Speaker'}`, '', `data-role="customer" aria-pressed="${end?.soundOn === false}" ${end ? '' : 'disabled'}`)}` : ''}
        ${button('photo', `${icon('plus')}Send ID / Photo`, '', live ? '' : 'disabled')}
        ${live ? button('hangUp', `${voice ? icon('hangup') : ''}End ${word(mine)}`, 'stop') : '<button class="btn stop" disabled>Ending…</button>'}
        <p class="note">${voice ? `Voice goes directly to ${esc(expertFirst())}` : 'You pay nothing'}<span class="sep">•</span>Powered by Stellar</p>
      </div>`;
  }
  if (phase === 'settled') {
    return `${phoneHead(`${word(mine)} ended`)}
      <div class="live stack">
        <span class="online">${face('expert', 60)}</span>
        <h2 class="result">${mine.cleared ? esc(config.company.action.headline) : `Your ${word(mine).toLowerCase()} has ended`}</h2>
        ${mine.cleared ? `<p class="muted small">${esc(config.company.action.event)}</p>` : ''}
      </div>
      <div class="chat">
        <dl class="rows num">
          <div><dt>Time with ${esc(expertFirst())}</dt><dd>${clock(mine.receipt.seconds)}</dd></div>
          <div><dt>You paid</dt><dd>$0.00, covered by support</dd></div>
        </dl>
      </div>
      <div class="actions">
        ${button('reset', 'Back to chat', 'main full')}
        ${mine.disputed ? '<p class="note">Thanks. Support will review this.</p>' : button('dispute', 'Report a problem', 'full')}
      </div>`;
  }
  const { suggestions } = config.company;
  const fresh = !chat.messages.some((m) => m.from === 'customer');
  return `${phoneHead(WIDGET ? 'Support' : `${esc(config.company.name)} support`)}
    ${messageList('customer', chat.messages, chat.customer, { typing: chat.thinking })}
    ${fresh ? `<div class="chips">${suggestions.map((q) => `<button type="button" class="btn" data-suggest="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
    ${chat.handoff && !chat.thinking ? `<div class="offer">
      <div class="person">${face('expert', 36)}<div><b>${esc(name)}</b><span class="small muted">${esc(role)}. You pay nothing.</span></div></div>
      ${button('request', `${icon('phone')}Call`, 'main', 'data-mode="call"')}
      ${button('request', `${icon('chat')}Chat`, 'main', 'data-mode="chat"')}</div>` : ''}
    ${composer('customer', !chat.thinking)}`;
}

// ---------- Expert: the browser window ----------

const cardTitle = (text) => `<h1 class="card-title">${text}<span class="sep">•</span>Ticket #${esc(state.ticket.id)}</h1>`;
const caller = () => ({ name: state.ticket.customer, photo: state.ticket.photo });
const customerRow = (tools = '') => `
  <div class="row person">${face('customer', 32, caller())}<div><b>${esc(state.ticket.customer)}</b><span class="small muted">${esc(state.ticket.summary)}</span></div>${tools}</div>`;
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
      ${cardTitle(`Incoming ${word(state).toLowerCase()} from ${esc(state.ticket.customer)}`)}
      ${customerRow()}
      ${state.ticket.facts.length ? `<div class="row"><ul class="facts">${state.ticket.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
      <div><p class="row small muted" style="padding-bottom:0">${esc(state.ticket.reason || 'Passed on by the assistant.')}</p>${messageList('expert', state.messages, caller())}</div>
      <div class="row"><dl class="rows num">
        <div><dt>You earn</dt><dd>$${terms.ratePerSec}/sec, ${usd(terms.minFee)} minimum</dd></div>
        <div><dt>Paid by</dt><dd>${state.source === 'bot' ? `The ${esc(config.company.name)} assistant` : 'The company’s support desk'}</dd></div>
        ${state.summon ? `<div><dt>Paging fee, already yours</dt><dd>${usd(state.summon.fee)} ${out(state.summon.tx, 'x402 payment')}</dd></div>` : ''}
      </dl></div>
      <div class="actions">
        ${button('decline', 'Decline')}
        ${button('accept', `Accept ${word(state).toLowerCase()}`, 'main')}
        <p class="note">The clock starts when you accept.</p>
      </div></div>`;
  }
  if (phase === 'connecting') {
    return `<div class="card">${cardTitle(`Joining ${esc(state.ticket.customer)}`)}${customerRow()}
      <div class="live"><p>Locking ${usd(terms.ratePerSec * terms.maxSecs)} USDC on Stellar</p>
      <p class="small muted">Your pay is secured before you say a word. This takes a few seconds.</p></div></div>`;
  }
  if (inCall(state)) {
    const voice = state.ticket.mode === 'call';
    const end = voice ? ends.expert : null;
    const note = voice ? audioNote('expert') : '';
    return `<div class="card">
      ${cardTitle(`Live ${word(state)} with ${esc(state.ticket.customer)}`)}
      ${customerRow(expertTools(end))}
      <div class="live">
        <div class="faces">${voice ? wave('expert') : ''}${face('customer', 64, caller())}${voice ? wave('expert') : ''}</div>
        <p class="earned num"><span data-live="time"></span> elapsed<span class="sep">•</span><span class="good">+<span data-live="cost"></span> USDC</span></p>
        <p class="small muted num" style="margin-top:4px">${rateLine()}</p>
        ${note ? `<p class="small" style="margin-top:6px">${note}</p>` : ''}
      </div>
      ${messageList('expert', state.messages, caller(), { note: state.cleared && config.company.action.event })}
      ${composer('expert', phase === 'active')}
      <div class="actions">
        ${state.cleared ? `<button class="btn" disabled>${esc(config.company.action.done)}</button>` : button('approve', esc(config.company.action.label), '', phase === 'active' ? '' : 'disabled')}
        ${phase === 'settling' ? '<button class="btn" disabled>Settling on Stellar…</button>' : button('settle', 'End &amp; Settle Payout')}
        ${state.error ? `<p class="note" role="alert">${esc(state.error)}</p>` : '<p class="note">Settles to your wallet via Stellar Soroban escrow when you hang up.</p>'}
      </div></div>`;
  }
  if (phase === 'settled') {
    const { receipt } = state;
    return `<div class="card">
      ${cardTitle(`${word(state)} with ${esc(state.ticket.customer)}`)}
      <div class="live"><p class="big good num">+${usd(receipt.paid)} USDC</p><p class="muted">Paid to your wallet</p></div>
      <div class="row"><dl class="rows num">
        <div><dt>Time</dt><dd>${receipt.seconds} seconds</dd></div>
        <div><dt>Locked by the company</dt><dd>${usd(receipt.deposit)}</dd></div>
        <div><dt>Returned to the company</dt><dd>${usd(receipt.refund)}</dd></div>
        ${state.cleared ? `<div><dt>Outcome</dt><dd>${esc(config.company.action.done)}</dd></div>` : ''}
      </dl></div>
      <p class="row links">${out(state.endTx, 'Payout on Stellar')}${out(state.startTx, 'Deposit')}${state.summon ? out(state.summon.tx, 'x402 paging fee') : ''}${state.disputeTx ? out(state.disputeTx, 'Review flag') : ''}</p>
    </div>`;
  }
  return `<div class="empty"><h1>No calls right now</h1><p class="muted">When the assistant needs a person, the case shows up here before you accept. Keep this page open.</p></div>`;
}

const settledCalls = () => (treasury?.calls ?? []).filter((c) => c.status === 'settled');
const payerName = (c) => (c.source === 'bot' ? 'AI assistant' : 'Support desk');
const when = (c) => (c.startedAt ? new Date(c.startedAt * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not recorded');
const paidToday = () => settledCalls()
  .filter((c) => c.settledAt && new Date(c.settledAt * 1000).toDateString() === new Date().toDateString())
  .reduce((sum, c) => sum + c.paid, 0);

const table = (title, head, rows, none) => `
  <div class="card wide"><h1 class="card-title">${title}</h1>
  ${rows.length ? `<div class="table"><table class="num"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="row muted">${none}</p>`}</div>`;

const drawHistory = () => table('Past calls and chats',
  '<th>Started</th><th>Type</th><th>Paid by</th><th class="r">Time</th><th class="r">Earned</th><th>Status</th>',
  settledCalls().map((c) => `<tr><td>${when(c)}</td><td>${c.mode === 'chat' ? 'Chat' : 'Call'}</td><td>${payerName(c)}</td><td class="r">${clock(c.seconds)}</td><td class="r">${usd(c.paid)}</td><td>${c.disputed ? 'In review' : 'Settled'}</td></tr>`),
  'No calls yet.');

const drawPayouts = () => `
  <div class="duo">
    <div class="card"><div class="row"><p class="muted">Paid today</p><p class="big num">${usd(paidToday())}</p></div></div>
    <div class="card"><div class="row"><p class="muted">In your wallet</p><p class="big num">${treasury ? usd(treasury.expertBalance) : '…'}</p></div></div>
  </div>
  ${table('Payouts', '<th>Settled call</th><th class="r">Amount</th><th>Transaction</th>',
    settledCalls().map((c) => `<tr><td>${when(c)}</td><td class="r">${usd(c.paid)} USDC</td><td>${c.endTx ? out(c.endTx, 'View on Stellar') : 'Not recorded'}</td></tr>`),
    'No payouts yet.')}`;

const drawLock = () => `<header class="site-head"><p class="brand">${icon('chat', 21)}Human on Call</p></header>
  <div class="body"><form class="card" id="lock-form"><div class="row stack">
    <h1>Staff sign-in</h1>
    <div><label for="staff-key">Password</label><input id="staff-key" type="password" autocomplete="current-password" required></div>
    <button class="btn main">Sign in</button></div></form></div>`;

function drawExpert() {
  if (locked) return drawLock();
  const tabs = [['live', `Live ${word(state)}${inCall(state) ? ' [Active]' : state.phase === 'ringing' ? ' [Incoming]' : ''}`], ['history', 'History'], ['payouts', `Payouts (${usd(paidToday())} today)`]];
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

const snippet = () => `<script src="${location.origin}/widget.js" data-name="Customer name" data-reference="Ticket id" async></script>`;
const drawInstall = () => `<div class="card wide" style="margin-bottom:18px"><h1 class="card-title">Add it to your website</h1><div class="row stack">
  <p>Paste this line before <code>&lt;/body&gt;</code> on any page. Edit <code>company.json</code> to change the name, the help answers and when to hand over.</p>
  <pre tabindex="0"><code>${esc(snippet())}</code></pre>
  <p>${button('copy', 'Copy the line', 'main')} <a class="btn" href="/example.html" target="_blank" rel="noopener">See it on a sample website</a></p>
  <p class="small muted">${{ 'built-in': 'Answers now come from simple keyword matching, not an AI model. Connect your own bot or model in .env.', bot: 'Answers come from your own bot.', model: 'Answers come from the AI model you connected.' }[config.assistant]}</p>
</div></div>`;

function drawCompany() {
  if (locked) return drawLock();
  const head = `<header class="site-head"><p class="brand">${icon('chat', 21)}Human on Call</p></header>`;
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
    ${table('Calls and chats', '<th>No.</th><th>Started</th><th>Paid by</th><th class="r">Time</th><th class="r">Paid</th><th class="r">Returned</th><th>On Stellar</th>',
      calls.map((c) => {
        const done = c.status === 'settled';
        return `<tr><td>${c.callId}</td><td>${when(c)}</td><td>${payerName(c)}</td><td class="r">${done ? clock(c.seconds) : 'Live'}</td>
          <td class="r">${done ? usd(c.paid) : ''}</td><td class="r">${done ? usd(c.refund) : ''}</td>
          <td>${c.startTx ? out(c.startTx, 'Deposit') : ''} ${c.endTx ? out(c.endTx, 'Settlement') : ''}</td></tr>`;
      }), 'No calls yet.')}
  </div>`;
}

const drawControls = () => {
  const { view } = document.body.dataset;
  return `
    ${view === 'both' ? '' : '<a href="#">See both sides</a>'}
    <a href="/example.html" target="_blank" rel="noopener">See it on a sample website</a>
    ${view === 'company' ? '' : '<a href="#company">Add it to your site, balance and caps</a>'}`;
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
  if (!WIDGET) paint('#controls', drawControls());
  document.title = `${state?.phase === 'ringing' && view === 'expert' ? 'Incoming: ' : ''}${{ both: 'Demo', widget: 'Chat', customer: 'Customer', expert: 'Expert', company: 'Company' }[view]} | Human on Call`;
  tick();
}

function tick() {
  $('#phone-time').textContent = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/ [AP]M/, '');
  for (const [side, s] of [['#view-customer', mine], ['#view-expert', state]]) {
    if (!inCall(s)) continue;
    const elapsed = elapsedNow(s);
    $$(`${side} [data-live="time"]`).forEach((el) => { el.textContent = clock(elapsed); });
    $$(`${side} [data-live="cost"]`).forEach((el) => { el.textContent = usd(costSoFar(elapsed, s.terms)); });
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
  INCOMING_CALL: 'Calling the specialist.',
  CALL_ACCEPTED: 'Call connected.',
  CALL_DECLINED: 'The specialist can’t answer right now.',
  CALL_UNANSWERED: 'The specialist didn’t answer.',
  CALL_CANCELLED: 'Call cancelled.',
  HOLD_CLEARED: 'The specialist fixed the problem.',
  CALL_SETTLED: 'Call ended and settled on Stellar.',
};

function onMessage(message) {
  const { type } = message;
  if (type === 'rtc') return ends[message.to]?.receive(message);
  if (type === 'CHAT') { ({ chat } = message); if (busy === 'ask') busy = null; return render(); }
  if (type === 'TREASURY') { ({ treasury } = message); return render(); }
  if (type === 'CAP_CHANGED') { if (busy === 'setCap') notice('Daily cap saved on Stellar.'); busy = null; return render(); }
  if (type === 'ACTION_FAILED') {
    busy = null;
    if (['request', 'accept'].includes(message.action)) dropAudio();
    render();
    return notice(message.error);
  }

  ({ state, mine } = message);
  receivedAt = performance.now();
  if (type !== 'MESSAGE') busy = null;
  if (type === 'JOINED') {
    ({ treasury, config, chat, locked } = message);
    if (locked && staffKey()) { keep('hoc-staff', ''); notice('That password is not right.'); }
    if (WIDGET && !greeted) { greeted = true; tellHost('ready'); }
  }
  if (type === 'INCOMING_CALL') expertTab = 'live';
  const call = state?.ticket ? state : mine;
  const sample = call.ticket?.id === SAMPLE;
  if (type === 'CALL_ACCEPTED') {
    if (sample) drafts.expert = DRAFTS.expert;
    drafts.customer = '';
    if (call.ticket.mode === 'call') startAudio();
  }
  if (type === 'MESSAGE' && sample && call.messages.at(-1).text === DRAFTS.expert) {
    drafts.customer ||= DRAFTS.customer;
  }
  if (['idle', 'settling', 'settled'].includes(call.phase)) dropAudio();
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
let visitor = WIDGET ? {} : { reference: SAMPLE };
let greeted = false;
const join = () => send('join', { session, view: currentView(), customer: visitor, key: staffKey() });

// Only the page that embeds the widget may identify the visitor or hand over a chat.
const tellHost = (type) => parent !== window && parent.postMessage({ hoc: true, type }, '*');
if (WIDGET) {
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data?.hoc) return;
    if (e.data.type === 'identify') { visitor = e.data.customer ?? {}; join(); }
    if (e.data.type === 'handOver') send('handOver', { reason: e.data.reason, messages: e.data.messages });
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

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { expertTab = tab.dataset.tab; return render(); }
  const suggested = e.target.closest('[data-suggest]');
  if (suggested) return act('ask', { text: suggested.dataset.suggest });
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const { action, role, mode } = target.dataset;
  if (local[action]) { local[action](role); return render(); }
  if (action === 'request' && mode === 'call') takeEnd('customer');
  if (action === 'accept' && state.ticket.mode === 'call') takeEnd('expert');
  act(action, { mode });
});

document.addEventListener('input', (e) => {
  const role = e.target.closest('[data-composer]')?.dataset.composer;
  if (role) drafts[role] = e.target.value;
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'cap-form') return act('setCap', { cap: $('#cap').value });
  if (e.target.id === 'lock-form') { keep('hoc-staff', $('#staff-key').value); return join(); }
  const role = e.target.dataset.composer;
  if (!role || !drafts[role].trim()) return;
  const type = role === 'expert' ? 'reply' : inCall(mine) ? 'say' : 'ask';
  if (!send(type, { text: drafts[role] })) return notice('Not connected to the server. Trying again now.');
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

addEventListener('hashchange', () => { join(); scrollTo(0, 0); });
