// Creating a company, one step at a time. The last step connects its website.
// The answers live in `form` and are saved as each field is left. The fields themselves are
// only redrawn when one is added or removed, so nothing moves under the person typing.
const BLANK = {
  name: '', label: 'Need help?', color: '#1c5fd4', expert: { name: '', role: '' },
  articles: [{ q: '', a: '' }, { q: '', a: '' }],
  problems: [{ title: '', words: '', steps: '', maxWords: 100, maxMinutes: 4, expert: '' }],
};
const LIMITS = { articles: 25, problems: 12 };
let form = structuredClone(BLANK);
let loadedFor = null;

/** Start from what this company saved before. Called again only when the page moves to another company. */
export function loadSetup(id, saved) {
  if (loadedFor === id) return;
  loadedFor = id;
  form = structuredClone({ ...BLANK, ...saved });
  if (!form.articles.length) form.articles = structuredClone(BLANK.articles);
  if (!form.problems.length) form.problems = structuredClone(BLANK.problems);
}
export const setupForm = () => form;

const at = (path) => {
  const keys = path.split('.');
  const last = keys.pop();
  return [keys.reduce((o, k) => o[k], form), last];
};
export function setField({ dataset: { f }, value }) {
  const [holder, key] = at(f);
  holder[key] = value;
}
export function clampField(el) {
  const f = el.dataset.f;
  if (!f) return;
  const bounds = f.endsWith('.maxWords') ? [10, 300, 100] : f.endsWith('.maxMinutes') ? [1, 8, 4] : null;
  if (!bounds) return;
  const [min, max, usual] = bounds;
  const n = Number(el.value);
  const clean = Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.round(n))) : usual;
  const [holder, key] = at(f);
  holder[key] = clean;
  el.value = String(clean);
}
export function fillFields(root) {
  for (const el of root.querySelectorAll('[data-f]')) {
    const [holder, key] = at(el.dataset.f);
    const val = holder[key] ?? '';
    if (el.value !== String(val)) el.value = val;
  }
}
export function addRow(kind) {
  if (form[kind].length < LIMITS[kind]) form[kind].push(structuredClone(BLANK[kind][0]));
  return `${kind}.${form[kind].length - 1}.${kind === 'articles' ? 'q' : 'title'}`;
}
/** The problems most payment companies meet, as a start. Each can be changed or removed. */
export function usePaymentProblems() {
  form.problems = [
    { title: 'Transfer on hold', words: 'stuck, hold, held, blocked, pending, delayed', steps: 'Check their ID and the amount against your records. Release it in your own system, or say what is missing.', maxWords: 100, maxMinutes: 4, expert: '' },
    { title: 'Paid the wrong person', words: 'wrong, mistake, recall, refund', steps: 'Ask who they paid, how much and when. Send the recall request. Say the other bank decides.', maxWords: 120, maxMinutes: 5, expert: '' },
    { title: 'Payment they didn’t make', words: "fraud, stolen, hacked, scam, didn't make, not me", steps: 'Freeze the account first. Ask which payment they don’t recognise.', maxWords: 120, maxMinutes: 5, expert: '' },
  ];
}
export const removeRow = (kind, i) => form[kind].splice(i, 1);

const field = (f, label, { hint = '', type = 'text', attrs = '', tag = 'input' } = {}) => `<div><label for="${f}">${label}</label>
  ${tag === 'input' ? `<input id="${f}" data-f="${f}" type="${type}" autocomplete="off" ${attrs}>` : `<textarea id="${f}" data-f="${f}" rows="2" ${attrs}></textarea>`}
  ${hint ? `<p class="small muted">${hint}</p>` : ''}</div>`;
const step = (title, line, body = '') => `<section class="step"><h2 tabindex="-1">${title}</h2><p class="muted">${line}</p>${body}</section>`;
const remove = (kind, i, what) => `<button type="button" class="link" data-remove="${kind}.${i}" aria-label="Remove ${what} ${i + 1}">Remove</button>`;

const SAMPLE_QA = [
  ['How long does a transfer take?', 'Most arrive the same day. Bank holidays can add a day.'],
  ['What are your fees?', 'Transfers cost 1% of the amount. You see the fee before you confirm.'],
];

export const STEPS = [
  ['Your company', 'Name and chat button'], ['Your experts', 'Who helps, and their rate'], ['Problems', 'What needs a person'],
  ['AI answers', 'What needs nobody'], ['Your website', 'Go live'],
];

/** For a team: who should get this problem first. */
const firstChoice = (i, experts) => (experts.length < 2 ? '' : `<div><label for="problems.${i}.expert">Goes first to</label>
  <select id="problems.${i}.expert" data-f="problems.${i}.expert"><option value="">Whoever is free</option>${experts.map((m) => `<option value="${m.id}">${m.name.replace(/[&<>"]/g, '')}</option>`).join('')}</select>
  <p class="small muted">If they’re busy, someone else covers.</p></div>`);

const FORMS = [
  () => step('Your company', 'This is what customers see on the chat.', `<div class="fields three">
    ${field('name', 'Company name', { attrs: 'maxlength="40" placeholder="e.g. Kola Pay" required' })}
    ${field('label', 'Button text', { attrs: 'maxlength="30" placeholder="Need help?"' })}
    ${field('color', 'Button color', { type: 'color' })}</div>`),
  () => step('Your experts', 'The people who help when the AI can’t. Start with one. It can be you.', `<div class="fields">
    ${field('expert.name', 'Expert name', { attrs: 'maxlength="40" placeholder="e.g. Bisi Ade"' })}
    ${field('expert.role', 'Job title', { attrs: 'maxlength="40" placeholder="e.g. Compliance specialist"' })}</div>`),
  (experts) => step('Problems that need a person', 'The AI hands these to an expert. Each has a limit, so a case can’t cost more than you allow.', `
    ${form.problems.every((p) => !p.title) ? '<p class="template"><button type="button" class="btn" data-template>Start with common payment problems</button></p>' : ''}
    ${form.problems.map((_, i) => `<div class="item"><div class="fields">
      ${field(`problems.${i}.title`, 'Problem', { attrs: `maxlength="60" ${i ? '' : 'placeholder="Transfer on hold"'}` })}
      ${field(`problems.${i}.words`, 'Words customers use', { attrs: `maxlength="200" ${i ? '' : 'placeholder="stuck, blocked, pending"'}`, hint: 'Separate them with commas.' })}</div>
      <div class="fields">${field(`problems.${i}.maxWords`, 'Longest chat, in words', { type: 'number', attrs: 'min="10" max="300" inputmode="numeric"', hint: '10 to 300 words.' })}
      ${field(`problems.${i}.maxMinutes`, 'Longest call, in minutes', { type: 'number', attrs: 'min="1" max="8" inputmode="numeric"', hint: '1 to 8 minutes.' })}
      ${firstChoice(i, experts)}</div>
      ${field(`problems.${i}.steps`, 'What your expert should do (optional)', { tag: 'textarea', attrs: `maxlength="300"${i ? '' : ' placeholder="Check their ID and the amount, then release it in your own system."'}` })}
      ${remove('problems', i, 'problem')}</div>`).join('')}
    ${form.problems.length < LIMITS.problems ? '<button type="button" class="btn" data-add="problems">Add a problem</button>' : ''}`),
  () => step('Questions the AI can answer', 'It uses only what you write here. Anything else goes to an expert.', `
    ${form.articles.map((_, i) => `<div class="item"><div class="fields">
      ${field(`articles.${i}.q`, 'Question', { attrs: `maxlength="120"${SAMPLE_QA[i] ? ` placeholder="${SAMPLE_QA[i][0]}"` : ''}` })}
      ${field(`articles.${i}.a`, 'Answer', { tag: 'textarea', attrs: `maxlength="600"${SAMPLE_QA[i] ? ` placeholder="${SAMPLE_QA[i][1]}"` : ''}` })}</div>
      ${remove('articles', i, 'question')}</div>`).join('')}
    ${form.articles.length < LIMITS.articles ? '<button type="button" class="btn" data-add="articles">Add a question</button>' : ''}`),
  () => step('Connect your website', 'Paste one line and your customers can chat. Change anything later and your site follows.'),
];
/** @param experts everyone on the team, for choosing who gets which problem */
export const drawForm = (n, experts) => FORMS[n](experts);

export const PLACES = [
  ['Any HTML site', 'Paste it just before <code>&lt;/body&gt;</code> on every page, or in the shared footer file.'],
  ['WordPress', 'Use a header and footer code plugin, such as WPCode, and paste it in the footer box.'],
  ['Shopify', 'Online Store, Themes, Edit code. Open <code>theme.liquid</code> and paste it before <code>&lt;/body&gt;</code>.'],
  ['Wix, Webflow or Squarespace', 'Paste it in the site’s custom code settings, in the footer or end-of-body box. This usually needs a paid plan.'],
  ['React, Next.js and others', 'Put it in the main HTML file or root layout, outside your components.'],
];
