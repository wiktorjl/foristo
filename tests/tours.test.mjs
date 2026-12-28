import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from './helpers/apiServer.mjs';


test('project tours persist, validate targets, and follow content history across Undo branches', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-tours-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  let server;
  let db;
  const start = async () => {
    server = await startApi();
    db = server.db;
  };
  const stop = () => server.close();
  t.after(async () => { await stop(); rmSync(temp, { recursive: true, force: true }); });
  await start();
  let token = '';
  const request = async (method, path, data, expected = 200, auth = token) => {
    const response = await fetch(`${server.origin}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    });
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return body;
  };
  token = (await request('POST', '/auth/signup', { username: 'tour-owner', password: 'test-password' }, 201)).token;
  const other = (await request('POST', '/auth/signup', { username: 'tour-other', password: 'test-password' }, 201)).token;
  const { map } = await request('POST', '/maps', { title: 'Story' }, 201);
  const path = `/maps/${map.id}`;
  await request('POST', `${path}/nodes`, { id: 'tour-child', label: 'Branch', x: 400, y: 180, parentNodeId: map.root_node_id }, 201);
  const baseline = (await request('GET', path)).map.version;
  let expectedStops = [];
  const save = async (stops, reuseVersion = false) => {
    const result = await request('PUT', `${path}/tour`, { stops, expectedStops, reuseVersion });
    expectedStops = JSON.parse(result.map.tour_stops);
    return result.map.version;
  };
  const first = [{ id: 'intro', node_id: map.root_node_id, kind: 'node', title: 'Welcome', notes: 'Opening remarks' }];
  const full = [...first, { id: 'branch', node_id: 'tour-child', kind: 'branch', title: '', notes: 'Explain this branch' }];
  const firstVersion = await save(first);
  const fullVersion = await save(full);
  assert.equal(fullVersion, baseline + 2);
  assert.equal(await save(full), fullVersion, 'lost-response retries are idempotent');
  const graph = await request('GET', path);
  assert.deepEqual(JSON.parse(graph.map.tour_stops), full);
  assert.deepEqual(JSON.parse((await request('GET', '/maps')).maps.find((entry) => entry.id === map.id).tour_stops), full);
  assert.deepEqual([graph.nodes.find((node) => node.id === 'tour-child').x, graph.nodes.find((node) => node.id === 'tour-child').y], [400, 180]);

  await t.test('API rejects unowned, foreign, malformed and stale edits without versions', async () => {
    const before = await request('GET', `${path}/versions`);
    await request('PUT', `${path}/tour`, { stops: [] }, 401, '');
    await request('PUT', `${path}/tour`, { stops: [] }, 404, other);
    const { map: foreign } = await request('POST', '/maps', { title: 'Foreign' }, 201, other);
    for (const stops of [null, [{ ...first[0], node_id: foreign.root_node_id }], [{ ...first[0], node_id: 'unknown' }],
      [first[0], first[0]], [{ ...first[0], kind: 'screen' }], [{ ...first[0], x: 100 }],
      [{ ...first[0], title: 'x'.repeat(201) }], [{ ...first[0], notes: 'x'.repeat(16001) }], Array(201).fill(first[0])]) {
      await request('PUT', `${path}/tour`, { stops, expectedStops }, 400);
    }
    await request('PUT', `${path}/tour`, { stops: first, expectedStops: [] }, 409);
    assert.deepEqual(await request('GET', `${path}/versions`), before);
    assert.deepEqual(JSON.parse((await request('GET', path)).map.tour_stops), full);
  });

  await t.test('Undo/Redo reuses versions and old versions restore an empty tour', async () => {
    const versions = (await request('GET', `${path}/versions`)).versions;
    for (let i = 0; i < 2; i++) {
      assert.equal(await save(first, true), firstVersion);
      assert.equal(await save(full, true), fullVersion);
    }
    assert.deepEqual((await request('GET', `${path}/versions`)).versions, versions);
    // Tour and node changes can both branch from earlier saved states.
    await save(first, true);
    await request('PUT', `${path}/nodes/tour-child`, { description: 'Changed after Undo' });
    let current = (await request('GET', path)).map.version;
    let restored = await request('POST', `${path}/rollback`, { version: fullVersion, expectedVersion: current });
    assert.deepEqual(JSON.parse(restored.map.tour_stops), full);
    assert.equal(restored.nodes.find((node) => node.id === 'tour-child').description, '');
    restored = await request('POST', `${path}/rollback`, { version: baseline, expectedVersion: restored.map.version });
    assert.deepEqual(JSON.parse(restored.map.tour_stops), []);
    restored = await request('POST', `${path}/rollback`, { version: fullVersion, expectedVersion: restored.map.version });
    expectedStops = JSON.parse(restored.map.tour_stops);
    assert.deepEqual(expectedStops, full);
  });

  await t.test('missing targets retain identity through edits and restoration', async () => {
    const beforeDeletion = (await request('GET', path)).map.version;
    await request('DELETE', `${path}/nodes/tour-child`);
    assert.deepEqual(JSON.parse((await request('GET', path)).map.tour_stops), full);
    const edited = full.map((stop) => stop.id === 'branch' ? { ...stop, title: 'Keep this missing stop' } : stop);
    await save(edited);
    await save(first);
    await save(edited, true); // Undo removal can recreate a stop with a deleted target.
    const { map: current } = await request('GET', path);
    const restored = await request('POST', `${path}/rollback`, { version: beforeDeletion, expectedVersion: current.version });
    assert.ok(restored.nodes.some((node) => node.id === 'tour-child'));
    assert.deepEqual(JSON.parse(restored.map.tour_stops), full);
    assert.deepEqual([restored.nodes.find((node) => node.id === 'tour-child').x, restored.nodes.find((node) => node.id === 'tour-child').y], [400, 180]);
  });

  await t.test('restart retains tours, and project deletion cascades tour history', async () => {
    await stop();
    await start();
    assert.deepEqual(JSON.parse((await request('GET', path)).map.tour_stops), full);
    await request('DELETE', path);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tour_version_changes WHERE map_id = ?').get(map.id).count, 0);
  });
});
