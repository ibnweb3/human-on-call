import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retry } from './stellar.js';

const dropped = () => Object.assign(new Error('fetch failed'), { isAxiosError: true });

test('a dropped or hanging request is tried again', async () => {
  let n = 0;
  const flaky = () => { n += 1; if (n === 1) throw dropped(); return n === 2 ? new Promise(() => {}) : 'ok'; };
  assert.equal(await retry(flaky, { waitMs: 20 }), 'ok');
  assert.equal(n, 3);
});

test('it gives up after the last try, and never repeats a real refusal', async () => {
  let n = 0;
  await assert.rejects(retry(() => { n += 1; throw dropped(); }, { tries: 3 }), /fetch failed/);
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(retry(() => { n += 1; throw new Error('Refused'); }), /Refused/);
  assert.equal(n, 1);
});
