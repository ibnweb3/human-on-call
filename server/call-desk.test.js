import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CallDesk } from './call-desk.js';
import { parseContractError, toUnits } from './stellar.js';

const settled = { elapsed_secs: 90n, payout: 27_000_000n, max_deposit: 90_000_000n };

function makeDesk(overrides = {}) {
  const log = { events: [], rows: [], calls: [] };
  const record = (name, result) => async (...args) => { log.calls.push([name, ...args]); return result; };
  const chain = {
    checkStart: record('checkStart'),
    prepareStart: () => record('startCall', { hash: 'START', result: 7n, closedAt: 1000 }),
    endCall: record('endCall', { hash: 'END', closedAt: 1090 }),
    claimTimeout: record('claimTimeout', { hash: 'LATE', closedAt: 1400 }),
    flagDispute: record('flagDispute', { hash: 'FLAG' }),
    getCall: async () => settled,
    ...overrides,
  };
  let clock = 0;
  const desk = new CallDesk({
    chain, now: () => clock, notify: (e) => log.events.push(e), save: (r) => log.rows.push(r),
  });
  return { desk, log, tick: (secs) => { clock += secs * 1000; } };
}

test('a full call: ring, accept, hang up, receipt from the chain', async () => {
  const { desk, log, tick } = makeDesk();
  await desk.escalate('maya');
  await desk.accept();
  tick(88);
  assert.equal(desk.state().elapsed, 88);
  await desk.end('maya');
  const s = desk.state();
  assert.deepEqual(log.events, ['INCOMING_CALL', 'CALL_CONNECTING', 'CALL_ACCEPTED', 'CALL_SETTLING', 'CALL_SETTLED']);
  // 90 is the contract's figure; the local timer said 88.
  assert.deepEqual(s.receipt, { seconds: 90, paid: 2.7, deposit: 9, refund: 6.3 });
  assert.equal(s.endTx, 'END');
  assert.deepEqual(log.calls.at(-1), ['endCall', 'maya', 7]);
});

test('nothing is billed before David accepts', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('maya');
  desk.cancel('CALL_DECLINED');
  assert.equal(desk.state().phase, 'idle');
  assert.ok(!log.calls.some(([name]) => name === 'startCall'));
});

test('a call over the daily cap never rings David', async () => {
  const { desk, log } = makeDesk({ checkStart: async () => { throw parseContractError('Error(Contract, #7)'); } });
  await assert.rejects(desk.escalate('maya'), /today’s cap/);
  assert.deepEqual(log.events, ['CALL_BLOCKED']);
  assert.equal(desk.state().phase, 'idle');
});

test('two clicks cannot start or settle twice', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('maya');
  await Promise.allSettled([desk.accept(), desk.accept()]);
  await Promise.allSettled([desk.end('maya'), desk.end('david')]);
  assert.equal(log.calls.filter(([n]) => n === 'startCall').length, 1);
  assert.equal(log.calls.filter(([n]) => n === 'endCall').length, 1);
});

test('two requests at once: the second is refused', async () => {
  const { desk } = makeDesk();
  const results = await Promise.allSettled([desk.escalate('maya'), desk.reserve('bot')]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.equal(desk.state().source, 'maya');
});

test('a failed settlement leaves the call open to retry', async () => {
  let fail = true;
  const { desk } = makeDesk({ endCall: async () => { if (fail) throw new Error('Network down.'); return { hash: 'END' }; } });
  await desk.escalate('maya');
  await desk.accept();
  await desk.end('maya');
  assert.equal(desk.state().phase, 'active');
  assert.match(desk.state().error, /Network down/);
  fail = false;
  await desk.end('maya');
  assert.equal(desk.state().phase, 'settled');
});

test('a bot call ends with a written answer, signed by the bot', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('bot');
  await desk.accept();
  await assert.rejects(desk.answerBot('  '), /Write an answer/);
  await desk.answerBot('Add a note, no new ID needed.');
  assert.equal(desk.state().ruling, 'Add a note, no new ID needed.');
  assert.deepEqual(log.calls.at(-1), ['endCall', 'bot', 7]);
});

test('a call can be flagged once', async () => {
  const { desk } = makeDesk();
  await desk.escalate('maya');
  await desk.accept();
  await desk.end('david');
  await desk.dispute();
  assert.equal(desk.state().disputeTx, 'FLAG');
  await assert.rejects(desk.dispute(), /already flagged/);
});

test('money converts without rounding drift', () => {
  assert.equal(toUnits(0.03), 300_000n);
  assert.equal(toUnits(1.5), 15_000_000n);
  assert.equal(toUnits(0.07), 700_000n);
});
