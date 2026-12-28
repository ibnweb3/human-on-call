import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CallDesk, TERMS } from './call-desk.js';
import { countWords } from '../web/js/words.js';
import { parseContractError, toUnits } from './stellar.js';

const settled = { units: 90n, elapsed_secs: 90n, payout: 27_000_000n, max_deposit: 150_000_000n, status: ['Pending'], review_by: 2000n };
const HOURLY = 108; // $0.03 a second, $0.045 a word

function makeDesk(overrides = {}) {
  const log = { events: [], rows: [], calls: [] };
  const record = (name, result) => async (...args) => { log.calls.push([name, ...args]); return result; };
  const chain = {
    checkStart: record('checkStart'),
    prepareStart: () => record('startCall', { hash: 'START', result: 7n, closedAt: 1000 }),
    endCall: record('endCall', { hash: 'END', closedAt: 1090 }),
    endChat: record('endChat', { hash: 'END', closedAt: 1090 }),
    claimTimeout: record('claimTimeout', { hash: 'LATE', closedAt: 1400 }),
    flagDispute: record('flagDispute', { hash: 'FLAG' }),
    getCall: async () => settled,
    ...overrides,
  };
  let clock = 0;
  const desk = new CallDesk({
    chain, rate: () => HOURLY, now: () => clock, notify: (e) => log.events.push(e), save: (r) => log.rows.push(r),
  });
  return { desk, log, tick: (secs) => { clock += secs * 1000; } };
}

test('a full call: ring, accept, hang up, receipt from the chain', async () => {
  const { desk, log, tick } = makeDesk();
  await desk.escalate('support');
  await desk.accept();
  tick(88);
  assert.equal(desk.state().elapsed, 88);
  await desk.end('customer');
  const s = desk.state();
  assert.deepEqual(log.events, ['PAGING', 'INCOMING_CALL', 'CALL_CONNECTING', 'CALL_ACCEPTED', 'CALL_SETTLING', 'CALL_SETTLED']);
  // 90 is the contract's figure; the local timer said 88.
  assert.deepEqual(s.receipt, { units: 90, seconds: 90, earned: 2.7, pay: 'pending', reviewBy: 2000, deposit: 15, refund: 12.3, endTx: 'END', callId: 7 });
  assert.equal(s.endTx, 'END');
  assert.deepEqual(log.calls.at(-1), ['endCall', 'support', 7]);
});

test('nothing is billed before David accepts', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('support');
  desk.cancel('CALL_DECLINED');
  assert.equal(desk.state().phase, 'idle');
  assert.ok(!log.calls.some(([name]) => name === 'startCall'));
});

test('a call over the daily cap never rings David', async () => {
  const { desk, log } = makeDesk({ checkStart: async () => { throw parseContractError('Error(Contract, #7)'); } });
  await assert.rejects(desk.escalate('support'), /today’s cap/);
  assert.deepEqual(log.events, ['PAGING', 'CALL_BLOCKED']);
  assert.equal(desk.state().phase, 'idle');
});

test('two clicks cannot start or settle twice', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('support');
  await Promise.allSettled([desk.accept(), desk.accept()]);
  await Promise.allSettled([desk.end('customer'), desk.end('expert')]);
  assert.equal(log.calls.filter(([n]) => n === 'startCall').length, 1);
  assert.equal(log.calls.filter(([n]) => n === 'endCall').length, 1);
});

test('two requests at once: the second is refused', async () => {
  const { desk } = makeDesk();
  const results = await Promise.allSettled([desk.escalate('support'), desk.reserve('bot')]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.equal(desk.state().source, 'support');
});

test('a failed settlement leaves the call open to retry', async () => {
  let fail = true;
  const { desk } = makeDesk({ endCall: async () => { if (fail) throw new Error('Network down.'); return { hash: 'END' }; } });
  await desk.escalate('support');
  await desk.accept();
  await desk.end('customer');
  assert.equal(desk.state().phase, 'active');
  assert.match(desk.state().error, /did not go through/);
  fail = false;
  await desk.end('customer');
  assert.equal(desk.state().phase, 'settled');
});

test('hanging up is signed by whoever clicked, or by whoever pays for the customer', async () => {
  for (const [source, role, signer] of [['bot', 'customer', 'bot'], ['support', 'expert', 'david']]) {
    const { desk, log } = makeDesk();
    await desk.escalate(source);
    await desk.accept();
    await desk.end(role);
    assert.deepEqual(log.calls.at(-1), ['endCall', signer, 7]);
  }
});

test('chat and photos work only during a call, and bad input is refused', async () => {
  const { desk } = makeDesk();
  await desk.escalate('support');
  assert.throws(() => desk.say('expert', { text: 'Hi' }), /not possible/);
  await desk.accept();
  desk.say('expert', { text: '  Do you have a second ID?  ' });
  desk.say('customer', { photo: 'data:image/jpeg;base64,AAAA' });
  assert.throws(() => desk.say('customer', { text: '   ' }), /Write a message/);
  assert.throws(() => desk.say('stranger', { text: 'Hi' }), /Unknown sender/);
  assert.throws(() => desk.say('customer', { photo: 'data:text/html;base64,AAAA' }), /could not be sent/);
  assert.throws(() => desk.say('customer', { photo: 'data:image/jpeg;base64,AA"onerror=' }), /could not be sent/);
  assert.throws(() => desk.say('customer', { photo: `data:image/jpeg;base64,${'A'.repeat(500_000)}` }), /could not be sent/);
  const { messages } = desk.state();
  assert.deepEqual(messages.map((m) => m.from), ['expert', 'customer']);
  assert.equal(messages[0].text, 'Do you have a second ID?');
});

test('the hold can be cleared once, and a new call starts clean', async () => {
  const { desk } = makeDesk();
  await desk.escalate('support', { case: { action: {} } });
  assert.throws(() => desk.approve(), /not possible/);
  await desk.accept();
  const before = Date.now();
  desk.approve();
  assert.equal(desk.state().cleared, true);
  assert.ok(desk.state().clearedAt >= before); // the chat shows it between what was said before and after
  assert.throws(() => desk.approve(), /already done/);
  await desk.end('expert');
  desk.reset();
  assert.deepEqual([desk.state().cleared, desk.state().clearedAt], [false, 0]);
  assert.equal(desk.state().messages.length, 0);
});

test('a call can be flagged once', async () => {
  const { desk } = makeDesk();
  await desk.escalate('support');
  await desk.accept();
  await desk.end('expert');
  await desk.dispute();
  assert.equal(desk.state().disputeTx, 'FLAG');
  await assert.rejects(desk.dispute(), /already flagged/);
});

test('money converts without rounding drift', () => {
  assert.equal(toUnits(0.03), 300_000n);
  assert.equal(toUnits(1.5), 15_000_000n);
  assert.equal(toUnits(0.07), 700_000n);
});

test('a report is kept even if the customer closes the call before it lands', async () => {
  let land;
  const { desk, log } = makeDesk({ flagDispute: () => new Promise((resolve) => { land = resolve; }) });
  await desk.escalate('support');
  await desk.accept();
  await desk.end('customer');
  const report = desk.dispute();
  desk.reset();
  land({ hash: 'FLAG' });
  await report;
  assert.deepEqual(log.rows.at(-1), { callId: 7, disputed: true, disputeTx: 'FLAG' });
  assert.equal(desk.state().phase, 'idle');
});

test('if the x402 payment fails, the support desk pays and the specialist still rings', async () => {
  const { desk, log } = makeDesk();
  await desk.reserve('bot', { session: 'a', mode: 'chat', messages: [{ from: 'customer', text: 'Help' }] });
  await desk.payFrom('support');
  assert.equal(desk.state().phase, 'ringing');
  await desk.accept();
  await desk.end('customer');
  assert.deepEqual(log.calls.at(-1), ['endChat', 'support', 7, 0]);
  assert.equal(log.rows[0].mode, 'chat');
});

test('a second customer cannot take over a live call', async () => {
  const { desk } = makeDesk();
  await desk.escalate('bot', { session: 'a' });
  await assert.rejects(desk.reserve('bot', { session: 'b' }), /with another customer/);
  assert.equal(desk.state().ticket.session, 'a');
});

test('a chat bills only the words the specialist writes', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('bot', { mode: 'chat' });
  assert.deepEqual(log.calls[0], ['checkStart', 'bot', { ...TERMS.chat, perHour: HOURLY }]);
  await desk.accept();
  desk.say('customer', { text: 'My transfer has been stuck since yesterday' });
  desk.say('expert', { text: 'Hi, I can see TX-8841.' });
  desk.say('expert', { text: 'It is cleared 👍' });
  assert.equal(desk.state().words, 8);
  assert.deepEqual(log.rows.at(-1), { callId: 7, words: 8 });
  await desk.end('customer');
  assert.deepEqual(log.calls.at(-1), ['endChat', 'bot', 7, 8]);
});

test('words typed during a call are not billed as words', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('bot', { mode: 'call' });
  await desk.accept();
  desk.say('expert', { text: 'I will read it out' });
  await desk.end('expert');
  assert.deepEqual(log.calls.at(-1), ['endCall', 'david', 7]);
});

test('what counts as a word', () => {
  assert.equal(countWords("  Don't send $5,000   yet... "), 4);
  assert.equal(countWords('Ẹ káàárọ̀, ẹ ṣé'), 4);
  assert.equal(countWords('👍 - ... !'), 0);
  assert.equal(countWords(undefined), 0);
});

const CASE = { title: 'Transfer on hold', maxWords: 100, maxCallSecs: 240 };

test('each kind of case locks only its own limit', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('bot', { mode: 'chat', case: CASE });
  await desk.accept();
  assert.equal(log.calls[0][2].maxUnits, 100);
  assert.equal(desk.state().deposit, 4.5);
});

test('a chat becomes a call only after both wrote and the other side agrees', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('bot', { mode: 'chat', case: CASE, messages: [{ from: 'customer', text: 'Written to the AI' }] });
  await desk.accept();
  desk.say('expert', { text: 'Hi there' });
  assert.throws(() => desk.offerCall('expert'), /Try by chat first/);
  desk.say('customer', { text: 'I am lost' });
  desk.offerCall('expert');
  await assert.rejects(desk.answerCall('expert', true), /no call to answer/);
  await desk.answerCall('customer', false);
  assert.equal(desk.state().ticket.mode, 'chat');
  desk.offerCall('customer');
  await desk.answerCall('expert', true);
  const s = desk.state();
  assert.deepEqual([s.phase, s.ticket.mode, s.chatPart.endTx], ['active', 'call', 'END']);
  assert.ok(log.calls.some((c) => c[0] === 'endChat' && c[3] === 2));
  assert.deepEqual([s.terms.maxUnits, s.messages.length], [240, 3]);
  assert.throws(() => desk.offerCall('expert'), /already on a call/);
  await desk.end('customer');
  await desk.verdict(true);
  assert.equal(log.rows.find((r) => r.said).said, 'Written to the AI'); // the problem, not a later answer
  assert.equal(log.rows.filter((r) => r.solved).length, 2); // the verdict covers the chat and the call
  assert.deepEqual(log.rows.filter((r) => r.status === 'active').map((r) => r.mode), ['chat', 'call']);
});

test('if the call cannot start, the chat still counts and the case ends there', async () => {
  let starts = 0;
  const { desk } = makeDesk({ prepareStart: () => async () => {
    starts += 1;
    if (starts > 1) throw new Error('Cap reached.');
    return { hash: 'START', result: 7n, closedAt: 1000 };
  } });
  await desk.escalate('bot', { mode: 'chat', case: CASE });
  await desk.accept();
  desk.say('expert', { text: 'Hi' });
  desk.say('customer', { text: 'Hi' });
  desk.offerCall('expert');
  await desk.answerCall('customer', true);
  assert.equal(desk.state().phase, 'settled');
  assert.match(desk.state().error, /Cap reached/);
  assert.equal(desk.state().receipt.earned, 2.7);
});

test('the customer says if it was solved, and "no" is flagged on chain', async () => {
  for (const [solved, flags] of [[true, 0], [false, 1]]) {
    const { desk, log } = makeDesk();
    await desk.escalate('bot', { mode: 'chat', case: CASE });
    await desk.accept();
    await desk.end('customer');
    await desk.verdict(solved);
    await assert.rejects(desk.verdict(true), /already answered/);
    assert.equal(log.calls.filter(([n]) => n === 'flagDispute').length, flags);
    assert.ok(log.rows.some((r) => r.solved === solved));
  }
});

test('without an agreed rate nobody is paged', async () => {
  const { desk, log } = makeDesk();
  desk.rate = () => 0;
  await assert.rejects(desk.escalate('bot'), /not agreed a rate/);
  assert.equal(log.calls.length, 0);
});

test('a rate change reaches the next case, not the one that is open', async () => {
  const { desk } = makeDesk();
  await desk.escalate('support');
  await desk.accept();
  desk.rate = () => 200;
  assert.equal(desk.state().terms.perHour, HOURLY);
  await desk.end('expert');
  await desk.escalate('support');
  assert.equal(desk.state().terms.perHour, 200);
});

test('the case is filed for the founder: the problem in the customer\u2019s words, no photos', async () => {
  const { desk, log } = makeDesk();
  await desk.escalate('bot', { mode: 'chat', customer: 'Ada', case: CASE, messages: [{ from: 'customer', text: 'My money is stuck', at: 1 }, { from: 'assistant', text: 'David can help', at: 2 }] });
  await desk.accept();
  desk.say('customer', { photo: 'data:image/jpeg;base64,AAAA' });
  await desk.end('expert');
  const filed = log.rows.find((r) => r.said);
  assert.deepEqual([filed.callId, filed.customer, filed.said, filed.messages.length], [7, 'Ada', 'My money is stuck', 3]);
  assert.ok(!JSON.stringify(filed).includes('base64'));
  desk.addNote(7, ' The hold email never says what to do. ');
  assert.equal(desk.state().note, 'The hold email never says what to do.');
  assert.throws(() => desk.addNote(7, ' '), /Write a note/);
});
