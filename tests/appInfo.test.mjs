import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { writeBuildInfo } from '../scripts/write-build-info.mjs';

const require = createRequire(import.meta.url);
const { loadRelease, createAppInfo } = require('../server/appInfo.js');
const sha = 'a'.repeat(40);
const builtAt = '2026-11-08T10:00:00.000Z';
const firstLive = '2026-11-08T12:00:00.000Z';
const restart = '2026-11-09T12:00:00.000Z';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-build-info-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ version: '1.0.0' }));
  writeFileSync(join(directory, 'CHANGELOG.md'), '# Changelog\n\n- A feature shipped with this build.\n');
  return directory;
}

test('image metadata preserves the supplied SHA/build time and ships the checkout changelog', (t) => {
  const directory = fixture(t);
  const build = writeBuildInfo({ directory, env: { TURBO_COMMIT_SHA: sha, TURBO_BUILD_DATE: builtAt } });
  assert.equal(build.commitSha, sha);
  assert.equal(build.imageBuiltAt, builtAt);
  assert.equal(build.version, '1.0.0');
  assert.deepEqual(JSON.parse(readFileSync(join(directory, 'build-info.json'))), build);
  const release = loadRelease(directory);
  assert.equal(release.buildId, build.buildId);
  assert.equal(release.changelog, readFileSync(join(directory, 'CHANGELOG.md'), 'utf8'));
  const second = writeBuildInfo({ directory, env: {}, now: new Date(builtAt) });
  assert.equal(second.commitSha, null, 'a missing SHA is never fabricated');
  assert.equal(second.imageBuiltAt, builtAt, 'local images use the metadata build step clock');
  assert.notEqual(build.buildId, second.buildId, 'distinct image builds can be distinguished even at the same SHA');
  assert.throws(() => writeBuildInfo({ directory, env: { TURBO_COMMIT_SHA: 'latest' } }), /full Git commit SHA/);
  assert.throws(() => writeBuildInfo({ directory, env: { TURBO_BUILD_DATE: 'invalid' } }), /ISO 8601/);
});

test('source runs report missing image metadata honestly; corrupt metadata fails', (t) => {
  const directory = fixture(t);
  const source = loadRelease(directory);
  assert.equal(source.buildId, null);
  assert.equal(source.commitSha, null);
  assert.equal(source.imageBuiltAt, null);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const info = createAppInfo(db, source);
  info.markLive(new Date(firstLive));
  assert.equal(info.getInfo().serverStartedAt, firstLive);
  assert.equal(info.getInfo().deployedAt, null);
  assert.deepEqual(info.getInfo().deployments, []);
  writeFileSync(join(directory, 'build-info.json'), '{}');
  assert.throws(() => loadRelease(directory), /Invalid embedded/);
  writeFileSync(join(directory, 'build-info.json'), 'broken json');
  assert.throws(() => loadRelease(directory), SyntaxError);
});

test('deployment live time survives database reopen/recreation; upgrades and rollbacks create new events', (t) => {
  const directory = fixture(t);
  writeBuildInfo({ directory, env: { TURBO_COMMIT_SHA: sha, TURBO_BUILD_DATE: builtAt } });
  const releaseA = loadRelease(directory);
  const databasePath = join(directory, 'deployments.db');
  let db = new DatabaseSync(databasePath);
  let info = createAppInfo(db, releaseA);
  assert.equal(info.getInfo().deployedAt, null, 'requiring the app does not mark it live');
  assert.deepEqual(info.getInfo().deployments, []);
  info.markLive(new Date(firstLive));
  assert.equal(info.getInfo().deployedAt, firstLive);
  db.close();

  db = new DatabaseSync(databasePath);
  t.after(() => db.close());
  info = createAppInfo(db, loadRelease(directory));
  info.markLive(new Date(restart));
  assert.equal(info.getInfo().deployedAt, firstLive);
  assert.equal(info.getInfo().serverStartedAt, restart);
  assert.equal(info.getInfo().deployments.length, 1);

  // Rebuilding the same source makes a different image and a new deployment.
  const releaseB = { ...releaseA, buildId: 'rebuilt-image', imageBuiltAt: restart };
  const upgrade = createAppInfo(db, releaseB);
  upgrade.markLive(new Date('2026-11-10T12:00:00Z'));
  const rollback = createAppInfo(db, releaseA);
  rollback.markLive(new Date('2026-11-11T12:00:00Z'));
  assert.equal(rollback.getInfo().deployedAt, '2026-11-11T12:00:00.000Z');
  assert.equal(rollback.getInfo().imageBuiltAt, builtAt, 'rolling back keeps the original image build date');
  assert.deepEqual(rollback.getInfo().deployments.map((row) => row.deployedAt),
    ['2026-11-11T12:00:00.000Z', '2026-11-10T12:00:00.000Z', firstLive]);
  for (let i = 0; i < 12; i++) {
    createAppInfo(db, { ...releaseA, buildId: `image-${i}` }).markLive(new Date(restart));
  }
  assert.equal(rollback.getInfo().deployments.length, 10, 'response bounds recent history');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM app_deployments').get().count, 15, 'older events are retained');
});

test('app info API requires a session, respects the URL prefix, and reports startup without changing health', async (t) => {
  const directory = fixture(t);
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'app.db'), TURBO_ASSET_DIR: join(directory, 'uploads'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/apps/turbo/', PORT: '0', VITE_DEV: 'false' });
  const { startServer } = require('../server/index.js');
  const server = await startServer();
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${origin}/apps/turbo/api/app-info`)).status, 401);
  const signup = await fetch(`${origin}/apps/turbo/api/auth/signup`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'info-user', password: 'test-password' }) });
  assert.equal(signup.status, 201);
  const { token } = await signup.json();
  const response = await fetch(`${origin}/apps/turbo/api/app-info`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const info = await response.json();
  assert.equal(info.version, require('../package.json').version);
  assert.equal(info.changelog, readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'));
  assert.ok(Number.isFinite(Date.parse(info.serverStartedAt)));
  assert.deepEqual(await (await fetch(`${origin}/healthz`)).json(), { status: 'ok' });
});
