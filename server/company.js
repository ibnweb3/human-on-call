// Turns what a company types on the setup page into the settings the rest of the app uses.
// Those settings have the same shape as company.json, which is only the sample company.
const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
const between = (value, min, max, usual) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.min(max, Math.max(min, Math.round(Number(value)))) : usual);

export const LIMITS = { articles: 25, problems: 12 };
const COMMON = new Set(('a about an and any are at be been but can cannot could did do does for from get got had has have help how i if in is issue it '
  + 'its long me my need no not of on or our please problem question so some something that the their them there they this to too us want was we what '
  + 'when where which who why will with would you your').split(' '));

/** "ing", "ed" and "s" don't change what a word is about, so refund, refunds and refunded all match. */
export const stem = (word) => (word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, '') : word);
export const wordsIn = (value) => String(value).toLowerCase().replaceAll('\u2019', "'").match(/[\p{L}\p{N}]+/gu) ?? [];
const keywords = (value) => [...new Set(wordsIn(value).filter((w) => w.length > 1 && !COMMON.has(w)))];

/** Keep only what the form allows, so nothing unexpected is stored or shown. */
export function cleanSetup(form = {}) {
  const name = text(form.name, 40);
  if (!name) throw new Error('Enter your company name first.');
  return {
    name,
    label: text(form.label, 30) || 'Need help?',
    color: /^#[0-9a-f]{6}$/i.test(form.color) ? form.color : '#171716',
    expert: { name: text(form.expert?.name, 40), role: text(form.expert?.role, 40) },
    articles: list(form.articles, LIMITS.articles).map((a) => ({ q: text(a?.q, 120), a: text(a?.a, 600) })).filter((a) => a.q || a.a),
    problems: list(form.problems, LIMITS.problems).map((p) => ({
      title: text(p?.title, 60), words: text(p?.words, 200), steps: text(p?.steps, 300),
      maxWords: between(p?.maxWords, 10, 300, 100), maxMinutes: between(p?.maxMinutes, 1, 8, 4), expert: /^(?:lead|[0-9a-f]{6})$/.test(p?.expert) ? p.expert : '',
    })).filter((p) => p.title),
  };
}

/** `several` means more than one expert can answer, so the AI promises "an expert" and not a name. */
export function buildCompany(setup, { several = false } = {}) {
  const { name, label, color } = setup;
  const expert = { name: setup.expert.name || 'Support', role: setup.expert.role || 'Support specialist' };
  const first = several ? 'An expert' : expert.name.split(' ')[0];
  const them = several ? 'an expert' : first;
  const usual = ['Ask one clear question first.', 'Answer it, then check they\u2019re happy.'];
  const answered = setup.articles.filter((a) => a.q && a.a);
  return {
    name, label, color, expert, several,
    greeting: `Hi! I'm the ${name} assistant. What can I help with?`,
    suggestions: [...setup.problems.slice(0, 2).map((p) => p.title), ...answered.slice(0, 2).map((a) => a.q)],
    articles: [
      ...answered.map(({ q, a }) => ({ title: q, keywords: keywords(q), answer: a })),
      { title: 'Greeting', keywords: ['hi', 'hello', 'hey', 'morning', 'afternoon', 'evening'], answer: 'Hello! What can I help you with?' },
      { title: 'Thanks', keywords: ['thanks', 'thank', 'great', 'ok', 'okay'], answer: 'You\u2019re welcome. Is there anything else?' },
    ],
    cases: [
      ...setup.problems.map((p, i) => {
        const said = p.words.split(',').map((w) => w.trim().toLowerCase().replaceAll('\u2019', "'")).filter(Boolean);
        return {
          id: `p${i + 1}`, title: p.title,
          keywords: [...new Set([...keywords(p.title), ...said.filter((w) => !w.includes(' '))])],
          phrases: said.filter((w) => w.includes(' ')),
          expert: p.expert, maxWords: p.maxWords, maxCallSecs: p.maxMinutes * 60,
          reply: `${first} can help with that. You can chat now.`,
          steps: p.steps ? p.steps.split(/(?<=[.!?])\s+/) : usual,
        };
      }),
      { id: 'other', title: 'Something else', keywords: [], maxWords: 80, maxCallSecs: 180, steps: usual },
    ],
    handoff: {
      personKeywords: ['human', 'person', 'someone', 'agent', 'specialist', 'expert', 'call'],
      personReply: `Of course. In a few words, what\u2019s the problem? ${first} will read it before answering.`,
      unsure: `I\u2019m not sure about that one, and I don\u2019t want to guess. You can chat with ${them} now.`,
      reply: `I\u2019ve noted what you need and passed it on. You can chat with ${them} now.`,
    },
    sampleTickets: {},
  };
}
