import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);

test('workspace contracts, save conflicts and account lifecycle', { timeout: 60_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-architecture-api-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'app.db'), TURBO_ASSET_DIR: join(directory, 'uploads'),
    TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384', PORT: '0', VITE_DEV: 'false' });
  const { createDatabase, databasePath } = require('../server/db.js');
  const db = createDatabase(databasePath());
  const server = await require('../server/index.js').startServer({ db });
  t.after(async () => { await new Promise((done) => server.close(done)); db.close(); rmSync(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, { token, method = 'GET', body } = {}) => {
    const response = await fetch(`${origin}${url}`, { method, headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
  const owner = (await call('/api/auth/signup', { method: 'POST', body: { username: 'architecture-owner', password: 'original-password' } })).data;
  const stranger = (await call('/api/auth/signup', { method: 'POST', body: { username: 'architecture-other', password: 'other-password' } })).data;
  const token = owner.token;
  const list = await call('/api/maps?view=metadata', { token });
  const mapId = list.data.maps[0].id;
  const projectUrl = `/api/maps/${mapId}`;
  let graph = (await call(projectUrl, { token })).data;
  const nodeId = graph.map.root_node_id;
  const nodeUrl = `${projectUrl}/nodes/${nodeId}`;
  const currentNode = () => graph.nodes.find((node) => node.id === nodeId);

  await t.test('metadata lists omit graphs and serializers keep internal fields private', async () => {
    assert.deepEqual(Object.keys(list.data), ['maps']);
    assert.equal(list.data.maps[0].node_count, 3);
    assert.equal('content_fingerprint' in graph.map, false);
    assert.equal(typeof currentNode().content_revision, 'number');
    assert.equal((await call(projectUrl, { token: stranger.token })).status, 404);
    assert.match(list.headers.get('x-request-id'), /^[a-f0-9-]+$/);
    assert.equal(list.headers.get('cache-control'), 'no-store');
  });
  await t.test('stale saves preserve both drafts and receipts never repeat committed edits', async () => {
    const before = currentNode().content_revision;
    const body = { description: 'Owner private needle 100%_literal Ελληνικά', expectedRevision: before, operationId: 'mutation-first' };
    const first = await call(nodeUrl, { token, method: 'PUT', body });
    assert.equal(first.status, 200);
    assert.equal(first.data.node.content_revision, before + 1);
    const second = await call(nodeUrl, { token, method: 'PUT', body: { description: 'Second writer', expectedRevision: before, operationId: 'mutation-stale' } });
    assert.equal(second.status, 409);
    assert.equal(second.data.code, 'NODE_REVISION_CONFLICT');
    assert.equal(second.data.node.description, body.description);
    const replay = await call(nodeUrl, { token, method: 'PUT', body });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);
    assert.equal(replay.data.map.revision, first.data.map.revision);
    assert.equal((await call(nodeUrl, { token, method: 'PUT', body: { ...body, description: 'Changed identity' } })).status, 409);
    const positioned = await call(nodeUrl, { token, method: 'PUT', body: { x: 123, y: 456, expectedRevision: before + 1, operationId: 'mutation-position' } });
    assert.equal(positioned.data.node.content_revision, before + 1);
    graph = (await call(projectUrl, { token })).data;
  });
  await t.test('server Find preserves literal note search and account isolation', async () => {
    const result = await call(`/api/search?q=${encodeURIComponent('100%_literal Ελληνικά')}`, { token });
    assert.equal(result.data.nodes.length, 1);
    assert.equal(result.data.nodes[0].id, nodeId);
    assert.equal((await call('/api/search?q=private%20needle', { token: stranger.token })).data.nodes.length, 0);
  });
  await t.test('server Find keeps Unicode case folding that SQLite alone would miss', async () => {
    const others = graph.nodes.filter((node) => node.id !== nodeId).map((node) => node.id);
    const notes = ['Mixed CASE sentence zzİ marker', 'ΕΛΛΗΝΙΚΆ with a zz\u212A sign'];
    others.slice(0, 2).forEach((id, index) => db.prepare('UPDATE nodes SET description = ? WHERE id = ?').run(notes[index], id));
    const find = async (query) => (await call(`/api/search?q=${encodeURIComponent(query)}`, { token })).data.nodes.map((node) => node.id);
    assert.deepEqual(await find('mixed case SENTENCE'), [others[0]], 'ASCII case folding');
    assert.deepEqual(await find('zzi'), [others[0]], 'U+0130 lowercases to an ASCII i in JavaScript');
    assert.deepEqual(await find('zzk'), [others[1]], 'the Kelvin sign lowercases to an ASCII k');
    assert.deepEqual((await find('ελληνικά')).sort(), [nodeId, others[1]].sort(), 'non-ASCII queries match upper-case text');
    assert.deepEqual(await find('100%_'), [nodeId], 'wildcards are literal');
    assert.deepEqual(await find('1_0'), [], 'an underscore is not a wildcard');
    assert.deepEqual(await find('back\\slash'), []);
  });
  await t.test('server Find puts the closest name first, even after many notes that mention it', async () => {
    const add = (label, description = '') => call(`${projectUrl}/nodes`, { token, method: 'POST', body: { label, description, parentNodeId: graph.map.root_node_id } });
    for (let index = 0; index < 32; index++) assert.ok((await add(`Entry ${index}`, 'About quartz clocks')).status < 300);
    for (const label of ['On quartz clocks', 'Quartz clocks in Japan', 'Quartz clocks']) assert.ok((await add(label)).status < 300);
    const { nodes } = (await call('/api/search?q=quartz%20clocks', { token })).data;
    assert.equal(nodes.length, 30);
    assert.deepEqual(nodes.slice(0, 4).map((node) => node.label), ['Quartz clocks', 'Quartz clocks in Japan', 'On quartz clocks', 'Entry 0']);
  });
  await t.test('shallow branch tokens ignore unrelated content but reject changed sibling membership', async () => {
    const branchUrl = `${projectUrl}/branches?shallow=1&parentIds=${encodeURIComponent(JSON.stringify([nodeId]))}`;
    const before = await call(branchUrl, { token });
    assert.equal(before.status, 200);
    const child = graph.nodes.find((node) => node.id !== nodeId);
    await call(`${projectUrl}/nodes/${child.id}`, { token, method: 'PUT', body: { description: 'Unrelated note' } });
    const edgeIds = before.data.edges.filter((edge) => edge.source_node_id === nodeId && edge.kind === 'hierarchy').map((edge) => edge.id).reverse();
    const ordered = await call(`${projectUrl}/sibling-order?response=delta`, { token, method: 'PUT', body: { parentNodeId: nodeId, edgeIds, parentExpectedVersion: before.data.orderVersions[nodeId] } });
    assert.equal(ordered.status, 200);
    assert.equal('edges' in ordered.data, false);
    assert.ok(Array.isArray(ordered.data.changedEdges));
    const added = await call(`${projectUrl}/nodes?response=delta`, { token, method: 'POST', body: { id: 'new-child', edgeId: 'new-child-edge', parentNodeId: nodeId, label: 'New child' } });
    assert.equal(added.status, 201);
    assert.equal('edges' in added.data, false);
    assert.ok(added.data.changedEdges.some((edge) => edge.id === 'new-child-edge'));
    assert.equal((await call(`${projectUrl}/sibling-order`, { token, method: 'PUT', body: { parentNodeId: nodeId, edgeIds, parentExpectedVersion: before.data.orderVersions[nodeId] } })).status, 409);
    assert.equal((await call(branchUrl, { token: stranger.token })).status, 404);
  });
  await t.test('invalid JSON has a safe JSON error and static assets are cacheable and compressed', async () => {
    const invalid = await fetch(`${origin}${nodeUrl}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{private-note' });
    assert.equal(invalid.status, 400);
    assert.match(invalid.headers.get('content-type'), /application\/json/);
    assert.match((await invalid.json()).error, /valid JSON/);
    const index = await fetch(origin);
    assert.equal(index.headers.get('cache-control'), 'no-cache');
    const html = await index.text();
    const asset = html.match(/src="([^"]*\/assets\/[^"]+\.js)"/)[1];
    const script = await fetch(new URL(asset, `${origin}/`), { headers: { 'Accept-Encoding': 'gzip' } });
    assert.match(script.headers.get('cache-control'), /immutable/);
    assert.equal(script.headers.get('content-encoding'), 'gzip');
    await script.arrayBuffer();
  });
  await t.test('password changes revoke other sessions and deletion removes the account', async () => {
    const otherSession = (await call('/api/auth/login', { method: 'POST', body: { username: owner.user.username, password: 'original-password' } })).data.token;
    let sessions = (await call('/api/account/sessions', { token })).data.sessions;
    assert.equal(sessions.length, 2);
    assert.equal(sessions.filter((session) => session.current).length, 1);
    const foreignSessionId = (await call('/api/account/sessions', { token: stranger.token })).data.sessions[0].id;
    await call(`/api/account/sessions/${foreignSessionId}`, { token, method: 'DELETE' });
    assert.equal((await call('/api/auth/me', { token: stranger.token })).status, 200);
    assert.equal((await call('/api/account/password', { token, method: 'PUT', body: { currentPassword: 'original-password', newPassword: 'replacement-password' } })).status, 200);
    assert.equal((await call('/api/auth/me', { token: otherSession })).status, 401);
    sessions = (await call('/api/account/sessions', { token })).data.sessions;
    assert.equal(sessions.length, 1);
    assert.equal((await call('/api/account', { token, method: 'DELETE', body: { currentPassword: 'replacement-password', confirmUsername: owner.user.username } })).status, 200);
    assert.equal((await call('/api/auth/me', { token })).status, 401);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM maps WHERE user_id = ?').get(owner.user.id).count, 0);
  });
});
