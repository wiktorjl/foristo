import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const require = createRequire(import.meta.url);
const express = require('express');
const createAuth = require('../server/authRoutes');
const accountRoutes = require('../server/accountRoutes');
const { errorHandler } = require('../server/observability');
const { admitRequest } = require('../server/requestBudget');

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function authFixture(t, overrides = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE, password_hash TEXT,
      is_admin INTEGER DEFAULT 0, created_at TEXT);
    CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT, last_seen_at TEXT);`);
  db.prepare('INSERT INTO users VALUES (?, ?, ?, 0, ?)').run('review-user', 'review-user', 'legacy:password', new Date().toISOString());
  let nextToken = 0;
  const dependencies = {
    db,
    verifyPassword: async (password, stored) => stored.endsWith(`:${password}`),
    hashPassword: async (password) => `modern:${password}`,
    isLegacyPasswordHash: (hash) => hash.startsWith('legacy:'),
    generateSessionToken: () => `review-token-${++nextToken}`,
    hashSessionToken: (token) => `hash:${token}`,
    isSignupAllowed: () => false,
    setSignupAllowed: () => false,
    ...overrides,
  };
  const auth = createAuth(dependencies);
  const app = express();
  app.use(express.json());
  app.use(auth.routes);
  app.use(accountRoutes({ ...dependencies, authenticate: auth.authenticate, store: { maintenance() {} } }));
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((done) => server.once('listening', done));
  t.after(async () => { await new Promise((done) => server.close(done)); db.close(); });
  const call = async (path, { token, body, method = 'POST' } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  return { db, call };
}

test('concurrent logins both succeed when the same legacy password is upgraded', { timeout: 10_000 }, async (t) => {
  const bothHashing = deferred();
  let hashes = 0;
  const { db, call } = await authFixture(t, {
    hashPassword: async (password) => {
      const invocation = ++hashes;
      if (hashes === 2) bothHashing.resolve();
      await bothHashing.promise;
      return `modern-${invocation}:${password}`;
    },
  });
  const results = await Promise.all([1, 2].map(() => call('/api/auth/login', {
    body: { username: 'review-user', password: 'password' },
  })));
  assert.deepEqual(results.map(({ status }) => status), [200, 200]);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 2);
});

test('a revoked session cannot finish a password change after hashing', { timeout: 10_000 }, async (t) => {
  const enteredHashing = deferred();
  const finishHashing = deferred();
  const { db, call } = await authFixture(t, {
    isLegacyPasswordHash: () => false,
    hashPassword: async (password) => {
      enteredHashing.resolve();
      await finishHashing.promise;
      return `modern:${password}`;
    },
  });
  const login = await call('/api/auth/login', { body: { username: 'review-user', password: 'password' } });
  assert.equal(login.status, 200);
  const change = call('/api/account/password', { method: 'PUT', token: login.body.token,
    body: { currentPassword: 'password', newPassword: 'replacement-password' } });
  await enteredHashing.promise;
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run('review-user');
  finishHashing.resolve();
  assert.equal((await change).status, 409);
  assert.equal(db.prepare('SELECT password_hash FROM users').get().password_hash, 'legacy:password');
});

test('a password change during legacy upgrade is never replaced by the stale password', { timeout: 10_000 }, async (t) => {
  const hashing = deferred();
  const finishHashing = deferred();
  const { db, call } = await authFixture(t, {
    hashPassword: async (password) => {
      hashing.resolve();
      await finishHashing.promise;
      return `modern:${password}`;
    },
  });
  const login = call('/api/auth/login', { body: { username: 'review-user', password: 'password' } });
  await hashing.promise;
  db.prepare('UPDATE users SET password_hash = ?').run('modern:replacement-password');
  finishHashing.resolve();
  assert.equal((await login).status, 401);
  assert.equal(db.prepare('SELECT password_hash FROM users').get().password_hash, 'modern:replacement-password');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 0);
});

test('a successful upgrade retry still rejects a password changed during its verification', { timeout: 10_000 }, async (t) => {
  const checkingLatest = deferred();
  const finishChecking = deferred();
  let db;
  const fixture = await authFixture(t, {
    hashPassword: async () => {
      // Model a competing sign-in upgrading before this sign-in commits.
      db.prepare('UPDATE users SET password_hash = ?').run('modern:password');
      return 'another-upgrade:password';
    },
    verifyPassword: async (password, stored) => {
      if (stored.startsWith('modern:')) { checkingLatest.resolve(); await finishChecking.promise; }
      return stored.endsWith(`:${password}`);
    },
  });
  db = fixture.db;
  const login = fixture.call('/api/auth/login', { body: { username: 'review-user', password: 'password' } });
  await checkingLatest.promise;
  db.prepare('UPDATE users SET password_hash = ?').run('modern:replacement-password');
  finishChecking.resolve();
  assert.equal((await login).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 0);
});

test('deleting an account during password verification cannot issue a session', { timeout: 10_000 }, async (t) => {
  const checking = deferred();
  const finishChecking = deferred();
  const { db, call } = await authFixture(t, {
    isLegacyPasswordHash: () => false,
    verifyPassword: async () => { checking.resolve(); await finishChecking.promise; return true; },
  });
  const login = call('/api/auth/login', { body: { username: 'review-user', password: 'password' } });
  await checking.promise;
  db.prepare('DELETE FROM users WHERE id = ?').run('review-user');
  finishChecking.resolve();
  assert.equal((await login).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 0);
});

test('every accepted API path spelling forbids response storage', { timeout: 30_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-cache-review-'));
  Object.assign(process.env, {
    TURBO_DB_PATH: join(directory, 'app.db'), TURBO_ASSET_DIR: join(directory, 'uploads'),
    TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384', PORT: '0', VITE_DEV: 'false',
  });
  const { createDatabase, databasePath } = require('../server/db');
  const db = createDatabase(databasePath());
  const server = await require('../server/index').startServer({ db });
  t.after(async () => { await new Promise((done) => server.close(done)); db.close(); rmSync(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const signup = await fetch(`${origin}/api/auth/signup`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'cache-review-user', password: 'review-password' }) });
  assert.equal(signup.status, 201);
  const { token } = await signup.json();
  for (const path of ['/api/maps?view=metadata', '/API/maps?view=metadata', '/Api/auth/me']) {
    const response = await fetch(`${origin}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200, path);
    await response.arrayBuffer();
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
  }
});

test('mixed-case and trailing-slash transfer paths share the stricter transfer budget', () => {
  const maximum = Number(process.env.TURBO_TRANSFERS_PER_MINUTE || 30);
  for (const path of ['/api/maps/import', '/API/maps/import/', '/Api/maps/map-id/EXPORT/']) {
    const req = { path, user: { id: `review-transfer:${path}` } };
    const response = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json() {} };
    for (let attempt = 0; attempt < maximum; attempt++) assert.equal(admitRequest(req, response), true, path);
    assert.equal(admitRequest(req, response), false, path);
    assert.equal(response.statusCode, 429);
  }
});
