// The landing page's moving and touchable parts: the looping headline, the example questions,
// the month you can fill in, the walk through a real case, and the meter with its limit.
import { cost } from './pay.js';
import { clock, txLink, usd } from './stellar-client.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
const SPRING = 'cubic-bezier(.2, 1.4, .4, 1)';
const DOLLARS = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const count = (n, thing) => `${n} ${thing}${n === 1 ? '' : 's'}`;

let paused = false;
const still = () => paused || calm.matches || document.hidden;

// ---------- Example questions ----------

// The second value says who answers each one in the demo. Checked against company.json.
const QUESTIONS = [
  ['What are your fees?', 'ai'], ['My transfer is stuck', 'person'], ['When will my money arrive?', 'ai'],
  ['I sent it to the wrong account', 'person'], ['Can I cancel a transfer?', 'ai'], ['My card was stolen', 'person'],
  ['What’s the exchange rate?', 'ai'], ['My transfer has been on hold for two days', 'person'], ['How much can I send?', 'ai'],
];

/** @param copy the second copy, which only makes the loop seamless */
const questionRow = (first, copy) => `<ul ${copy ? 'aria-hidden="true"' : ''}>${QUESTIONS.map(([q, who]) =>
  `<li><button type="button" data-try="${q}" ${copy ? 'tabindex="-1"' : ''}>${q}<span class="who ${who}">${who === 'ai' ? 'AI answers' : `${first} answers`}</span></button></li>`).join('')}</ul>`;

export const drawQuestions = (company, expert) => (company !== 'Sample Pay' ? '' : `
  <div class="ask-head"><p><b>Tap a question</b> <span class="muted">to send it from the phone above.</span></p>
    <button type="button" class="link" data-pause aria-pressed="${paused}">${paused ? 'Play motion' : 'Pause motion'}</button></div>
  <div class="belt"><div class="belt-in">${questionRow(expert, false)}${questionRow(expert, true)}</div></div>`);

// ---------- A month you can fill in ----------

const WORK_HOURS = 8;
const PAGE_FEE = 0.1; // the AI pays this for each case it hands over
const MOST_A_DAY = 3;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const month = [0, 1, 0, 0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0];
const set = { salary: 3000, rate: 100, minutes: 8, call: 9 };

const slider = (id, label, min, max, step) => `<div class="slide"><label for="s-${id}">${label}</label><output class="num" id="o-${id}" for="s-${id}"></output>
  <input type="range" id="s-${id}" data-slide="${id}" min="${min}" max="${max}" step="${step}" value="${set[id]}"></div>`;

// An idle day is an empty chair. A day with a case has the expert in it.
const CHAIR = `<svg viewBox="0 0 64 46" aria-hidden="true"><g fill="#cfc8b6"><rect x="23" y="9" width="18" height="19" rx="6"/><rect x="19" y="26" width="26" height="6" rx="3"/><path d="M30.500 32h3v7h-3zM22 39h20v3H22z"/></g></svg>`;
const EXPERT = `<svg viewBox="0 0 64 46" aria-hidden="true"><path d="M14 46c0-12 7-18 18-18s18 6 18 18z" fill="#fff"/><path d="M28 24h8v7a4 4 0 0 1-8 0z" fill="#a8683f"/><circle cx="32" cy="18" r="8.5" fill="#c07d4f"/><path d="M23 18c-1-9 4-12.500 9-12.500S42 9 41 18c-2-4-4-5.500-9-5.500S25 14 23 18z" fill="#171716"/><path d="M21 37h22l2 9H19z" fill="#171716"/></svg>`;

const drawMonth = () => `<section class="play" aria-labelledby="month-title">
  <div class="stack"><h2 id="month-title">The problem with paying by the month</h2>
    <p>A frozen transfer or a payment nobody recognises needs an expert, not a chatbot. Those don’t happen all day, but a monthly salary runs all day.</p>
    <p>Every empty chair is a day you paid for and nobody needed help. Tap a day to add a case, and put in your own numbers.</p>
    ${slider('salary', 'Expert’s monthly salary', 500, 8000, 100)}
    ${slider('rate', 'Or their hourly rate', 10, 300, 5)}
    ${slider('minutes', 'Time on each case', 1, 15, 1)}</div>
  <div class="paper calendar"><div class="rings" aria-hidden="true">${'<i></i>'.repeat(6)}</div>
    <div class="days">${DAYS.map((d) => `<span aria-hidden="true">${d}</span>`).join('')}
      ${month.map((_, i) => `<button type="button" data-day="${i}"></button>`).join('')}</div>
    <div class="panel-row"><p class="small muted">Tap a day, up to ${MOST_A_DAY} cases.</p>
      <span><button type="button" class="link" data-month="clear">Clear</button> <button type="button" class="btn small" data-month="play">Play a random month</button></span></div>
    <div class="bills">
      <div><p>Monthly salary <b class="num" id="bill-salary"></b></p><div class="bar"><i id="bar-salary"></i></div><p class="small muted" id="note-salary"></p></div>
      <div><p>Human on Call <b class="num" id="bill-ours"></b></p><div class="bar ours"><i id="bar-ours"></i></div><p class="small muted" id="note-ours"></p></div>
    </div>
    <p class="verdict" id="verdict"></p>
  </div></section>`;

const spell = (minutes) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`);
const text = (sel, value) => { const el = $(sel); if (el && el.textContent !== value) el.textContent = value; };

function showMonth() {
  if (!$('#verdict')) return;
  const cases = month.reduce((a, b) => a + b, 0);
  const minutes = cases * set.minutes;
  const ours = (minutes / 60) * set.rate + cases * PAGE_FEE;
  const paidHours = month.length * WORK_HOURS;
  const top = Math.max(set.salary, ours);
  $$('[data-day]').forEach((el, i) => {
    if (el.dataset.n === String(month[i])) return;
    el.dataset.n = month[i];
    el.innerHTML = month[i] ? `${EXPERT}<span class="said-n">${'<i></i>'.repeat(month[i])}</span>` : `${CHAIR}<b class="z" style="animation-delay:${(i * 7) % 11 * -0.5}s" aria-hidden="true">z</b>`;
    el.setAttribute('aria-label', `Week ${Math.floor(i / 5) + 1}, ${DAYS[i % 5]}: ${month[i] ? count(month[i], 'case') : 'no cases'}`);
  });
  text('#o-salary', DOLLARS.format(set.salary));
  text('#o-rate', `${DOLLARS.format(set.rate)} an hour`);
  text('#o-minutes', `${set.minutes} min`);
  text('#bill-salary', DOLLARS.format(set.salary));
  text('#bill-ours', usd(ours));
  $('#bar-salary').style.transform = `scaleX(${set.salary / top})`;
  $('#bar-ours').style.transform = `scaleX(${ours / top})`;
  text('#note-salary', `${paidHours} hours paid, ${spell(minutes)} of them helping customers`);
  text('#note-ours', cases ? `${count(cases, 'case')}, ${spell(minutes)}, and $0.10 a case for the AI to bring them in` : 'No hard questions, nothing to pay');
  text('#verdict', ours > set.salary ? 'This busy, a salary costs you less.'
    : `That’s ${DOLLARS.format(set.salary - ours)} less than the salary.`);
}

let playing = 0;
function playMonth() {
  clearTimeout(playing);
  month.fill(0);
  const next = (i) => {
    if (i >= month.length) return;
    // About one day in three has a hard question.
    month[i] = Math.random() < 0.35 ? 1 + Math.floor(Math.random() * 2) : 0;
    showMonth();
    if (calm.matches) return next(i + 1);
    $(`[data-day="${i}"]`)?.animate([{ transform: 'scale(.86)' }, { transform: 'none' }], { duration: 180, easing: EASE });
    playing = setTimeout(() => next(i + 1), 110);
  };
  next(0);
}

// ---------- One real case, step by step ----------

// Our own test run on the live site, with test USDC. Every ID is in docs/test-run.md.
const TX = {
  rate: 'cfe14c333e7785f0483aac55cd3c5f3e94e0ef2c8ce4cbe735e60e3c7bb05c99',
  page: '2b9f3dfe9603aaf6b4bd416aa0032bcdd7ac554e11e4b2f03517a2a801e5ec9f',
  chat: 'fce209b92c772597902b6f37c565ec93a3131f32ee845fc8af53b10201cf61b5',
  call: '50d16b94cfa25e1fdc7d78d0f42ae4c312bb514564481f76e032be25b517c869',
  paid: '64cc074f97b52030cba4f961bed12825e39f7610deb407e63543c02050cc0b1f',
};
const link = (id, label) => `<a href="${txLink(TX[id])}" target="_blank" rel="noopener">${label}</a>`;
const RUN = { per: 'word', perHour: 60, maxUnits: 100 };
const [WORDS, SECS] = [31, 35];
const chatPay = cost(WORDS, RUN);
const callPay = cost(SECS, { ...RUN, per: 'second', maxUnits: 240 });
const COINS = 14; // about ten cents each: eight for the chat, six for the call
const jar = () => {
  const coins = Array.from({ length: COINS }, (_, i) => {
    const row = Math.floor(i / 4);
    return `<ellipse class="coin" cx="${55 + (i % 4) * 26 + (row % 2) * 4}" cy="${170 - row * 25}" rx="12" ry="12" fill="${i < 8 ? '#0a58bd' : '#8fb3e3'}"/>`;
  }).join('');
  return `<svg class="jar" viewBox="0 0 190 200" aria-hidden="true"><rect x="28" y="38" width="134" height="150" rx="26" fill="#fff"/>${coins}
    <rect class="lid" x="40" y="18" width="110" height="24" rx="8" fill="#171716"/></svg>`;
};
const key = (color, what, amount, id) => `<p class="key-line"><i style="background:${color}"></i>${what}, <b class="num">${amount}</b> <span class="small">${link(id, 'See it on Stellar')}</span></p>`;

const STEPS = [
  ['You set the rate.', '$50 an hour or $1,000, it’s your deal. It starts when your expert accepts it.', () => `
    <div class="tag-card"><p>Kola Pay offered Bisi</p><p class="huge num">$60 <span>an hour</span></p><span class="stamp">Accepted</span></div>
    <p class="small">${link('rate', 'See it on Stellar')}</p>`],
  ['Earnings add up.', 'Each case goes on your expert’s balance, locked on Stellar so they know it’s there.', () => `
    <div class="jar-row">${jar()}<div class="stack"><p>Bisi’s balance</p><p class="huge num" data-count="${chatPay + callPay}">${usd(chatPay + callPay)}</p>
    ${key('#0a58bd', `Chat, ${WORDS} words`, usd(chatPay), 'chat')}${key('#8fb3e3', `Call, ${SECS} seconds`, usd(callPay), 'call')}</div></div>`],
  ['You review and approve.', 'Read what they did, hold anything that looks wrong, and pay the rest in one click.', () => `
    <div class="receipt"><p><b>Kola Pay</b><span>Transfer on hold</span></p><p><span>Chat, ${WORDS} words</span><span class="num">${usd(chatPay)}</span></p><p><span>Call, ${SECS} seconds</span><span class="num">${usd(callPay)}</span></p>
      <p class="total"><b>To Bisi</b><b class="num">${usd(chatPay + callPay)}</b></p><span class="stamp">Paid</span></div>
    <p class="small">${link('paid', 'See the payment on Stellar')}</p>`],
  ['Nobody gets stuck.', 'If you haven’t reviewed a month seven days after it ends, your expert can collect it.', () => `
    <p class="lead-line">The founder forgets to look.</p>
    <div class="week" aria-hidden="true">${Array.from({ length: 7 }, (_, i) => `<i>${i + 1}</i>`).join('')}</div>
    <p class="lead-line">Seven days later, Bisi collects the money without asking anyone.</p>`],
];
let step = 0;

const drawSteps = () => `<section class="play" aria-labelledby="steps-title">
  <div><h2 id="steps-title">How the month works</h2>
    <div class="steps" role="tablist" aria-label="How the month works" aria-orientation="vertical">${STEPS.map(([title, body], i) => `
      <button type="button" role="tab" id="step-${i}" data-step="${i}" aria-controls="step-panel"><b>${title}</b><span>${body}</span></button>`).join('')}</div></div>
  <div class="stage-box"><div id="step-panel" role="tabpanel"></div>
    <p class="small muted" id="step-from"></p></div></section>`;

function showStep(i, moving = true) {
  const panel = $('#step-panel');
  if (!panel) return;
  step = i;
  $$('[data-step]').forEach((el, n) => {
    el.setAttribute('aria-selected', n === i);
    el.tabIndex = n === i ? 0 : -1;
  });
  panel.setAttribute('aria-labelledby', `step-${i}`);
  panel.innerHTML = STEPS[i][2]();
  text('#step-from', i < 3 ? 'From our own test run on this site, with test money.' : 'This is a rule in the contract. Our test run was paid before it was needed.');
  if (!moving || still()) return;
  [...panel.children].forEach((el, n) => el.animate([{ opacity: 0, transform: 'translateX(48px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: n * 80, easing: SPRING, fill: 'backwards' }));
  const each = (sel, frames, options) => $$(sel, panel).forEach((el, n) => el.animate(frames, { easing: EASE, fill: 'backwards', ...options, delay: options.delay + n * (options.gap ?? 0) }));
  each('.week i', [{ background: '#fff', color: '#171716', transform: 'rotateX(80deg)' }, { transform: 'none' }], { duration: 220, delay: 180, gap: 110 });
  each('.coin', [{ transform: 'translateY(-190px)', opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'none' }], { duration: 400, delay: 100, gap: 45, easing: 'cubic-bezier(.5, 0, .8, 1.2)' });
  each('.lid', [{ transform: 'translate(46px, -44px) rotate(24deg)' }, { transform: 'none' }], { duration: 220, delay: 1000 });
  each('.stamp', [{ opacity: 0, transform: 'rotate(8deg) scale(2.6)' }, { opacity: 1, transform: 'rotate(-9deg) scale(1)' }], { duration: 220, delay: 480, easing: 'cubic-bezier(.5, 0, .9, .6)' });
  const total = $('[data-count]', panel);
  if (total) countUp(total, Number(total.dataset.count));
}

function countUp(el, to) {
  const from = performance.now();
  let last = el.textContent;
  const frame = (now) => {
    if (el.textContent !== last) return; // a visitor changed the number meanwhile
    const t = Math.min(1, Math.max(0, now - from) / 900);
    last = el.textContent = usd(to * (1 - (1 - t) ** 3));
    if (t < 1 && el.isConnected) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ---------- The limit on a call ----------

const METER_RATE = 100;
let limitSecs = 240;

const MOST_MINUTES = 20;
const spot = (minutes, r) => {
  const a = Math.PI * (1 - minutes / MOST_MINUTES);
  return `${(200 + r * Math.cos(a)).toFixed(1)} ${(200 - r * Math.sin(a)).toFixed(1)}`;
};
const arc = (attrs) => `<path d="M50 200a150 150 0 0 1 300 0" pathLength="${MOST_MINUTES}" fill="none" stroke-width="40" ${attrs}/>`;

const drawLimit = (first, job) => {
  limitSecs = job.maxCallSecs;
  const limit = limitSecs / 60;
  const ticks = Array.from({ length: 21 }, (_, i) => `<path d="M${spot(i, 122)}L${spot(i, i % 5 ? 116 : 108)}"/>`).join('');
  return `<section class="play" aria-labelledby="limit-title">
  <div class="stack"><h2 id="limit-title">What stops an expert dragging it out</h2>
    <p><b>A limit for each kind of problem.</b> Only that much is locked, so the contract can’t pay more.</p>
    <p><b>Chat first.</b> A call starts only after both have written, and only if both agree.</p>
    <p><b>The customer says if it was solved.</b> You see that, and the whole conversation, before you pay.</p></div>
  <div class="paper dial-box"><p><b>Try to overcharge.</b> Keep the call going past its limit.</p>
    <svg class="dial" viewBox="0 0 400 222" role="img" aria-label="A meter that stops paying at ${count(limit, 'minute')}">
      ${arc('stroke="#e4dfd0"')}${arc('id="dial-pay" stroke="#0a58bd" stroke-dasharray="0 40"')}
      <g stroke="#171716" stroke-width="2.5" stroke-linecap="round">${ticks}</g>
      <path d="M${spot(limit, 124)}L${spot(limit, 184)}" stroke="#d5403a" stroke-width="7" stroke-linecap="round"/>
      <g id="needle"><path d="M194.500 200L200 62l5.500 138z" fill="#171716"/></g><circle cx="200" cy="200" r="15" fill="#171716"/><circle cx="200" cy="200" r="5" fill="#fff"/>
    </svg>
    <div class="dial-read"><p class="huge num" id="meter-pay"></p><p id="meter-note"></p></div>
    ${slider('call', `${first} stays on the call`, 0, MOST_MINUTES, 0.5)}
    <p class="small muted">“${job.title}”, limit ${count(limit, 'minute')}, at $${METER_RATE} an hour.</p></div></section>`;
};

const needleAt = (minutes) => `rotate(${-90 + (minutes / MOST_MINUTES) * 180}deg)`;

function showLimit() {
  if (!$('#meter-pay')) return;
  const secs = set.call * 60;
  const over = secs - limitSecs;
  text('#o-call', clock(secs));
  text('#meter-pay', usd(cost(secs, { per: 'second', perHour: METER_RATE, maxUnits: limitSecs })));
  $('#meter-pay').classList.toggle('limit', over > 0);
  $('#dial-pay').setAttribute('stroke-dasharray', `${Math.min(secs, limitSecs) / 60} 40`);
  $('#needle').style.transform = needleAt(set.call);
  text('#meter-note', over > 0 ? `The money stopped at ${clock(limitSecs)}. The last ${clock(over)} earned nothing.`
    : over === 0 ? 'That’s the limit. From here, every extra second earns nothing.' : `${clock(-over)} left before the money stops.`);
}

// ---------- Boxes that arrive as you scroll ----------

// Each part starts when it is seen itself, because a card can be taller than the screen.
const springIn = (sel, from, { duration, delay, gap }) => (box) => $$(sel, box).forEach((el, i) =>
  el.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration, delay: delay + i * gap, easing: SPRING, fill: 'backwards' }));
const recount = (sel) => { const el = $(sel); countUp(el, Number(el.textContent.replace(/[$,]/g, ''))); };
const PARTS = {
  '.days': springIn('button', 'scale(.3)', { duration: 380, delay: 80, gap: 30 }),
  '.steps': springIn('button', 'translateX(-24px)', { duration: 420, delay: 60, gap: 90 }),
  '.why ol': springIn('li', 'translateX(-24px)', { duration: 420, delay: 60, gap: 110 }),
  '.tech ul': springIn('li', 'translateY(18px)', { duration: 420, delay: 80, gap: 90 }),
  '.piles': springIn('.msg', 'translateY(-90px) scale(.8)', { duration: 440, delay: 80, gap: 130 }),
  '.site-art': springIn('.mini span, .mini-row', 'translateY(18px)', { duration: 420, delay: 120, gap: 120 }),
  '.stage-box': () => showStep(step),
  '.bills': (box) => {
    $$('.bar i', box).forEach((el, i) => el.animate([{ transform: 'scaleX(0)' }, { transform: el.style.transform }], { duration: 800, delay: 150 + i * 180, easing: EASE, fill: 'backwards' }));
    recount('#bill-ours');
  },
  '.dial': () => {
    $('#needle').animate([{ transform: needleAt(0) }, { transform: needleAt(set.call) }], { duration: 1200, easing: SPRING });
    recount('#meter-pay');
  },
};
const arrive = (el) => Object.entries(PARTS).forEach(([sel, play]) => { if (el.matches(sel)) play(el); });

// A box is put away only once it is fully off the screen, so it can arrive again each time,
// from below on the way down and from above on the way up.
const arrivals = new IntersectionObserver((all) => all.forEach(({ target, isIntersecting, intersectionRatio, boundingClientRect: at }) => {
  if (!isIntersecting) {
    target.style.setProperty('--from', at.bottom <= 0 ? '-56px' : '56px');
    target.classList.remove('in');
  } else if (intersectionRatio >= 0.15 && !target.classList.contains('in')) {
    target.classList.add('in');
    if (!still()) arrive(target);
  }
}), { threshold: [0, 0.15] });

// ---------- Drawings for the last two cards ----------

// Example messages, piled up by problem. The first in each list sits at the bottom of its pile.
const PILED = [
  ['Transfer on hold', ['My transfer is stuck', 'Why is it still on hold?', 'It’s been two days', 'Where is my money?']],
  ['Wrong person', ['I paid the wrong person', 'Can you get it back?']],
  ['Possible fraud', ['I didn’t make this payment']],
];
export const PILES = `<div class="piles" role="img" aria-label="Example messages in three piles: four about transfers on hold, two about paying the wrong person, one about a payment the customer didn’t make">
  ${PILED.map(([problem, messages]) => `<div class="pile"><p class="pile-name"><b>${problem}</b></p>${messages.map((m) => `<p class="msg">${m}</p>`).join('')}</div>`).join('')}</div>`;

// The founder's home page, small. The figures are examples.
export const HOME = `<div class="site-art" aria-hidden="true"><p><i></i><i></i><i></i><span>Example</span></p>
  <div class="mini"><span>To approve<b>$41.20</b></span><span>This month<b>9 cases</b></span><span>Online<b>2 experts</b></span></div>
  <div class="mini-row"><i class="dot"></i>Bisi is chatting. Transfer on hold.</div>
  <div class="mini-row"><i class="dot"></i>Tunde is on a call. Possible fraud.</div></div>`;

// ---------- What runs on Stellar ----------

const CONTRACT = 'https://stellar.expert/explorer/testnet/contract/CDKFZHUAPWJVNOMAEU3EJLCE4YZKHT5HK73LVNFJTD2D2UO36LZF55UQ';
const PROOF = [
  ['Soroban smart contract', 'Locks the money before an expert starts, and stops at the limits you set.', `<a href="${CONTRACT}" target="_blank" rel="noopener">See the contract</a>`],
  ['x402', 'Lets your AI pay $0.10 to bring an expert in, by itself.', link('page', 'See the AI pay')],
  ['USDC on Stellar', 'A digital dollar. It’s what your experts are paid in.', link('paid', 'See Bisi get paid')],
  ['Soroban authorization', 'Your AI and your expert each sign only for their own part.', link('chat', 'See a chat they both signed')],
];
export const TECH = `<section class="play tech" aria-labelledby="tech-title">
  <div class="stack"><h2 id="tech-title">Four parts of Stellar handle the money</h2>
    <p>Each link opens the real record from our Kola Pay test run, made with test money.</p></div>
  <ul>${PROOF.map(([name, job, proof]) => `<li><b>${name}</b><span>${job}</span>${proof}</li>`).join('')}</ul></section>`;

// ---------- The whole lower page ----------

export const drawPlay = (first, job) => drawMonth() + drawSteps() + drawLimit(first, job);

/** Fill in the live values. Needed after the lower page is drawn. */
export function fillPlay() {
  showMonth();
  showStep(step, false);
  showLimit();
  arrivals.disconnect(); // the old boxes are gone
  $$('#more .play, #more .why').forEach((card) => { card.classList.add('box'); arrivals.observe(card); });
  $$(Object.keys(PARTS).join()).forEach((part) => arrivals.observe(part));
}

/**
 * Starts the loops and listens for taps. Call once.
 * @param tryQuestion sends a question from the phone
 * @param canType whether the phone is waiting for a first message
 */
export function startLanding({ tryQuestion, canType, onLanding }) {
  document.addEventListener('click', (e) => {
    const hit = (name) => e.target.closest(`[data-${name}]`)?.dataset[name];
    const day = hit('day');
    if (day !== undefined) { clearTimeout(playing); month[day] = (month[day] + 1) % (MOST_A_DAY + 1); return showMonth(); }
    const what = hit('month');
    if (what === 'play') return playMonth();
    if (what === 'clear') { clearTimeout(playing); month.fill(0); return showMonth(); }
    const picked = hit('step');
    if (picked !== undefined) return showStep(Number(picked));
    const question = hit('try');
    if (question) return tryQuestion(question);
    const pause = e.target.closest('[data-pause]');
    if (!pause) return;
    paused = !paused;
    document.body.classList.toggle('paused', paused);
    pause.setAttribute('aria-pressed', paused);
    pause.textContent = paused ? 'Play motion' : 'Pause motion';
  });
  document.addEventListener('input', (e) => {
    const { slide } = e.target.dataset;
    if (!slide) return;
    set[slide] = Number(e.target.value);
    if (slide === 'call') showLimit(); else showMonth();
  });

  // Someone moving by keyboard needs the strip to stop and show the question they are on.
  document.addEventListener('focusin', (e) => {
    if (e.target.matches('[data-try]:focus-visible')) requestAnimationFrame(() => e.target.scrollIntoView({ block: 'nearest', inline: 'center' }));
  });

  // Nothing loops while it is off the screen.
  const seen = new Set();
  const watch = new IntersectionObserver((all) => all.forEach((x) => seen[x.isIntersecting ? 'add' : 'delete'](x.target.id)));
  watch.observe($('#spin'));
  watch.observe($('#more'));

  const phrases = $$('#spin span');
  let shown = 0;
  setInterval(() => {
    if (still() || !onLanding() || !seen.has('spin')) return;
    const [old, next] = [phrases[shown], phrases[shown = (shown + 1) % phrases.length]];
    old.classList.remove('on');
    next.classList.add('on');
    old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-70%)' }], { duration: 380, easing: EASE });
    next.animate([{ opacity: 0, transform: 'translateY(70%)' }, { opacity: 1, transform: 'none' }], { duration: 460, easing: EASE });
  }, 2600);

  // The line beside the open step fills up (see "fill" in the styles). When it is full, the next step
  // opens, round and round. The styles also decide when the line waits.
  document.addEventListener('animationend', (e) => {
    if (e.animationName === 'fill') showStep((step + 1) % STEPS.length);
  });

  // The phone's empty message box types out example problems until the visitor writes one.
  const typed = QUESTIONS.filter(([q, who]) => who === 'person' && q.length < 24).map(([q]) => q);
  let q = 0;
  let at = 0;
  setInterval(() => {
    const box = $('#say-customer');
    if (!box || !onLanding()) return;
    if (still() || !canType() || box.value || box === document.activeElement) { box.placeholder = 'Message'; at = 0; return; }
    at += 1;
    if (at > typed[q].length + 26) { at = 0; q = (q + 1) % typed.length; }
    box.placeholder = typed[q].slice(0, at) || 'Message';
  }, 70);
}
