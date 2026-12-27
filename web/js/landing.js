// The landing page's moving and touchable parts: the looping headline, the example questions,
// the month you can fill in, the walk through a real case, and the meter with its limit.
import { cost } from './pay.js';
import { clock, txLink, usd } from './stellar-client.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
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

const drawMonth = () => `<section class="play" aria-labelledby="month-title">
  <div class="stack"><h2 id="month-title">The problem with paying by the month</h2>
    <p>Some questions need an expert: a transfer on hold, a medical bill, a contract. They don’t come all day, but a monthly salary runs all day.</p>
    <p>Tap the days a hard question came in, and compare the two bills. These are example numbers, so put in your own.</p>
    ${slider('salary', 'Expert’s monthly salary', 500, 8000, 100)}
    ${slider('rate', 'Or their hourly rate', 10, 300, 5)}
    ${slider('minutes', 'Time on each case', 1, 15, 1)}</div>
  <div class="panel">
    <div class="days">${DAYS.map((d) => `<span aria-hidden="true">${d}</span>`).join('')}
      ${month.map((_, i) => `<button type="button" data-day="${i}"></button>`).join('')}</div>
    <div class="panel-row"><p class="small muted">Tap a day to add a case, up to ${MOST_A_DAY}.</p>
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
    el.dataset.n = month[i];
    el.innerHTML = '<i></i>'.repeat(month[i]);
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
  rate: 'd616313847d5c5259537e0283dde6c57099920541b7329b9414038475a5216ff',
  chat: '6e988aeef526133ca0c806fc64424761fc6cd938966351acc534ec9e65c89ae2',
  call: 'b750dcd1348c0a6b1242deffff565c1485d6d6c8367b221da04980b2ac8864d6',
  paid: '5680fd13776b3509e3e2fc80c6a73363709a73735956937d02a526d38a27e9c9',
};
const link = (id, label) => `<a href="${txLink(TX[id])}" target="_blank" rel="noopener">${label}</a>`;
const RUN = { per: 'word', perHour: 60, maxUnits: 100 };
const chatPay = cost(28, RUN);
const callPay = cost(30, { ...RUN, per: 'second', maxUnits: 240 });
const line = (what, how, amount) => `<div class="entry"><p><b>${what}</b><span class="small muted">${how}</span></p><b class="num">${amount}</b></div>`;

const STEPS = [
  ['You set the rate.', '$50 an hour or $1,000, it’s your deal. It starts when your expert accepts it.', () => `
    <p class="muted">Kola Shoes offered Bisi</p><p class="huge num">$60 <span>an hour</span></p>
    <p class="good">Bisi accepted</p><p class="small">${link('rate', 'See it on Stellar')}</p>`],
  ['Earnings add up.', 'Each case goes on your expert’s balance, locked on Stellar so they know it’s there.', () => `
    <p class="muted">Bisi’s balance</p><p class="huge num" data-count="${chatPay + callPay}">${usd(chatPay + callPay)}</p>
    ${line('Chat', `28 words. ${link('chat', 'See it on Stellar')}`, usd(chatPay))}${line('Call', `30 seconds. ${link('call', 'See it on Stellar')}`, usd(callPay))}`],
  ['You review and approve.', 'Read what they did, hold anything that looks wrong, and pay the rest in one click.', () => `
    <p class="muted">Paid to Bisi in one transfer</p><p class="huge num good">${usd(chatPay + callPay)}</p>
    ${line('Order never arrived', 'Chat and call, approved by the founder', usd(chatPay + callPay))}<p class="small">${link('paid', 'See the payment on Stellar')}</p>`],
  ['Nobody gets stuck.', 'If you haven’t reviewed a month seven days after it ends, your expert can collect it.', () => `
    <p class="muted">If the founder never looks</p><p class="huge num">7 <span>days</span></p>
    <div class="week" aria-hidden="true">${'<i></i>'.repeat(7)}</div><p>After that, Bisi collects the money without asking anyone.</p>`],
];
const STEP_MS = 6000;
let step = 0;
let stepsOnTheirOwn = true; // until someone picks a step

const drawSteps = () => `<section class="play" aria-labelledby="steps-title">
  <div><h2 id="steps-title">How the month works</h2>
    <div class="steps" role="tablist" aria-label="How the month works" aria-orientation="vertical">${STEPS.map(([title, body], i) => `
      <button type="button" role="tab" id="step-${i}" data-step="${i}" aria-controls="step-panel"><b>${title}</b><span>${body}</span></button>`).join('')}</div></div>
  <div class="panel step-panel"><div id="step-panel" role="tabpanel"></div>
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
  [...panel.children].forEach((el, n) => el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: n * 60, easing: EASE, fill: 'backwards' }));
  $$('.week i', panel).forEach((el, n) => el.animate([{ background: '#eceae5' }, { background: '#171716' }], { duration: 200, delay: 300 + n * 180, fill: 'backwards' }));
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

const drawLimit = (first, job) => {
  limitSecs = job.maxCallSecs;
  return `<section class="play" aria-labelledby="limit-title">
  <div class="stack"><h2 id="limit-title">What stops an expert dragging it out</h2>
    <p><b>A limit for each kind of problem.</b> Only that much is locked, so the contract can’t pay more.</p>
    <p><b>Chat first.</b> A call starts only after both have written, and only if both agree.</p>
    <p><b>The customer says if it was solved.</b> You see that, and the whole conversation, before you pay.</p></div>
  <div class="panel stack"><p>Try to overcharge. Keep the call going past its limit.</p>
    <p class="huge num" id="meter-pay"></p>
    ${slider('call', `${first} stays on the call`, 0, 20, 0.5)}
    <p id="meter-note"></p>
    <p class="small muted">“${job.title}”, limit ${count(limitSecs / 60, 'minute')}, at $${METER_RATE} an hour.</p></div></section>`;
};

function showLimit() {
  if (!$('#meter-pay')) return;
  const secs = set.call * 60;
  const over = secs - limitSecs;
  text('#o-call', clock(secs));
  text('#meter-pay', usd(cost(secs, { per: 'second', perHour: METER_RATE, maxUnits: limitSecs })));
  $('#meter-pay').classList.toggle('limit', over > 0);
  text('#meter-note', over > 0 ? `The money stopped at ${clock(limitSecs)}. The last ${clock(over)} earned nothing.`
    : over === 0 ? 'That’s the limit. From here, every extra second earns nothing.' : `${clock(-over)} left before the money stops.`);
}

// ---------- Boxes that arrive as you scroll ----------

const BOXES = '#more .play > *, #more .why';

/** What moves inside a box once it arrives. */
function arrive(box) {
  if (box.matches('.bills')) {
    $$('.bar i', box).forEach((el, i) => el.animate([{ transform: 'scaleX(0)' }, { transform: el.style.transform }], { duration: 800, delay: 150 + i * 180, easing: EASE, fill: 'backwards' }));
    const bill = $('#bill-ours');
    return countUp(bill, Number(bill.textContent.replace(/[$,]/g, '')));
  }
  $$('[data-day]', box).forEach((el, i) => el.animate([{ opacity: 0, transform: 'scale(.5)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 140 + i * 28, easing: EASE, fill: 'backwards' }));
  $$('.steps button, .why li', box).forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateX(-18px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 120 + i * 90, easing: EASE, fill: 'backwards' }));
  if ($('#step-panel', box)) showStep(step);
  for (const el of $$('#meter-pay', box)) countUp(el, Number(el.textContent.replace('$', '')));
}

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

// ---------- The whole lower page ----------

export const drawPlay = (first, job) => drawMonth() + drawSteps() + drawLimit(first, job);

/** Fill in the live values. Needed after the lower page is drawn. */
export function fillPlay() {
  showMonth();
  showStep(step, false);
  showLimit();
  arrivals.disconnect(); // the old boxes are gone
  $$(BOXES).forEach((box) => { box.classList.add('box'); arrivals.observe(box); });
  arrivals.observe($('.bills')); // low in its box, so it waits until it is seen itself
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
    if (picked !== undefined) { stepsOnTheirOwn = false; return showStep(Number(picked)); }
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

  setInterval(() => {
    const list = $('.steps');
    if (!stepsOnTheirOwn || still() || !onLanding() || !seen.has('more') || !list || list.closest('.play').matches(':hover, :focus-within')) return;
    const box = list.getBoundingClientRect();
    if (box.bottom > 0 && box.top < innerHeight) showStep((step + 1) % STEPS.length);
  }, STEP_MS);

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
