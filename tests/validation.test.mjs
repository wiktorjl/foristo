import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const temp = mkdtempSync(join(tmpdir(), 'turbo-validation-'));
Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
  TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
const { startServer } = require('../server/index');
const { createDatabase, databasePath, normalizeNodeColors } = require('../server/db');
const db = createDatabase(databasePath());
const server = await startServer({ db });
const { hashSessionToken } = require('../server/sessions');
const { createLimiter } = require('../server/limiter');
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
});

const origin = `http://localhost:${server.address().port}/api`;
const request = async (method, path, { token, data, body, headers = {}, status = 200 } = {}) => {
  const response = await fetch(origin + path, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ?? (data === undefined ? undefined : JSON.stringify(data)) });
  const text = await response.text();
  assert.equal(response.status, status, `${method} ${path}: ${response.status} ${text}`);
  return response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
};
const signup = (username) => request('POST', '/auth/signup', { data: { username, password: 'test-password' }, status: 201 });
const { token } = await signup('validation-owner');
const { map } = await request('POST', '/maps', { token, data: { title: 'Validation' }, status: 201 });
const nodes = `/maps/${map.id}/nodes`;

test('node colors are limited to the palette', async () => {
  await request('POST', nodes, { token, data: { label: 'Unknown', color: 'x' }, status: 400 });
  await request('POST', nodes, { token, data: { label: 'Huge', color: 'a'.repeat(100_000) }, status: 400 });
  const { node } = await request('POST', nodes, { token, data: { label: 'Indigo', color: 'indigo' }, status: 201 });
  assert.equal(node.color, 'indigo');
  assert.equal((await request('POST', nodes, { token, data: { label: 'Plain' }, status: 201 })).node.color, 'default');
  await request('PUT', `${nodes}/${node.id}`, { token, data: { color: 'chartreuse' }, status: 400 });
  assert.equal((await request('PUT', `${nodes}/${node.id}`, { token, data: { color: 'rose' } })).node.color, 'rose');
});

test('a stored legacy color never blocks unrelated edits and is normalized at startup', async () => {
  const { node } = await request('POST', nodes, { token, data: { label: 'Legacy' }, status: 201 });
  db.prepare("UPDATE nodes SET color = 'legacy-purple' WHERE id = ?").run(node.id);
  const edited = await request('PUT', `${nodes}/${node.id}`, { token, data: { label: 'Legacy renamed' } });
  assert.equal(edited.node.color, 'legacy-purple');
  assert.equal(normalizeNodeColors(db), 1);
  assert.equal(db.prepare('SELECT color FROM nodes WHERE id = ?').get(node.id).color, 'default');
  assert.equal(normalizeNodeColors(db), 0, 'normalization is idempotent');
});

test('imports keep unknown colors importable with the default accent', async () => {
  await request('POST', nodes, { token, data: { label: 'Exported', color: 'amber' }, status: 201 });
  const exported = await request('GET', `/maps/${map.id}/export`, { token });
  const opml = exported.replace('&quot;color&quot;:&quot;amber&quot;', '&quot;color&quot;:&quot;chartreuse&quot;');
  assert.notEqual(opml, exported, 'the export carries the color');
  const imported = await request('POST', '/maps/import', { token, body: opml,
    headers: { 'Content-Type': 'text/x-opml', 'X-Import-Id': 'validation-import-1' }, status: 201 });
  assert.equal(imported.nodes.find((node) => node.label === 'Exported').color, 'default');
});

test('creation times must use canonical UTC timestamps so string ordering is chronological', async () => {
  await request('POST', nodes, { token, data: { label: 'Bad time', created_at: 'not-a-date' }, status: 400 });
  await request('POST', nodes, { token, data: { label: 'Date only', created_at: '2026-01-02' }, status: 400 });
  for (const createdAt of ['2026-01-02T03:04:05Z', '2026-01-02T03:04:05.6Z', '2026-01-02T03:04:05.6789Z',
    '2026-01-02T03:04:05+05:00', '2026-01-02T03:04:05.000+00:00', '2026-02-30T03:04:05.000Z']) {
    await request('POST', nodes, { token, data: { label: 'Noncanonical', created_at: createdAt }, status: 400 });
  }
  for (const createdAt of ['2026-01-02T03:04:05.000Z', '2026-01-02T03:04:05.678Z']) {
    const { node } = await request('POST', nodes, { token, data: { label: createdAt, created_at: createdAt }, status: 201 });
    assert.equal(node.created_at, createdAt, 'stored verbatim');
  }
  assert.match((await request('POST', nodes, { token, data: { label: 'No time', created_at: null }, status: 201 })).node.created_at, /Z$/);
  const { node: target } = await request('POST', nodes, { token, data: { label: 'Target' }, status: 201 });
  await request('POST', `/maps/${map.id}/edges`, { token, data: { source_node_id: map.root_node_id, target_node_id: target.id,
    kind: 'cross_link', created_at: 'x' }, status: 400 });
  await request('POST', nodes, { token, data: { label: 'Bad edge time', parentNodeId: map.root_node_id, edgeCreatedAt: 'yesterday' }, status: 400 });
  const { edge } = await request('POST', nodes, { token, data: { label: 'Edge time', parentNodeId: map.root_node_id,
    edgeCreatedAt: '2026-01-02T03:04:05.000Z' }, status: 201 });
  assert.equal(edge.created_at, '2026-01-02T03:04:05.000Z');
});

test('list and map endpoints keep starred ideas in creation order after edits', async () => {
  const { map: project } = await request('POST', '/maps', { token, data: { title: 'Stable ordering' }, status: 201 });
  const path = `/maps/${project.id}`;
  for (const id of ['stable-z', 'stable-a']) {
    await request('POST', `${path}/nodes`, { token, data: { id, label: id, is_starred: true,
      created_at: '2026-01-01T00:00:00.000Z' }, status: 201 });
  }
  const ids = (rows) => rows.filter((node) => node.map_id === project.id).map((node) => node.id);
  const before = ids((await request('GET', '/maps', { token })).allNodes);
  assert.deepEqual(before, ['stable-a', 'stable-z', project.root_node_id]);
  await request('PUT', `${path}/nodes/stable-a`, { token, data: { label: 'Edited' } });
  const list = await request('GET', '/maps', { token });
  assert.deepEqual(ids(list.allNodes), before);
  assert.deepEqual(ids(list.graphsByMapId[project.id].nodes), before);
  assert.deepEqual(ids((await request('GET', path, { token })).nodes), before);
});

test('restoring a historical legacy color stores a palette color that undo can resend', async () => {
  const { map: project } = await request('POST', '/maps', { token, data: { title: 'Legacy history' }, status: 201 });
  const path = `/maps/${project.id}`;
  const { node } = await request('POST', `${path}/nodes`, { token, data: { label: 'Legacy' }, status: 201 });
  db.prepare("UPDATE nodes SET color = 'legacy-purple' WHERE id = ?").run(node.id);
  const edited = await request('PUT', `${path}/nodes/${node.id}`, { token, data: { label: 'Legacy renamed' } });
  await request('DELETE', `${path}/nodes/${node.id}`, { token });
  const current = await request('GET', path, { token });
  const restored = await request('POST', `${path}/rollback`, { token, data: {
    version: edited.map.version, expectedVersion: current.map.version
  } });
  const legacy = restored.nodes.find((item) => item.id === node.id);
  assert.equal(legacy.color, 'default');
  assert.equal(db.prepare('SELECT color FROM nodes WHERE id = ?').get(node.id).color, 'default');
  await request('DELETE', `${path}/nodes/${node.id}`, { token });
  assert.equal((await request('POST', `${path}/nodes`, { token, data: legacy, status: 201 })).node.color, 'default');
});

test('a supplied root id cannot reuse an existing idea', async () => {
  const other = await signup('validation-other');
  const mine = { id: 'map-shared', rootNodeId: 'root-shared', title: 'Mine' };
  await request('POST', '/maps', { token, data: mine, status: 201 });
  await request('POST', '/maps', { token, data: mine, status: 200 });
  await request('POST', '/maps', { token: other.token, data: { id: 'map-shared', rootNodeId: 'root-other', title: 'Theirs' }, status: 409 });
  await request('POST', '/maps', { token: other.token, data: { id: 'map-other', rootNodeId: 'root-shared', title: 'Theirs' }, status: 409 });
  await request('POST', '/maps', { token, data: { id: 'map-second', rootNodeId: 'root-shared', title: 'Again' }, status: 409 });
  await request('POST', '/maps', { token: other.token, data: { rootNodeId: map.root_node_id, title: 'No map id' }, status: 409 });
});

test('ids a client chooses may contain only letters, digits, - and _', async () => {
  await request('POST', '/maps', { token, data: { id: 'map with space', title: 'Bad id' }, status: 400 });
  await request('POST', '/maps', { token, data: { rootNodeId: 'root/../x', title: 'Bad id' }, status: 400 });
  for (const id of ['has space', 'x'.repeat(129), 7]) await request('POST', nodes, { token, data: { id, label: 'Bad id' }, status: 400 });
  await request('POST', nodes, { token, data: { label: 'Bad edge', parentNodeId: map.root_node_id, edgeId: 'edge one' }, status: 400 });
  const { node } = await request('POST', nodes, { token, data: { id: 'node_Chosen-1', label: 'Chosen' }, status: 201 });
  assert.equal(node.id, 'node_Chosen-1');
  await request('POST', `/maps/${map.id}/edges`, { token,
    data: { id: 'edge one', source_node_id: map.root_node_id, target_node_id: node.id }, status: 400 });
});

test('editing groups and tour stop ids must have their documented form', async () => {
  const { node } = await request('POST', nodes, { token, data: { label: 'Grouped' }, status: 201 });
  await request('PUT', `${nodes}/${node.id}`, { token, data: { label: 'Regrouped', editingGroup: 'short' }, status: 400 });
  await request('PUT', `${nodes}/${node.id}`, { token, data: { label: 'Regrouped', editingGroup: 'group-12345678' } });
  const tour = `/maps/${map.id}/tour`;
  await request('PUT', tour, { token, data: { stops: [{ id: 'stop one', node_id: node.id, kind: 'node' }] }, status: 400 });
  await request('PUT', tour, { token, data: { stops: [{ id: 'stop_one', node_id: node.id, kind: 'node' }], expectedStops: [] } });
});

test('sessions end after 30 idle days or 365 days after sign-in, and record use at most hourly', async () => {
  const session = await signup('session-owner');
  const hash = hashSessionToken(session.token);
  const row = () => db.prepare('SELECT created_at, last_seen_at FROM sessions WHERE token = ?').get(hash);
  const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  const set = (createdDays, lastSeenDays) => db.prepare('UPDATE sessions SET created_at = ?, last_seen_at = ? WHERE token = ?')
    .run(daysAgo(createdDays), daysAgo(lastSeenDays), hash);
  const me = (status = 200) => request('GET', '/auth/me', { token: session.token, status });

  const signedIn = row().last_seen_at;
  await me();
  assert.equal(row().last_seen_at, signedIn, 'use within the hour is not written');
  set(40, 1);
  await me();
  assert.ok(Date.parse(row().last_seen_at) > Date.now() - 60_000, 'an active session outlives 30 days and records its use');
  set(40, 29);
  await me();
  set(366, 0);
  await me(401);
  set(40, 31);
  await me(401);
});

test('an account keeps only the sessions it used last', async () => {
  const { MAX_SESSIONS_PER_ACCOUNT, pruneSessions } = require('../server/sessions');
  const session = await signup('many-sessions');
  const other = await signup('few-sessions');
  const count = (userId) => db.prepare('SELECT count(*) AS count FROM sessions WHERE user_id = ?').get(userId).count;
  const insert = db.prepare('INSERT INTO sessions (token, user_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)');
  const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  const fill = (total) => { for (let i = count(session.user.id); i < total; i += 1) insert.run(`filler-${total}-${i}`, session.user.id, minutesAgo(900), minutesAgo(10 + i % 60)); };
  fill(MAX_SESSIONS_PER_ACCOUNT - 1);
  insert.run('used-least', session.user.id, minutesAgo(5), minutesAgo(100));
  const login = await request('POST', '/auth/login', { data: { username: 'many-sessions', password: 'test-password' } });
  assert.equal(count(session.user.id), MAX_SESSIONS_PER_ACCOUNT);
  assert.equal(db.prepare("SELECT 1 FROM sessions WHERE token = 'used-least'").get(), undefined);
  for (const { token: kept } of [session, login]) await request('GET', '/auth/me', { token: kept });
  // Accounts from before this limit are brought to it when the server starts.
  fill(MAX_SESSIONS_PER_ACCOUNT + 50);
  insert.run('expired', other.user.id, minutesAgo(60 * 24 * 40), minutesAgo(60 * 24 * 31));
  pruneSessions(db);
  assert.equal(count(session.user.id), MAX_SESSIONS_PER_ACCOUNT);
  assert.equal(count(other.user.id), 1);
  for (const { token: kept } of [session, login, other]) await request('GET', '/auth/me', { token: kept });
});

test('a forwarded request without proxy trust warns once', async () => {
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    await request('GET', '/auth/config');
    assert.deepEqual(warnings, []);
    for (let i = 0; i < 3; i++) await request('GET', '/auth/config', { headers: { 'X-Forwarded-For': '203.0.113.7' } });
  } finally {
    console.warn = warn;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /TURBO_TRUST_PROXY/);
});

test('the production build serves its own fonts and allows no third-party origin', async () => {
  const dist = new URL('../dist/', import.meta.url);
  assert.ok(existsSync(new URL('index.html', dist)), 'dist/index.html is missing: run `npm run build` first (`npm test` builds automatically).');
  const response = await fetch(`http://localhost:${server.address().port}/`);
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /font-src 'self'(;|$)/);
  const css = readdirSync(new URL('assets/', dist)).filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(new URL(`assets/${name}`, dist), 'utf8')).join('\n');
  for (const text of [csp, await response.text(), css]) assert.doesNotMatch(text, /fonts\.(googleapis|gstatic)\.com/);
  assert.match(css, /font-family:\s*["']?Inter/);
  assert.doesNotMatch(css, /url\(data:font/, 'inlined fonts would be blocked by font-src');
});

test('password hashing runs at most two scrypt calls at once', async () => {
  const limit = createLimiter(2);
  let active = 0;
  let peak = 0;
  const releases = [];
  const task = () => limit(async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => releases.push(resolve));
    active--;
  });
  const all = Promise.all(Array.from({ length: 5 }, task));
  for (let finished = 0; finished < 5; finished++) {
    while (!releases.length) await setImmediate();
    assert.ok(active <= 2);
    releases.shift()();
  }
  await all;
  assert.equal(peak, 2);
});
