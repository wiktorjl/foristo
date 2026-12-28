import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from './helpers/apiServer.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

function client(origin) {
  let token = '';
  const call = async (method, path, body) => {
    // Inserting the large project and parsing its replies can each block the
    // test past the server's idle timeout, before fetch notices the socket closed.
    const response = await fetch(`${origin}${path}`, { method,
      headers: { Connection: 'close', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* An exported document. */ }
    return { status: response.status, data };
  };
  return { call, async signUp(username) {
    const { status, data } = await call('POST', '/api/auth/signup', { username, password: 'test-password' });
    assert.equal(status, 201);
    token = data.token;
  } };
}

test('text limits refuse only growth, and never lock a project', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-text-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'app.db'), TURBO_ASSET_DIR: join(directory, 'uploads'),
    TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384', TURBO_PROJECT_TEXT_BYTES: '100000', TURBO_ACCOUNT_TEXT_BYTES: '1000000' });
  const api = await startApi();
  t.after(async () => {
    await api.close();
    delete process.env.TURBO_PROJECT_TEXT_BYTES;
    delete process.env.TURBO_ACCOUNT_TEXT_BYTES;
    rmSync(directory, { recursive: true, force: true });
  });

  await t.test('project limit', async () => {
    const { call, signUp } = client(api.origin);
    await signUp('writer');
    const { data: project } = await call('POST', '/api/maps', { title: 'Big' });
    const map = `/api/maps/${project.map.id}`;
    const root = project.nodes[0];
    const add = (id, length) => call('POST', `${map}/nodes`, { id, label: id, description: 'x'.repeat(length), parentNodeId: root.id });
    assert.equal((await add('node_first', 60_000)).status, 201);
    const refused = await add('node_second', 60_000);
    assert.equal(refused.status, 413);
    assert.equal(refused.data.code, 'TEXT_LIMIT');
    assert.match(refused.data.error, /not saved on the server/);
    let graph = (await call('GET', map)).data;
    assert.deepEqual(graph.nodes.map((node) => node.id).sort(), [root.id, 'node_first'].sort(), 'a refusal stores nothing');

    // A project already over the limit, as after an upgrade.
    api.db.prepare('UPDATE nodes SET description = ? WHERE id = ?').run('y'.repeat(150_000), 'node_first');
    const first = (body) => call('PUT', `${map}/nodes/node_first`, body);
    assert.equal((await call('GET', map)).status, 200);
    assert.equal((await call('GET', `${map}/export?format=markdown`)).status, 200);
    assert.equal((await first({ description: 'y'.repeat(150_001) })).status, 413);
    const retried = { is_starred: true, color: 'emerald', expectedRevision: (await call('GET', map)).data.nodes.find((n) => n.id === 'node_first').content_revision, operationId: 'operation-0000-0001' };
    assert.equal((await first(retried)).status, 200, 'changes that add no text are saved');
    assert.equal((await first({ description: 'y'.repeat(140_000) })).status, 200, 'shortening is saved while still over the limit');
    assert.equal((await first(retried)).data.replayed, true, 'a stored change is acknowledged, not refused');
    assert.equal((await call('DELETE', `${map}/nodes/node_first`)).status, 200);
    assert.equal((await add('node_third', 60_000)).status, 201, 'deleting makes room');
  });

  await t.test('version history counts, and is thinned to make room', async () => {
    const { call, signUp } = client(api.origin);
    await signUp('rewriter');
    const { data: project } = await call('POST', '/api/maps', { title: 'Rewritten' });
    const node = `/api/maps/${project.map.id}/nodes/${project.nodes[0].id}`;
    let result;
    let saved = 0;
    for (; saved < 40; saved += 1) {
      result = await call('PUT', node, { description: `${saved % 10}`.repeat(50_000) });
      if (result.status !== 200) break;
    }
    assert.equal(result.status, 413);
    assert.equal(result.data.code, 'TEXT_LIMIT');
    assert.ok(saved >= 8, `${saved} rewrites fit`);
    assert.equal((await call('PUT', node, { description: 'short' })).status, 200, 'shortening still works');
    const usage = (await call('GET', '/api/account/sessions')).data;
    assert.ok(usage.textBytes > 900_000 && usage.textLimitBytes === 1_000_000);

    const { startHistoryMaintenance } = require('../server/historyMaintenance.js');
    const maintenance = startHistoryMaintenance(process.env.TURBO_DB_PATH, { initialDelay: 0, logger: { info() {}, error(...message) { assert.fail(message.join(' ')); } } });
    try {
      await waitFor(async () => (await call('GET', '/api/account/sessions')).data.textBytes < 500_000);
    } finally { await maintenance.close(); }
    assert.equal((await call('PUT', node, { description: 'z'.repeat(50_000) })).status, 200);
    const current = (await call('GET', `/api/maps/${project.map.id}`)).data;
    assert.equal(current.nodes[0].description, 'z'.repeat(50_000));
  });

  await t.test('connections, tours and restored versions count too', async () => {
    const { call, signUp } = client(api.origin);
    await signUp('connector');
    const nodes = [{ id: 'web_root', label: 'Web', is_root: 1 }, ...Array.from({ length: 150 }, (_, index) => ({ id: `web_${index}`, label: `${index}` }))];
    const links = (from, count) => Array.from({ length: count }, (_, index) => ({ id: `link_${from + index}`,
      source_node_id: `web_${index % 150}`, target_node_id: `web_${(index * 7 + 1) % 150}`, kind: 'cross_link', label: 'x'.repeat(80) }));
    const full = await call('POST', '/api/maps', { id: 'map_web_full', title: 'Web', rootNodeId: 'web_root', nodes, edges: links(0, 4000) });
    assert.equal(full.status, 413);
    assert.match(full.data.error, /version history have reached the limit/);
    assert.equal((await call('GET', '/api/maps/map_web_full')).status, 404, 'a refusal stores nothing');

    const { data: { map } } = await call('POST', '/api/maps', { id: 'map_web', title: 'Web', rootNodeId: 'web_root', nodes, edges: [] });
    const usage = async () => (await call('GET', '/api/account/sessions')).data;
    const change = (changesetId, body) => call('POST', `/api/maps/${map.id}/changes`, { changesetId, ...body });
    let refused;
    for (let round = 0; round < 40 && !refused; round += 1) {
      const result = await change(`changeset_${round}`, { putEdges: links(0, 1000).map((edge) => ({ ...edge, label: `${round}`.padEnd(80, 'y') })) });
      if (result.status !== 200) refused = result;
    }
    assert.equal(refused?.data.code, 'TEXT_LIMIT', 'changes to connections alone are refused in the end');
    const { textBytes, textLimitBytes } = await usage();
    assert.ok(textBytes > textLimitBytes && textBytes <= textLimitBytes * 2, `${textBytes} bytes: undo has room beyond the limit, but no more than that again`);

    const current = (await call('GET', `/api/maps/${map.id}`)).data.map;
    assert.equal((await call('POST', `/api/maps/${map.id}/rollback`, { version: 1, expectedVersion: current.version })).data.code, 'TEXT_LIMIT');
    assert.equal((await call('GET', `/api/maps/${map.id}`)).data.map.version, current.version);
    assert.equal((await change('changeset_cut', { deleteEdgeIds: ['link_1'], deleteNodeIds: ['web_5'] })).status, 200);
    assert.equal((await call('DELETE', `/api/maps/${map.id}/edges/link_2`)).status, 200);
    assert.equal((await call('DELETE', `/api/maps/${map.id}/nodes/web_6`)).status, 200);
    assert.equal((await call('DELETE', `/api/maps/${map.id}`)).status, 200);
    assert.equal((await call('POST', '/api/maps', { title: 'Room again' })).status, 201);
  });

  await t.test('a restore that does not fit is undone', async () => {
    const { call, signUp } = client(api.origin);
    await signUp('restorer');
    const { data: project } = await call('POST', '/api/maps', { title: 'Restored' });
    const map = `/api/maps/${project.map.id}`;
    const node = `${map}/nodes/${project.nodes[0].id}`;
    let version;
    // Store a long note and shorten it again until storing it does not fit.
    while ((await call('PUT', node, { description: 'long '.repeat(8000) })).status === 200) {
      version = (await call('GET', map)).data.map.version;
      assert.equal((await call('PUT', node, { description: 'short' })).status, 200);
    }
    const { textBytes, textLimitBytes } = (await call('GET', '/api/account/sessions')).data;
    assert.ok(version && textBytes <= textLimitBytes, 'the account itself is within its limit');
    const before = (await call('GET', map)).data;
    const restored = await call('POST', `${map}/rollback`, { version, expectedVersion: before.map.version });
    assert.equal(restored.data.code, 'TEXT_LIMIT');
    assert.deepEqual((await call('GET', map)).data, before);
  });

  await t.test('without compaction only the notes count', async () => {
    const { configuration, accountTextBytes, assertRoomForProject } = require('../server/textLimits.js');
    const limits = configuration({ ...process.env, TURBO_HISTORY_RETENTION_DAYS: '0' });
    const { id } = api.db.prepare("SELECT id FROM users WHERE username = 'rewriter'").get();
    assert.ok(accountTextBytes(api.db, id, limits) < 60_000);
    assert.throws(() => assertRoomForProject(api.db, id, [{ label: 'a', description: 'x'.repeat(100_000) }]), { status: 413, code: 'TEXT_LIMIT' });
    assertRoomForProject(api.db, id, [{ label: 'a', description: 'x'.repeat(1000) }]);
    const tour = JSON.stringify([{ notes: 'x'.repeat(1_000_000) }]);
    assertRoomForProject(api.db, id, [], { tour, limits });
    assert.throws(() => assertRoomForProject(api.db, id, [], { tour }), { status: 413, code: 'TEXT_LIMIT' }, 'an imported tour is part of the history');
  });
});

test('a project far larger than the server\'s memory opens, and cannot stop the server', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-large-'));
  const file = join(directory, 'app.db');
  const env = { ...process.env, PORT: '0', TURBO_DB_PATH: file, TURBO_ASSET_DIR: join(directory, 'uploads'), TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384' };
  const server = spawn(process.execPath, ['--max-old-space-size=80', 'server/index.js'], { cwd: new URL('..', import.meta.url), env, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) { server.kill('SIGKILL'); await once(server, 'exit'); }
    rmSync(directory, { recursive: true, force: true });
  });
  let output = '';
  server.stdout.on('data', (data) => { output += data; });
  await waitFor(() => /localhost:\d+/.test(output));
  const { call, signUp } = client(`http://127.0.0.1:${/localhost:(\d+)/.exec(output)[1]}`);
  await signUp('collector');
  const [map] = (await call('GET', '/api/maps?view=metadata')).data.maps;
  const small = (await call('GET', `/api/maps/${map.id}`)).data;

  const db = new DatabaseSync(file);
  const text = 'Grüße — note text. '.repeat(50_000);
  const now = '2026-01-01T00:00:00.000Z';
  const ids = Array.from({ length: 120 }, (_, index) => `node_large_${index}`);
  db.exec('PRAGMA busy_timeout = 5000; BEGIN');
  for (const [index, id] of ids.entries()) {
    db.prepare('INSERT INTO nodes (id, map_id, label, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, map.id, id, text, now, now);
    db.prepare("INSERT INTO edges (id, map_id, source_node_id, target_node_id, kind, sort_order, created_at) VALUES (?, ?, ?, ?, 'hierarchy', ?, ?)")
      .run(`edge_large_${index}`, map.id, map.root_node_id, id, index + 10, now);
  }
  db.exec('COMMIT');
  db.close();

  const opened = await call('GET', `/api/maps/${map.id}`);
  assert.equal(opened.status, 200);
  const large = opened.data.nodes.filter((node) => node.id.startsWith('node_large_'));
  assert.equal(large.length, ids.length);
  assert.ok(large.every((node) => node.description === text));
  assert.deepEqual(opened.data.nodes.filter((node) => !node.id.startsWith('node_large_')), small.nodes, 'ideas have the same shape as in an ordinary reply');
  assert.deepEqual(opened.data.edges.filter((edge) => !edge.id.startsWith('edge_large_')), small.edges);
  assert.deepEqual(opened.data.map, small.map);

  const branches = await call('GET', `/api/maps/${map.id}/branches?parentIds=${encodeURIComponent(JSON.stringify([map.root_node_id]))}`);
  assert.equal(branches.data.nodes.length, opened.data.nodes.length);
  assert.ok(branches.data.orderVersions[map.root_node_id]);
  assert.equal((await call('GET', '/api/maps')).status, 413);
  const edited = await call('PUT', `/api/maps/${map.id}/nodes/${map.root_node_id}`, { label: 'Renamed' });
  assert.equal(edited.status, 200);
  const restored = await call('POST', `/api/maps/${map.id}/rollback`, { version: 1, expectedVersion: edited.data.map.version });
  assert.equal(restored.status, 503);
  assert.match(restored.data.error, /not have enough memory/);
  assert.equal((await call('GET', '/healthz')).status, 200, 'the server is still running');
});
