import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRateLimiter } from '../server/rateLimit.js';

const require = createRequire(import.meta.url);

test('auth rate limiting and retry-safe project mutations', { timeout: 60_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-security-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_SEED_DEMO = '0';
  // Unknown usernames cost a full hash too; keep the hundred attempts below quick.
  process.env.TURBO_SCRYPT_N = '16384';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  process.env.TURBO_ASSET_DIR = join(temp, 'uploads');
  const server = await require('../server/index.js').startServer();
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const json = async (path, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data };
  };
  const signup = async (username) => {
    const result = await json('/api/auth/signup', { method: 'POST', body: { username, password: 'test-password' } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };

  await t.test('a full limiter forgets its oldest counter and never refuses a new client', () => {
    let now = 0;
    const limiter = createRateLimiter({ maxBuckets: 2, now: () => now });
    limiter.consume('first', 1, 60_000);
    limiter.consume('second', 1, 60_000);
    assert.equal(limiter.consume('second', 1, 60_000).allowed, false);
    assert.equal(limiter.consume('third', 1, 60_000).allowed, true);
    assert.equal(limiter.size(), 2);
    assert.equal(limiter.consume('second', 1, 60_000).allowed, false, 'newer counters keep counting');
    now = 60_000;
    assert.equal(limiter.consume('second', 1, 60_000).allowed, true, 'an expired counter starts again');
    assert.equal(limiter.size(), 2);
  });

  await t.test('login rejects oversized usernames before allocating buckets and bounds per-IP work', async () => {
    const { authRateLimiter, accountRateLimiter } = require('../server/rateLimit.js');
    authRateLimiter.clear();
    accountRateLimiter.clear();

    // A 512 KiB username must be rejected by validation, not stored as a bucket key.
    const huge = 'x'.repeat(512 * 1024);
    const oversized = await json('/api/auth/login', { method: 'POST', body: { username: huge, password: 'test-password' } });
    assert.equal(oversized.status, 400);
    assert.equal(authRateLimiter.size() + accountRateLimiter.size(), 0, 'rejected oversized usernames allocate nothing');

    for (let i = 0; i < 100; i += 1) {
      const attempt = await json('/api/auth/login', { method: 'POST', body: { username: `probe-${i}`, password: 'wrong-password' } });
      assert.equal(attempt.status, 401, `attempt ${i}`);
    }
    // The blocked IP is rejected before another per-account bucket is created.
    const blocked = await json('/api/auth/login', { method: 'POST', body: { username: 'never-attempted', password: 'wrong-password' } });
    assert.equal(blocked.status, 429);
    assert.ok(accountRateLimiter.size() <= 100, `rate-limit storage stayed bounded (${accountRateLimiter.size()})`);

    // Length validation still wins while the IP is blocked and allocates nothing.
    const blockedHuge = await json('/api/auth/login', { method: 'POST', body: { username: huge, password: 'test-password' } });
    assert.equal(blockedHuge.status, 400);
    assert.ok(accountRateLimiter.size() <= 100);
  });

  await t.test('project creation retries are idempotent for the same owner but never cross accounts', async () => {
    const owner = await signup('replay-owner');
    const stranger = await signup('replay-stranger');
    const payload = {
      id: 'map_replayed_request',
      rootNodeId: 'node_replayed_root',
      title: 'Replayed project',
      description: 'Created once',
      rootLabel: 'Replay root'
    };

    const first = await json('/api/maps', { method: 'POST', token: owner.token, body: payload });
    assert.equal(first.status, 201);
    assert.equal(first.data.map.id, payload.id);

    const replay = await json('/api/maps', { method: 'POST', token: owner.token, body: payload });
    assert.equal(replay.status, 200, 'an identical retry recovers the committed project');
    assert.equal(replay.data.map.id, payload.id);
    assert.equal(replay.data.map.version, first.data.map.version);
    assert.deepEqual(replay.data.nodes.map((node) => node.id), [payload.rootNodeId]);

    const list = await json('/api/maps', { token: owner.token });
    assert.equal(list.data.maps.filter((map) => map.id === payload.id).length, 1, 'the retry creates no duplicate');

    const conflicting = await json('/api/maps', { method: 'POST', token: owner.token, body: { ...payload, title: 'Different project' } });
    assert.equal(conflicting.status, 409);
    assert.equal((await json(`/api/maps/${payload.id}`, { token: owner.token })).data.map.title, 'Replayed project');

    const foreign = await json('/api/maps', { method: 'POST', token: stranger.token, body: payload });
    assert.equal(foreign.status, 409, 'another account cannot claim the id');
    assert.equal((await json(`/api/maps/${payload.id}`, { token: stranger.token })).status, 404);
  });

  await t.test('retrying project deletion succeeds and leaves other projects intact', async () => {
    const owner = await signup('delete-owner');
    const other = await signup('delete-other');
    const createProject = (token, title) => json('/api/maps', { method: 'POST', token, body: { title } });
    const created = await createProject(owner.token, 'Delete this project');
    const retained = await createProject(other.token, 'Keep this project');
    assert.equal(created.status, 201);
    assert.equal(retained.status, 201);

    const path = `/api/maps/${created.data.map.id}`;
    await json(path, { method: 'DELETE', token: other.token });
    assert.equal((await json(path, { token: owner.token })).status, 200);

    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await json(path, { method: 'DELETE', token: owner.token });
      assert.equal(result.status, 200);
      assert.equal(result.data.ok, true);
      assert.equal((await json(path, { token: owner.token })).status, 404);
    }
    assert.equal((await json(`/api/maps/${retained.data.map.id}`, { token: other.token })).status, 200);
  });
});
