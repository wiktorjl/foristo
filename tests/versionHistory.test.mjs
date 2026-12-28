import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { scryptSync } from 'node:crypto';
import { startApi } from './helpers/apiServer.mjs';


// Build the previous schema before loading the app, so startup really exercises
// migration of an existing graph rather than only creating fresh history tables.
function createLegacyDatabase(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      password_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE maps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', root_node_id TEXT, last_edited_node_id TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE nodes (id TEXT PRIMARY KEY, map_id TEXT NOT NULL, label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0,
      is_starred INTEGER NOT NULL DEFAULT 0, is_root INTEGER NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT 'default', detail_view_mode TEXT NOT NULL DEFAULT 'markdown',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      FOREIGN KEY (map_id) REFERENCES maps(id) ON DELETE CASCADE);
    CREATE TABLE edges (id TEXT PRIMARY KEY, map_id TEXT NOT NULL, source_node_id TEXT NOT NULL,
      target_node_id TEXT NOT NULL, created_at TEXT NOT NULL,
      FOREIGN KEY (map_id) REFERENCES maps(id) ON DELETE CASCADE,
      FOREIGN KEY (source_node_id) REFERENCES nodes(id) ON DELETE CASCADE,
      FOREIGN KEY (target_node_id) REFERENCES nodes(id) ON DELETE CASCADE);
  `);
  const timestamp = '2025-01-01T00:00:00.000Z';
  db.prepare('INSERT INTO users VALUES (?, ?, ?, 0, ?)').run('legacy-user', 'legacy-history',
    scryptSync('legacy-password', 'turbo_mindmap_salt_v1', 32).toString('hex'), timestamp);
  db.prepare('INSERT INTO maps VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'legacy-map', 'legacy-user', 'Existing graph', '', 'legacy-root', 'legacy-child', timestamp, timestamp);
  const insert = db.prepare('INSERT INTO nodes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run('legacy-root', 'legacy-map', 'Existing root', 'Root notes', 20, 30, 1, 1, 'indigo', 'markdown', timestamp, timestamp);
  insert.run('legacy-child', 'legacy-map', 'Existing child', 'Child notes', 420, -80, 0, 0, 'amber', 'raw', timestamp, timestamp);
  db.prepare('INSERT INTO edges VALUES (?, ?, ?, ?, ?)').run('legacy-edge', 'legacy-map', 'legacy-root', 'legacy-child', timestamp);
  db.close();
}

function content(graph) {
  return {
    nodes: graph.nodes.map(({ x, y, updated_at, map_title, content_revision, ...node }) => node).sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...graph.edges].sort((a, b) => a.id.localeCompare(b.id))
  };
}

test('durable graph version history, deltas, rollback, and migration', { timeout: 45_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-history-test-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  createLegacyDatabase(process.env.TURBO_DB_PATH);
  let server;
  let db;
  let baseURL;
  const start = async () => {
    server = await startApi();
    db = server.db;
    baseURL = server.origin;
  };
  const stop = async () => {
    await server?.close();
    server = null;
    db = null;
  };
  t.after(async () => {
    await stop();
    rmSync(temp, { recursive: true, force: true });
  });
  await start();
  const request = async (method, path, data, token = ownerToken, status = 200) => {
    const response = await fetch(`${baseURL}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {})
    });
    const body = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  };
  let ownerToken = '';
  ownerToken = (await request('POST', '/auth/signup', { username: 'history-owner', password: 'test-password' }, '', 201)).token;
  const outsiderToken = (await request('POST', '/auth/signup', { username: 'history-other', password: 'test-password' }, '', 201)).token;
  const legacyToken = (await request('POST', '/auth/login', { username: 'legacy-history', password: 'legacy-password' }, '')).token;
  const graph = (mapId) => request('GET', `/maps/${mapId}`);
  const head = async (mapId) => (await graph(mapId)).map.version;
  const mutation = async (mapId, method, suffix, data, status = 200) => {
    const before = await head(mapId);
    const result = await request(method, `/maps/${mapId}${suffix}`, data, ownerToken, status);
    assert.equal(await head(mapId), before + 1, `${method} ${suffix} must create exactly one atomic version`);
    return result;
  };
  const unchanged = async (mapId, method, suffix, data, status = 200) => {
    const before = await head(mapId);
    const result = await request(method, `/maps/${mapId}${suffix}`, data, ownerToken, status);
    assert.equal(await head(mapId), before, `${method} ${suffix} must leave the version unchanged`);
    return result;
  };
  const rollback = async (mapId, version) => {
    const expectedVersion = await head(mapId);
    const result = await request('POST', `/maps/${mapId}/rollback`, { version, expectedVersion });
    assert.equal(result.map.version, expectedVersion + 1);
    return result;
  };

  await t.test('existing and seeded maps start with an intact version 1', async () => {
    const legacy = await request('GET', '/maps/legacy-map', undefined, legacyToken);
    assert.equal(legacy.map.version, 1);
    assert.equal(legacy.nodes.length, 2);
    assert.equal(legacy.edges[0].id, 'legacy-edge');
    const history = await request('GET', '/maps/legacy-map/versions', undefined, legacyToken);
    assert.equal(history.version, 1);
    assert.deepEqual(history.versions.map((entry) => entry.version), [1]);
    assert.equal((await request('GET', '/maps')).maps[0].version, 1);
    const changed = await request('PUT', '/maps/legacy-map/nodes/legacy-child', { description: 'New notes' }, legacyToken);
    assert.equal(changed.map.version, 2);
    const restored = await request('POST', '/maps/legacy-map/rollback', { version: 1, expectedVersion: 2 }, legacyToken);
    assert.deepEqual(content(restored), content(legacy));
    assert.deepEqual([restored.nodes.find((node) => node.id === 'legacy-child').x,
      restored.nodes.find((node) => node.id === 'legacy-child').y], [420, -80]);
  });

  await t.test('view preferences stay outside content history and survive deletion and legacy restoration', async () => {
    const { map: preferenceMap } = await request('POST', '/maps', { title: 'View preferences' }, ownerToken, 201);
    const created = await request('POST', `/maps/${preferenceMap.id}/nodes`, { label: 'Notes', description: 'Existing notes', detail_view_mode: 'raw' }, ownerToken, 201);
    const nodeId = created.node.id;
    const nodePath = `/maps/${preferenceMap.id}/nodes/${nodeId}`;
    const target = created.map.version;
    const initialHistory = await request('GET', `/maps/${preferenceMap.id}/versions`);
    const preference = await request('PUT', nodePath, { detail_view_mode: 'markdown' });
    assert.equal(preference.map.version, target);
    assert.deepEqual(await request('GET', `/maps/${preferenceMap.id}/versions`), initialHistory);
    await request('PUT', nodePath, { label: 'Revised notes' });
    for (const change of db.prepare('SELECT before_data, after_data FROM version_changes WHERE map_id = ?').all(preferenceMap.id)) {
      for (const value of Object.values(change)) if (value) assert.equal(Object.hasOwn(JSON.parse(value), 'detail_view_mode'), false);
    }
    // A legacy delta's preference is ignored when a newer preference is known.
    db.prepare("UPDATE version_changes SET before_data = json_set(before_data, '$.detail_view_mode', 'raw') WHERE map_id = ? AND version = ? AND entity_id = ?")
      .run(preferenceMap.id, target + 1, nodeId);
    let restored = await rollback(preferenceMap.id, target);
    assert.equal(restored.nodes.find((n) => n.id === nodeId).detail_view_mode, 'markdown');
    await request('DELETE', nodePath);
    restored = await rollback(preferenceMap.id, target);
    assert.equal(restored.nodes.find((n) => n.id === nodeId).detail_view_mode, 'markdown', 'deleted nodes retain their latest preference outside content history');
    await request('DELETE', nodePath);
    db.prepare('DELETE FROM node_view_preferences WHERE map_id = ? AND node_id = ?').run(preferenceMap.id, nodeId);
    restored = await rollback(preferenceMap.id, target);
    assert.equal(restored.nodes.find((n) => n.id === nodeId).detail_view_mode, 'raw', 'legacy snapshots supply a fallback for previously deleted pre-migration nodes');
  });

  await t.test('coalesced edits invalidate a stale restore even when the version number repeats', async () => {
    const { map } = await request('POST', '/maps', { title: 'Coalesced' }, ownerToken, 201);
    const path = `/maps/${map.id}`;
    const edit = (label) => request('PUT', path + '/nodes/' + map.root_node_id, { label, editingGroup: 'same-group' });
    const first = await edit('a');
    const second = await edit('ab');
    assert.equal(first.map.version, second.map.version);
    assert.ok(second.map.revision > first.map.revision);
    const body = { version: 1, expectedVersion: first.map.version, expectedRevision: first.map.revision };
    await request('POST', path + '/rollback', body, ownerToken, 409);
    assert.equal((await graph(map.id)).nodes[0].label, 'ab');
    await request('POST', path + '/rollback', { ...body, expectedRevision: second.map.revision });
  });

  await t.test('repeating a create or delete never rewrites newer content or adds a history entry', async () => {
    const { map } = await request('POST', '/maps', { title: 'Retries' }, ownerToken, 201);
    const path = `/maps/${map.id}/nodes`;
    const payload = { id: 'retry-node', edgeId: 'retry-edge', parentNodeId: map.root_node_id, label: 'Draft' };
    const first = await request('POST', path, payload, ownerToken, 201);
    const repeated = await request('POST', path, payload, ownerToken, 201);
    assert.equal(repeated.map.revision, first.map.revision);
    assert.equal(repeated.node.content_revision, first.node.content_revision);
    const edited = await request('PUT', path + '/retry-node', { label: 'Updated' });
    await request('POST', path, payload, ownerToken, 409);
    const current = await graph(map.id);
    assert.equal(current.nodes.find((node) => node.id === payload.id).label, 'Updated');
    assert.equal(current.map.revision, edited.map.revision);
    const deleted = await request('DELETE', path + '/retry-node');
    const retry = await request('DELETE', path + '/retry-node');
    assert.equal(retry.map.revision, deleted.map.revision);
    await request('DELETE', path + '/retry-node', undefined, outsiderToken, 404);
  });

  let map;
  let a;
  let b;
  let c;
  let edgeA;
  let original;
  let originalVersion;
  let rewired;
  let rewiredVersion;
  await t.test('node and edge mutations advance one version and store only affected rows', async () => {
    ({ map } = await request('POST', '/maps', { title: 'History project' }, ownerToken, 201));
    assert.equal(map.version, 1);
    const created = await mutation(map.id, 'POST', '/nodes', {
      id: 'history-a', label: 'A', description: 'Original notes', x: 300, y: 20,
      parentNodeId: map.root_node_id, edgeId: 'history-root-a'
    }, 201);
    a = created.node;
    edgeA = created.edge;
    b = (await mutation(map.id, 'POST', '/nodes', {
      id: 'history-b', label: 'B', parentNodeId: map.root_node_id, edgeId: 'history-root-b'
    }, 201)).node;
    c = (await mutation(map.id, 'POST', '/nodes', { id: 'history-c', label: 'C' }, 201)).node;
    await mutation(map.id, 'POST', '/edges', { id: 'history-a-c', source_node_id: a.id, target_node_id: c.id }, 201);
    await mutation(map.id, 'PUT', `/nodes/${a.id}`, {
      label: 'A revised', description: 'Revised **notes**', is_starred: true, color: 'rose', detail_view_mode: 'raw', x: 450, y: 70
    });
    const changes = db.prepare('SELECT * FROM version_changes WHERE map_id = ? AND version = ?').all(map.id, await head(map.id));
    assert.equal(changes.length, 1, 'a single-node edit must not copy the graph');
    assert.equal(changes[0].entity_type, 'node');
    for (const column of ['before_data', 'after_data']) {
      const stored = JSON.parse(changes[0][column]);
      assert.equal(Object.hasOwn(stored, 'x'), false);
      assert.equal(Object.hasOwn(stored, 'y'), false);
      assert.equal(Object.hasOwn(stored, 'updated_at'), false);
    }
    original = await graph(map.id);
    originalVersion = original.map.version;
  });

  await t.test('positions, identical writes, duplicate edges, and rejected writes do not add versions', async () => {
    const aNow = original.nodes.find((node) => node.id === a.id);
    await unchanged(map.id, 'PUT', `/nodes/${a.id}`, { x: 930, y: -240 });
    await unchanged(map.id, 'PUT', '/nodes-batch', { nodes: [{ id: b.id, x: -550, y: 180 }] });
    await unchanged(map.id, 'PUT', `/nodes/${a.id}`, {
      label: aNow.label, description: aNow.description, is_starred: aNow.is_starred,
      color: aNow.color, detail_view_mode: aNow.detail_view_mode
    });
    await unchanged(map.id, 'PUT', `/nodes/${a.id}`, { markEdited: false });
    await unchanged(map.id, 'POST', '/nodes', {
      id: a.id, label: aNow.label, description: aNow.description, is_starred: aNow.is_starred,
      color: aNow.color, detail_view_mode: aNow.detail_view_mode, x: 930, y: -240,
      parentNodeId: map.root_node_id, edgeId: edgeA.id
    }, 201);
    await unchanged(map.id, 'POST', '/edges', { source_node_id: map.root_node_id, target_node_id: a.id });
    await unchanged(map.id, 'DELETE', '/edges/not-present');
    await unchanged(map.id, 'DELETE', `/nodes/${map.root_node_id}`, undefined, 400);
    await unchanged(map.id, 'PUT', `/nodes/${a.id}`, { label: 'x'.repeat(513) }, 400);
    await unchanged(map.id, 'POST', '/edges', { source_node_id: a.id, target_node_id: 'missing-node' }, 404);
    const otherMap = (await request('POST', '/maps', { title: 'Collision map' }, ownerToken, 201)).map;
    await unchanged(otherMap.id, 'POST', '/nodes', { id: a.id, label: 'Claimed' }, 409);
    await unchanged(otherMap.id, 'POST', '/nodes', {
      id: 'failed-atomic-node', label: 'Must be rolled back', parentNodeId: otherMap.root_node_id, edgeId: edgeA.id
    }, 409);
    assert.equal((await graph(otherMap.id)).nodes.some((node) => node.id === 'failed-atomic-node'), false);
    assert.equal(await head(map.id), originalVersion);
  });

  await t.test('edge rewiring and parent replacement roll back atomically with full relationships', async () => {
    await mutation(map.id, 'POST', '/edges', { id: edgeA.id, source_node_id: b.id, target_node_id: a.id }, 201);
    rewired = await graph(map.id);
    rewiredVersion = rewired.map.version;
    assert.equal(rewired.edges.find((edge) => edge.id === edgeA.id).source_node_id, b.id);
    await mutation(map.id, 'DELETE', '/edges/history-a-c');
    assert.equal((await graph(map.id)).edges.some((edge) => edge.id === 'history-a-c'), false);
    assert.deepEqual(content(await rollback(map.id, rewiredVersion)), content(rewired));
    await mutation(map.id, 'POST', '/edges', {
      id: 'history-c-b', source_node_id: c.id, target_node_id: b.id, replaceExistingParent: true
    }, 201);
    const replaced = await graph(map.id);
    assert.equal(replaced.edges.find((edge) => edge.source_node_id === map.root_node_id && edge.target_node_id === b.id).kind, 'cross_link');
    assert.equal(replaced.edges.find((edge) => edge.source_node_id === b.id && edge.target_node_id === a.id).kind, 'hierarchy');
    await unchanged(map.id, 'POST', '/edges', {
      id: 'history-c-b', source_node_id: c.id, target_node_id: b.id, replaceExistingParent: true
    }, 201);
    const restored = await rollback(map.id, originalVersion);
    assert.deepEqual(content(restored), content(original));
    assert.deepEqual([restored.nodes.find((node) => node.id === a.id).x, restored.nodes.find((node) => node.id === a.id).y], [930, -240]);
    assert.deepEqual([restored.nodes.find((node) => node.id === b.id).x, restored.nodes.find((node) => node.id === b.id).y], [-550, 180]);
    const restoredRewire = await rollback(map.id, rewiredVersion);
    assert.deepEqual(content(restoredRewire), content(rewired), 'newer versions remain restorable after a rollback');
  });

  await t.test('deleting and restoring nodes keeps incident edges and their latest positions', async () => {
    await rollback(map.id, originalVersion);
    await unchanged(map.id, 'PUT', `/nodes/${a.id}`, { x: 1200, y: 675 });
    const beforeDeletion = await graph(map.id);
    await mutation(map.id, 'DELETE', `/nodes/${a.id}`);
    const deleted = await graph(map.id);
    assert.equal(deleted.nodes.some((node) => node.id === a.id), false);
    assert.equal(deleted.edges.some((edge) => edge.source_node_id === a.id || edge.target_node_id === a.id), false);
    const restored = await rollback(map.id, beforeDeletion.map.version);
    assert.deepEqual(content(restored), content(beforeDeletion));
    const restoredA = restored.nodes.find((node) => node.id === a.id);
    assert.deepEqual([restoredA.x, restoredA.y], [1200, 675]);
    assert.ok(restored.nodes.some((node) => node.id === restored.map.last_edited_node_id));

    await unchanged(map.id, 'PUT', `/nodes/${map.root_node_id}`, { x: -35, y: 99 });
    const baseline = await rollback(map.id, 1);
    assert.deepEqual(baseline.nodes.map((node) => node.id), [map.root_node_id]);
    assert.equal(baseline.edges.length, 0);
    assert.deepEqual([baseline.nodes[0].x, baseline.nodes[0].y], [-35, 99]);
    const back = await rollback(map.id, beforeDeletion.map.version);
    assert.deepEqual(content(back), content(beforeDeletion));
    assert.deepEqual([back.nodes.find((node) => node.id === a.id).x, back.nodes.find((node) => node.id === a.id).y], [1200, 675]);
  });

  await t.test('history is paginated, monotonic, ownership checked, and rejects stale restores', async () => {
    const current = await head(map.id);
    let before;
    const versions = [];
    do {
      const page = await request('GET', `/maps/${map.id}/versions?limit=2${before ? `&before=${before}` : ''}`);
      assert.equal(page.version, current);
      assert.ok(page.versions.length <= 2);
      for (const version of page.versions) {
        assert.equal(typeof version.summary, 'string');
        assert.ok(!Number.isNaN(Date.parse(version.created_at)));
      }
      versions.push(...page.versions.map((entry) => entry.version));
      before = page.nextBefore;
    } while (before);
    assert.deepEqual(versions, Array.from({ length: current }, (_, index) => current - index));
    await request('GET', `/maps/${map.id}/versions`, undefined, outsiderToken, 404);
    await request('POST', `/maps/${map.id}/rollback`, { version: 1, expectedVersion: current }, outsiderToken, 404);
    await request('GET', `/maps/${map.id}/versions`, undefined, '', 401);
    for (const version of [0, -1, 1.5, current + 1]) {
      await request('POST', `/maps/${map.id}/rollback`, { version, expectedVersion: current }, ownerToken,
        version === current + 1 ? 404 : 400);
    }
    await request('POST', `/maps/${map.id}/rollback`, { version: 1, expectedVersion: current - 1 }, ownerToken, 409);
    assert.equal(await head(map.id), current);
  });

  await t.test('rollback cannot overwrite ids reused by another project, and failure is atomic', async () => {
    await rollback(map.id, 1);
    const empty = await graph(map.id);
    const other = (await request('POST', '/maps', { title: 'Reused id' }, ownerToken, 201)).map;
    await mutation(other.id, 'POST', '/nodes', { id: a.id, label: 'Belongs to the other project' }, 201);
    const historyBefore = await request('GET', `/maps/${map.id}/versions`);
    await request('POST', `/maps/${map.id}/rollback`, { version: originalVersion, expectedVersion: empty.map.version }, ownerToken, 409);
    assert.deepEqual(await graph(map.id), empty);
    assert.deepEqual(await request('GET', `/maps/${map.id}/versions`), historyBefore);
    assert.equal((await graph(other.id)).nodes.find((node) => node.id === a.id).label, 'Belongs to the other project');
    await request('DELETE', `/maps/${other.id}`);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM map_versions WHERE map_id = ?').get(other.id).count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM version_changes WHERE map_id = ?').get(other.id).count, 0);
    await rollback(map.id, originalVersion);
  });

  let undoMap;
  let undoneGraph;
  await t.test('Undo and Redo revisit saved versions and new edits preserve both branches', async () => {
    const initial = await request('POST', '/maps', { title: 'Undo versions' }, ownerToken, 201);
    undoMap = initial.map;
    const path = `/maps/${undoMap.id}`;
    const snapshots = [initial];
    const created = await request('POST', `${path}/nodes`, { label: 'Saved idea', parentNodeId: undoMap.root_node_id }, ownerToken, 201);
    const node = created.node;
    const edge = created.edge;
    snapshots.push(await graph(undoMap.id));
    await request('PUT', `${path}/nodes/${undoMap.root_node_id}`, { label: 'Renamed root' });
    snapshots.push(await graph(undoMap.id));
    await request('PUT', `${path}/nodes/${node.id}`, { is_starred: true });
    snapshots.push(await graph(undoMap.id));
    await request('DELETE', `${path}/edges/${edge.id}`);
    snapshots.push(await graph(undoMap.id));
    await request('DELETE', `${path}/nodes/${node.id}`);
    snapshots.push(await graph(undoMap.id));
    const changes = db.prepare('SELECT * FROM version_changes WHERE map_id = ? ORDER BY id').all(undoMap.id);
    let revision = snapshots.at(-1).map.revision;
    const move = async (method, suffix, data, target, status = 200) => {
      const result = await request(method, path + suffix, { ...data, reuseVersion: true }, ownerToken, status);
      assert.equal(result.map.version, target, `${method} ${suffix} revisits v${target}`);
      assert.equal(result.map.revision, ++revision);
      assert.deepEqual(content(await graph(undoMap.id)), content(snapshots[target - 1]));
    };
    for (let cycle = 0; cycle < 3; cycle++) {
      await move('POST', '/nodes', { ...node, is_starred: true }, 5, 201);
      await move('POST', '/edges', edge, 4, 201);
      await move('PUT', `/nodes/${node.id}`, { is_starred: false }, 3);
      await move('PUT', `/nodes/${undoMap.root_node_id}`, { label: initial.nodes[0].label }, 2);
      await move('DELETE', `/nodes/${node.id}`, {}, 1);
      await move('POST', '/nodes', { ...node, parentNodeId: undoMap.root_node_id, edgeId: edge.id, edgeCreatedAt: edge.created_at }, 2, 201);
      await move('PUT', `/nodes/${undoMap.root_node_id}`, { label: 'Renamed root' }, 3);
      await move('PUT', `/nodes/${node.id}`, { is_starred: true }, 4);
      await move('DELETE', `/edges/${edge.id}`, {}, 5);
      await move('DELETE', `/nodes/${node.id}`, {}, 6);
    }
    assert.deepEqual(db.prepare('SELECT * FROM version_changes WHERE map_id = ? ORDER BY id').all(undoMap.id), changes);
    assert.deepEqual((await request('GET', `${path}/versions`)).versions.map((entry) => entry.version), [6, 5, 4, 3, 2, 1]);
    await move('POST', '/nodes', { ...node, is_starred: true }, 5, 201);
    const branched = await request('PUT', `${path}/nodes/${undoMap.root_node_id}`, { description: 'New branch after Undo' });
    assert.equal(branched.map.version, 7, 'new versions never overwrite the redo branch');
    const branch = await graph(undoMap.id);
    const back = await request('PUT', `${path}/nodes/${undoMap.root_node_id}`, {
      description: initial.nodes[0].description, reuseVersion: true
    });
    assert.equal(back.map.version, 5);
    const history = await request('GET', `${path}/versions`);
    assert.equal(history.version, 5);
    assert.deepEqual(history.versions.map((entry) => entry.version), [7, 6, 5, 4, 3, 2, 1], 'newer saved versions remain visible after Undo');
    const restoredOtherBranch = await request('POST', `${path}/rollback`, { version: 6, expectedVersion: 5 });
    assert.equal(restoredOtherBranch.map.version, 8);
    assert.deepEqual(content(restoredOtherBranch), content(snapshots[5]));
    const restoredBranch = await request('POST', `${path}/rollback`, { version: 7, expectedVersion: 8 });
    assert.equal(restoredBranch.map.version, 9);
    assert.deepEqual(content(restoredBranch), content(branch));
    const undone = await request('PUT', `${path}/nodes/${undoMap.root_node_id}`, {
      description: initial.nodes[0].description, reuseVersion: true
    });
    assert.equal(undone.map.version, 5);
    undoneGraph = await graph(undoMap.id);
  });

  await t.test('restores far back in a long history match the saved versions', async () => {
    const { map: long } = await request('POST', '/maps', { title: 'Long history' }, ownerToken, 201);
    await mutation(long.id, 'POST', '/nodes', { id: 'long-a', label: 'A', description: 'First notes',
      parentNodeId: long.root_node_id, edgeId: 'long-root-a' }, 201);
    const early = await graph(long.id);
    const saved = [];
    for (let i = 0; i < 12; i++) {
      await mutation(long.id, 'PUT', '/nodes/long-a', { label: `A ${i}`, description: `Notes ${i}` });
      if (i === 5) saved.push(await graph(long.id));
    }
    await mutation(long.id, 'POST', '/nodes', { id: 'long-b', label: 'B', parentNodeId: 'long-a', edgeId: 'long-a-b' }, 201);
    await mutation(long.id, 'POST', '/edges', { id: 'long-link', source_node_id: long.root_node_id, target_node_id: 'long-b' }, 201);
    await mutation(long.id, 'DELETE', '/edges/long-link');
    const late = await graph(long.id);
    // Each target sits nearer the oldest checkpoint or the present; both routes
    // must rebuild exactly the saved content.
    for (const target of [early, ...saved, late]) {
      assert.deepEqual(content(await rollback(long.id, target.map.version)), content(target), `version ${target.map.version}`);
    }
  });

  await t.test('versions and rollback survive closing and reopening the database', async () => {
    const saved = await graph(map.id);
    const savedHistory = await request('GET', `/maps/${map.id}/versions`);
    await stop();
    await start();
    assert.deepEqual(await graph(map.id), saved);
    assert.deepEqual(await request('GET', `/maps/${map.id}/versions`), savedHistory);
    assert.deepEqual(await graph(undoMap.id), undoneGraph, 'restart preserves a head below the newest saved version');
    const branchRestore = await request('POST', `/maps/${undoMap.id}/rollback`, { version: 1, expectedVersion: 5 });
    assert.equal(branchRestore.map.version, 10);
    assert.equal(branchRestore.nodes.length, 1);
    const restored = await rollback(map.id, originalVersion);
    assert.deepEqual(content(restored), content(original));
    assert.deepEqual([restored.nodes.find((node) => node.id === a.id).x, restored.nodes.find((node) => node.id === a.id).y], [1200, 675]);
    assert.equal((await request('GET', '/maps/legacy-map', undefined, legacyToken)).map.version, 3,
      'startup must not create another baseline or modify migrated history');
  });
});
