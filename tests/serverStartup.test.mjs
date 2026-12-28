import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

test('failed listening never records a deployment; a successful retry records the actual live time', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-listen-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'app.db'), TURBO_ASSET_DIR: join(directory, 'uploads'),
    TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384', VITE_DEV: 'false' });
  const blocker = createServer();
  blocker.listen(0);
  await once(blocker, 'listening');
  process.env.PORT = String(blocker.address().port);
  const { createDatabase, databasePath } = require('../server/db.js');
  const { startServer } = require('../server/index.js');
  // Image metadata, without changing the checkout's embedded release file.
  const release = { buildId: 'test-image', version: '1.0.0', commitSha: null,
    imageBuiltAt: '2026-11-08T12:00:00.000Z', changelog: '' };
  const db = createDatabase(databasePath(), { release });
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (blocker.listening) await new Promise((resolve) => blocker.close(resolve));
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  await assert.rejects(startServer({ db, release }), { code: 'EADDRINUSE' });
  assert.deepEqual(db.prepare('SELECT * FROM app_deployments').all(), []);
  await new Promise((resolve) => blocker.close(resolve));
  const before = Date.now();
  server = await startServer({ db, release });
  assert.equal(server.listening, true);
  // What the running server reports about itself.
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(`${origin}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'deploy-check', password: 'test-password' }) })).json();
  const live = await (await fetch(`${origin}/api/app-info`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.ok(Date.parse(live.serverStartedAt) >= before);
  assert.equal(live.deployedAt, live.serverStartedAt);
  assert.equal(live.deployments.length, 1);
});
