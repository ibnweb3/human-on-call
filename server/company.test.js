import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAssistant } from './assistant.js';
import { Chats } from './chats.js';
import { buildCompany, cleanSetup } from './company.js';

const form = {
  name: ' Kola  Shoes ', color: '#8a3b12', expert: { name: 'Bisi Ade' },
  articles: [{ q: 'How long does delivery take?', a: 'Two to four days.' }, { q: 'Unfinished' }],
  problems: [{ title: 'Order never arrived', words: 'missing, never came', steps: 'Ask for the number. Check it.', maxWords: 99999, maxMinutes: 'x' }, {}],
};

test('the setup form keeps only what it allows', () => {
  const setup = cleanSetup({ ...form, color: 'red;}', extra: 'no' });
  assert.equal(setup.name, 'Kola Shoes');
  assert.equal(setup.color, '#171716');
  assert.equal(setup.extra, undefined);
  assert.equal(setup.problems.length, 1);
  assert.deepEqual([setup.problems[0].maxWords, setup.problems[0].maxMinutes], [300, 4]);
  assert.throws(() => cleanSetup({ name: '  ' }), /company name/);
});

test('every company keeps a low limit for problems it did not list', () => {
  const { cases, articles } = buildCompany(cleanSetup(form));
  assert.equal(cases.at(-1).id, 'other');
  assert.deepEqual(cases[0].steps, ['Ask for the number.', 'Check it.']);
  assert.ok(!articles.some((a) => a.title === 'Unfinished'));
});

test('the built-in helper answers what the company wrote and hands over the rest', async () => {
  const ask = async (text) => makeAssistant({ company: buildCompany(cleanSetup(form)), env: {} })({ messages: [{ from: 'customer', text }], customer: { name: 'Guest' } });
  assert.equal((await ask('how long do deliveries take')).reply, 'Two to four days.');
  const lost = await ask('My order never came');
  assert.deepEqual([lost.handoff, lost.case], [true, 'p1']);
  assert.equal((await ask('do you sell socks')).handoff, true);
});

test('changing the setup never wipes a customer\'s chat', () => {
  const [first, second] = ['Kola Shoes', 'Kola Shoes Ltd'].map((name) => buildCompany(cleanSetup({ ...form, name })));
  const chats = new Chats({ company: first, assistant: null, notify: () => {} });
  const [busy, quiet] = [1, 2].map((n) => chats.join(`00000000-0000-4000-8000-00000000000${n}`));
  busy.messages.push({ from: 'customer', text: 'Hello', at: 0 });
  chats.use(second);
  assert.equal(busy.messages.length, 2);
  assert.match(quiet.messages[0].text, /Kola Shoes Ltd/);
  chats.use(second, { restart: true });
  assert.equal(busy.messages.length, 1);
});
