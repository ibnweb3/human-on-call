import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeAssistant } from './assistant.js';
import { Chats } from './chats.js';

const company = JSON.parse(readFileSync(new URL('../company.json', import.meta.url), 'utf8'));
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const make = (assistant = makeAssistant({ company })) => new Chats({ company, assistant, notify: () => {} });
const answers = (body) => async (url, init) => { answers.last = { url, init }; return Response.json(body); };

test('easy questions stay with the assistant, hard ones offer a person', async () => {
  const chats = make();
  chats.join(A, { reference: 'TX-8841' });
  await chats.ask(A, 'What are your fees?');
  assert.throws(() => chats.ticket(A), /Tell the assistant/);
  await chats.ask(A, 'My $5,000 transfer is stuck.');
  const ticket = chats.ticket(A);
  assert.equal(ticket.customer, 'Amara Okafor');
  assert.equal(ticket.facts.length, 2);
  assert.deepEqual([ticket.mode, ticket.case.id, ticket.case.maxWords], ['chat', 'hold', 100]);
  assert.equal(ticket.messages.length, 5);
  chats.join(B);
  await chats.ask(B, 'Can I talk to a person?');
  assert.throws(() => chats.ticket(B), /Tell the assistant/); // it asks what the problem is first
  await chats.ask(B, 'My statement has two pages missing');
  assert.deepEqual([chats.ticket(B).case.id, chats.ticket(B).reason], ['other', 'My statement has two pages missing']);
});

test('visitors get separate chats, and bad ids are refused', async () => {
  const chats = make();
  chats.join(A);
  await chats.ask(A, 'My card number is private');
  assert.equal(chats.join(B).messages.length, 1);
  assert.throws(() => chats.join('__proto__'), /Unknown visitor/);
  assert.equal(chats.join(B, { reference: 'constructor' }).customer.name, 'Guest');
});

test('internal facts are not part of what the visitor is shown', () => {
  const chat = make().join(A, { reference: 'TX-8841' });
  assert.ok(!JSON.stringify(chat).includes('watch list'));
});

test('a website can hand over its own AI chat', () => {
  const chats = make();
  chats.join(A, { name: 'Sam' });
  chats.handOver(A, { reason: 'Refund over the limit', messages: [{ from: 'customer', text: 'Refund me' }, { from: 'staff', text: 'I cannot' }] });
  const ticket = chats.ticket(A);
  assert.deepEqual([ticket.mode, ticket.reason, ticket.customer], ['chat', 'Refund over the limit', 'Sam']);
  assert.deepEqual(ticket.messages.map((m) => m.from), ['customer', 'assistant']);
});

test('your own bot can answer and hand over', async () => {
  const ask = makeAssistant({ company, env: { BOT_URL: 'https://bot.example' }, fetch: answers({ reply: 'Passing you on', handoff: true, reason: 'VIP' }) });
  assert.deepEqual(await ask({ messages: [{ from: 'customer', text: 'Hi' }], customer: {} }), { reply: 'Passing you on', handoff: true, reason: 'VIP', case: 'other' });
  assert.deepEqual(JSON.parse(answers.last.init.body).messages, [{ role: 'user', content: 'Hi' }]);
});

test('a model can answer; a broken one offers a person instead', async () => {
  const env = { AI_API_KEY: 'k', AI_BASE_URL: 'https://ai.example/v1/', AI_MODEL: 'm' };
  const chat = { messages: [{ from: 'customer', text: 'Hi' }], customer: {} };
  const reply = { choices: [{ message: { content: '{"reply":"Hello","handoff":false}' } }] };
  assert.equal((await makeAssistant({ company, env, fetch: answers(reply) })(chat)).reply, 'Hello');
  assert.equal(answers.last.url, 'https://ai.example/v1/chat/completions');
  const broken = await makeAssistant({ company, env, fetch: async () => new Response('', { status: 500 }) })(chat);
  assert.equal(broken.handoff, true);
});

test('on Cloudflare its own model answers, and keywords take over when it cannot', async () => {
  const chat = { messages: [{ from: 'customer', text: 'My transfer is stuck' }], customer: {} };
  const asked = [];
  const ask = (content) => makeAssistant({ company, env: { AI: { run: async (...args) => { asked.push(args); return { choices: [{ message: { content } }] }; } } } })(chat);
  assert.deepEqual(await ask('{"reply":"David can help","handoff":true,"reason":"Stuck","case":"hold"}'), { reply: 'David can help', handoff: true, reason: 'Stuck', case: 'hold' });
  assert.deepEqual(asked[0][1].response_format.json_schema.schema.properties.case.enum, company.cases.map((c) => c.id));
  const byKeywords = await makeAssistant({ company })(chat);
  for (const bad of ['', 'not json', '{"reply":" "}']) assert.deepEqual(await ask(bad), byKeywords);
  const used = makeAssistant({ company, env: { AI: { run: async () => { throw new Error('daily limit reached'); } } } });
  assert.deepEqual(await used(chat), byKeywords);
});

test('the assistant sorts problems into the company\u2019s cases', async () => {
  const ask = makeAssistant({ company });
  const sort = async (text) => (await ask({ messages: [{ from: 'customer', text }] })).case;
  assert.equal(await sort('I paid the wrong person'), 'wrong-person');
  assert.equal(await sort('I see a payment I didn\u2019t make'), 'not-me');
  const made = makeAssistant({ company, env: { BOT_URL: 'https://bot.example' }, fetch: answers({ reply: 'Ok', handoff: true, case: 'made-up' }) });
  assert.equal((await made({ messages: [{ from: 'customer', text: 'Hi' }], customer: {} })).case, 'other');
});
