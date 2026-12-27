// "Add it to your site": a company fills this in once and gets one line to paste.
// The answers live in `form` and are saved as each field is left. The fields themselves are
// only redrawn when one is added or removed, so nothing moves under the person typing.
const BLANK = {
  name: '', label: 'Need help?', color: '#1c5fd4', expert: { name: '', role: '' },
  articles: [{ q: '', a: '' }, { q: '', a: '' }],
  problems: [{ title: '', words: '', steps: '', maxWords: 100, maxMinutes: 4 }],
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
export const removeRow = (kind, i) => form[kind].splice(i, 1);

const field = (f, label, { hint = '', type = 'text', attrs = '', tag = 'input' } = {}) => `<div><label for="${f}">${label}</label>
  ${tag === 'input' ? `<input id="${f}" data-f="${f}" type="${type}" autocomplete="off" ${attrs}>` : `<textarea id="${f}" data-f="${f}" rows="2" ${attrs}></textarea>`}
  ${hint ? `<p class="small muted">${hint}</p>` : ''}</div>`;
const step = (n, title, line, body) => `<section class="step"><h2><span>${n}</span>${title}</h2><p class="muted">${line}</p>${body}</section>`;
const remove = (kind, i, what) => `<button type="button" class="link" data-remove="${kind}.${i}" aria-label="Remove ${what} ${i + 1}">Remove</button>`;

const SAMPLE_QA = [
  ['How long does delivery take?', 'Two to four days in Lagos, and up to a week elsewhere.'],
  ['What is your return policy?', 'Unused items can be returned within 14 days with your order number.'],
];

export const drawForm = () => `
  ${step(1, 'Your company', 'What customers see on the chat.', `<div class="fields three">
    ${field('name', 'Company name', { attrs: 'maxlength="40" placeholder="e.g. Kola Shoes" required' })}
    ${field('label', 'Button text', { attrs: 'maxlength="30" placeholder="Need help?"' })}
    ${field('color', 'Button color', { type: 'color' })}</div>`)}
  ${step(2, 'Questions the AI can answer', 'It uses only what you write here. Anything else goes to your expert.', `
    ${form.articles.map((_, i) => `<div class="item"><div class="fields">
      ${field(`articles.${i}.q`, 'Question', { attrs: `maxlength="120"${SAMPLE_QA[i] ? ` placeholder="${SAMPLE_QA[i][0]}"` : ''}` })}
      ${field(`articles.${i}.a`, 'Answer', { tag: 'textarea', attrs: `maxlength="600"${SAMPLE_QA[i] ? ` placeholder="${SAMPLE_QA[i][1]}"` : ''}` })}</div>
      ${remove('articles', i, 'question')}</div>`).join('')}
    ${form.articles.length < LIMITS.articles ? '<button type="button" class="btn" data-add="articles">Add a question</button>' : ''}`)}
  ${step(3, 'Problems that need a person', 'The AI hands these over. Each has a limit, so a case can’t cost more than you allow.', `
    ${form.problems.map((_, i) => `<div class="item"><div class="fields">
      ${field(`problems.${i}.title`, 'Problem', { attrs: `maxlength="60" ${i ? '' : 'placeholder="Order never arrived"'}` })}
      ${field(`problems.${i}.words`, 'Words customers use', { attrs: `maxlength="200" ${i ? '' : 'placeholder="missing, lost, never came"'}`, hint: 'Separate them with commas.' })}</div>
      <div class="fields">${field(`problems.${i}.maxWords`, 'Longest chat, in words', { type: 'number', attrs: 'min="10" max="300" inputmode="numeric"', hint: '10 to 300 words.' })}
      ${field(`problems.${i}.maxMinutes`, 'Longest call, in minutes', { type: 'number', attrs: 'min="1" max="8" inputmode="numeric"', hint: '1 to 8 minutes.' })}</div>
      ${field(`problems.${i}.steps`, 'What your expert should do (optional)', { tag: 'textarea', attrs: `maxlength="300"${i ? '' : ' placeholder="Ask for the order number, check delivery status, then refund or resend."'}` })}
      ${remove('problems', i, 'problem')}</div>`).join('')}
    ${form.problems.length < LIMITS.problems ? '<button type="button" class="btn" data-add="problems">Add a problem</button>' : ''}`)}
  ${step(4, 'Your expert', 'The person who helps when the AI can’t. It can be you.', `<div class="fields">
    ${field('expert.name', 'Expert name', { attrs: 'maxlength="40" placeholder="e.g. Bisi Ade"' })}
    ${field('expert.role', 'Job title', { attrs: 'maxlength="40" placeholder="Support specialist"' })}</div>`)}`;

export const PLACES = [
  ['Any HTML site', 'Paste it just before <code>&lt;/body&gt;</code> on every page, or in the shared footer file.'],
  ['WordPress', 'Use a header and footer code plugin, such as WPCode, and paste it in the footer box.'],
  ['Shopify', 'Online Store, Themes, Edit code. Open <code>theme.liquid</code> and paste it before <code>&lt;/body&gt;</code>.'],
  ['Wix, Webflow or Squarespace', 'Paste it in the site’s custom code settings, in the footer or end-of-body box. This usually needs a paid plan.'],
  ['React, Next.js and others', 'Put it in the main HTML file or root layout, outside your components.'],
];
