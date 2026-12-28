import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAssistant } from './assistant.js';
import { buildCompany, cleanSetup } from './company.js';
import { pickSeat } from './seat.js';

const [bisi, kola, ada] = [{ id: 'lead', usedAt: 30 }, { id: 'aaaaaa', usedAt: 10 }, { id: 'bbbbbb', usedAt: 20 }];
const pick = (seats, why) => pickSeat(seats, why)?.id;

test('a case goes to the free expert who has waited longest', () => {
  assert.equal(pick([bisi, kola, ada]), 'aaaaaa');
  assert.equal(pick([]), undefined);
});

test('the expert named for a problem goes first, and anyone free covers for them', () => {
  assert.equal(pick([bisi, kola, ada], { named: 'lead' }), 'lead');
  assert.equal(pick([kola, ada], { named: 'lead' }), 'aaaaaa');
});

test('an expert who just turned the customer down is asked again only if nobody else is free', () => {
  assert.equal(pick([bisi, kola], { named: 'aaaaaa', declined: 'aaaaaa' }), 'lead');
  assert.equal(pick([kola], { declined: 'aaaaaa' }), 'aaaaaa');
});

test('with several experts the assistant does not promise a name', async () => {
  const setup = cleanSetup({
    name: 'Kola Pay', expert: { name: 'Bisi Ade' },
    problems: [{ title: 'Transfer on hold', words: 'stuck', expert: 'aaaaaa' }, { title: 'Other', expert: '<b>' }],
  });
  assert.deepEqual(setup.problems.map((p) => p.expert), ['aaaaaa', '']);
  const reply = async (several) => (await makeAssistant({ company: buildCompany(setup, { several }), env: {} })({
    messages: [{ from: 'customer', text: 'my transfer is stuck' }], customer: { name: 'Guest' },
  })).reply;
  assert.match(await reply(false), /^Bisi can help/);
  assert.match(await reply(true), /^An expert can help/);
});
