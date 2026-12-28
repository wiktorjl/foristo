import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { waitFor } from './helpers/waitFor.mjs';

test('polling awaits asynchronous false results before accepting a later true result', async () => {
  let release, calls = 0, settled = false;
  const pending = new Promise((resolve) => { release = resolve; });
  const waiting = waitFor(async () => {
    calls++;
    if (calls === 1) return pending;
    return calls === 3;
  }, { timeout: 1_000, interval: 1 }).then((result) => {
    settled = true;
    return result;
  });
  await setImmediate();
  assert.equal(settled, false, 'an unresolved Promise cannot satisfy the wait');
  assert.equal(calls, 1, 'checks do not overlap');
  release(false);
  assert.equal(await waiting, true);
  assert.equal(calls, 3);
});

test('polling fails with context when the persisted state never arrives', async () => {
  await assert.rejects(waitFor(async () => false, {
    timeout: 30, interval: 1, message: 'Node idea-1 was not deleted'
  }), /Node idea-1 was not deleted \(30ms\)/);
});

test('polling times out an in-flight check and does not resume after it settles', async () => {
  let release, calls = 0;
  const pending = new Promise((resolve) => { release = resolve; });
  await assert.rejects(waitFor(() => {
    calls++;
    return pending;
  }, { timeout: 30, interval: 1 }), /Timed out waiting for persisted state/);
  release(false);
  await delay(10);
  assert.equal(calls, 1);
});

test('polling surfaces request failures instead of retrying them as missing state', async () => {
  const failure = new Error('GET map failed: 401');
  await assert.rejects(waitFor(async () => { throw failure; }), (error) => error === failure);
});
