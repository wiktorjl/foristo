import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { scryptSync } from 'node:crypto';
import { migrateHierarchy, validateHierarchy, childrenEdges, forestRoots, descendants } from '../shared/hierarchy.mjs';
import { startApi } from './helpers/apiServer.mjs';

const timestamp = '2025-01-01T00:00:00.000Z';
const oldEdge = (id, source, target) => ({ id, map_id: 'legacy', source_node_id: source, target_node_id: target, created_at: timestamp });

function legacyDatabase(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      password_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE maps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', root_node_id TEXT, last_edited_node_id TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE nodes (id TEXT PRIMARY KEY, map_id TEXT NOT NULL, label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0,
      is_starred INTEGER NOT NULL DEFAULT 0, is_root INTEGER NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT 'default', detail_view_mode TEXT NOT NULL DEFAULT 'markdown',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE edges (id TEXT PRIMARY KEY, map_id TEXT NOT NULL, source_node_id TEXT NOT NULL,
      target_node_id TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE map_versions (map_id TEXT NOT NULL, version INTEGER NOT NULL, summary TEXT NOT NULL,
      created_at TEXT NOT NULL, restored_from_version INTEGER, PRIMARY KEY(map_id, version));
    CREATE TABLE version_changes (id INTEGER PRIMARY KEY, map_id TEXT NOT NULL, version INTEGER NOT NULL,
      entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, before_data TEXT, after_data TEXT);
    CREATE TABLE version_context (singleton INTEGER PRIMARY KEY, map_id TEXT NOT NULL, version INTEGER NOT NULL);
    CREATE TRIGGER version_edge_update AFTER UPDATE ON edges
      WHEN EXISTS (SELECT 1 FROM version_context WHERE map_id = NEW.map_id)
      BEGIN SELECT 1; END;
  `);
  db.prepare('INSERT INTO users VALUES (?, ?, ?, 0, ?)').run('legacy-user', 'legacy-owner',
    scryptSync('test-password', 'turbo_mindmap_salt_v1', 32).toString('hex'), timestamp);
  db.prepare('INSERT INTO maps VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2)').run('legacy', 'legacy-user', 'Legacy graph', '', 'r', 'a', timestamp, timestamp);
  const insert = db.prepare(`INSERT INTO nodes (id, map_id, label, is_root, x, y, created_at, updated_at) VALUES (?, 'legacy', ?, ?, ?, ?, ?, ?)`);
  for (const [i, id] of ['r', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'isolated'].entries()) {
    insert.run(id, id, id === 'r' ? 1 : 0, 100 + i * 175, i * -80, timestamp, timestamp);
  }
  const edges = [oldEdge('01', 'r', 'a'), oldEdge('02', 'r', 'b'), oldEdge('03', 'a', 'c'),
    oldEdge('04', 'b', 'c'), oldEdge('05', 'c', 'r'), oldEdge('06', 'd', 'e'), oldEdge('07', 'f', 'g'), oldEdge('08', 'g', 'f')];
  const insertEdge = db.prepare('INSERT INTO edges VALUES (?, ?, ?, ?, ?)');
  for (const edge of edges) insertEdge.run(...Object.values(edge));
  for (const version of [1, 2]) db.prepare('INSERT INTO map_versions VALUES (?, ?, ?, ?, NULL)').run('legacy', version, 'Old version', timestamp);
  const deleted = oldEdge('09', 'b', 'a');
  const originalDelta = JSON.stringify(deleted);
  db.prepare("INSERT INTO version_changes (map_id, version, entity_type, entity_id, before_data, after_data) VALUES ('legacy', 2, 'edge', '09', ?, NULL)")
    .run(originalDelta);
  const nodes = db.prepare('SELECT * FROM nodes ORDER BY created_at, id').all().map((node) => ({ ...node, asset_ids: [], images: [], emphasis: 'default', icon: 'none', attachment_labels: {}, task: null, style: {}, groups: [], width: 0, height: 0, content_revision: 0 }));
  // This legacy version differs only by an added edge. Reversing the addition
  // leaves no old edge record to signal that the remaining graph needs migration.
  db.prepare('INSERT INTO maps VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2)').run('legacy-addition', 'legacy-user', 'Added legacy edge', '', 'x', 'z', timestamp, timestamp);
  for (const id of ['x', 'y', 'z']) db.prepare(`INSERT INTO nodes (id, map_id, label, is_root, created_at, updated_at)
    VALUES (?, 'legacy-addition', ?, ?, ?, ?)`).run(id, id, id === 'x' ? 1 : 0, timestamp, timestamp);
  for (const [id, source, target] of [['xy', 'x', 'y'], ['yz', 'y', 'z'], ['xz', 'x', 'z']]) {
    insertEdge.run(id, 'legacy-addition', source, target, timestamp);
  }
  for (const version of [1, 2]) db.prepare('INSERT INTO map_versions VALUES (?, ?, ?, ?, NULL)').run('legacy-addition', version, 'Old version', timestamp);
  db.prepare(`INSERT INTO version_changes (map_id, version, entity_type, entity_id, before_data, after_data)
    VALUES ('legacy-addition', 2, 'edge', 'xz', NULL, ?)`).run(JSON.stringify({ ...oldEdge('xz', 'x', 'z'), map_id: 'legacy-addition' }));
  db.close();
  return { nodes, edges: edges.map((edge) => ({ ...edge, label: '' })), deleted: { ...deleted, label: '' }, originalDelta };
}

const content = (graph) => ({
  nodes: graph.nodes.map(({ updated_at, content_revision, ...node }) => node).sort((a, b) => a.id.localeCompare(b.id)),
  edges: graph.edges.slice().sort((a, b) => a.id.localeCompare(b.id))
});

test('hierarchy API migration, structural changes, ownership and atomic history restoration', { timeout: 45_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-hierarchy-api-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_SEED_DEMO = '0';
  const legacy = legacyDatabase(process.env.TURBO_DB_PATH);
  let server;
  let db;
  let base;
  const start = async () => {
    server = await startApi();
    db = server.db;
    base = `${server.origin}/api`;
  };
  const stop = async () => {
    await server?.close();
    server = null;
    db = null;
  };
  t.after(async () => { await stop(); rmSync(temp, { recursive: true, force: true }); });
  await start();
  let token;
  const request = async (method, path, data, status = 200, auth = token) => {
    const response = await fetch(`${base}${path}`, { method,
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  };
  token = (await request('POST', '/auth/login', { username: 'legacy-owner', password: 'test-password' })).token;
  const graph = () => request('GET', '/maps/legacy');
  const reject = async (method, suffix, payload, status = 400, auth = token) => {
    const before = await graph();
    const count = db.prepare('SELECT COUNT(*) AS n FROM version_changes').get().n;
    await request(method, `/maps/legacy${suffix}`, payload, status, auth);
    assert.deepEqual(await graph(), before, 'rejected writes must leave graph and map metadata untouched');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM version_changes').get().n, count);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM version_context').get().n, 0);
  };

  await t.test('startup/restart preserve every original entity and position and leave old versions untouched', async () => {
    const first = await graph();
    assert.deepEqual(first.nodes, legacy.nodes);
    assert.deepEqual(first.edges, migrateHierarchy(legacy.nodes, legacy.edges, 'r'));
    assert.equal(first.map.version, 2);
    assert.equal(db.prepare("SELECT before_data FROM version_changes WHERE entity_id = '09'").get().before_data, legacy.originalDelta);
    const roots = forestRoots(first.nodes, first.edges, 'r');
    assert.equal(new Set(roots.flatMap((node) => descendants(first.edges, node.id))).size, first.nodes.length);
    await stop();
    await start();
    assert.deepEqual(await graph(), first);
  });

  await t.test('legacy versions restore additively with all cross-links and current node positions', async () => {
    const added = await request('GET', '/maps/legacy-addition');
    assert.equal(added.edges.find((edge) => edge.id === 'xz').kind, 'hierarchy');
    assert.equal(added.edges.find((edge) => edge.id === 'yz').kind, 'cross_link');
    const removedAddition = await request('POST', '/maps/legacy-addition/rollback', { version: 1, expectedVersion: 2 });
    assert.equal(removedAddition.edges.find((edge) => edge.id === 'yz').kind, 'hierarchy');
    assert.equal(removedAddition.edges.some((edge) => edge.id === 'xz'), false);
    const restored = await request('POST', '/maps/legacy/rollback', { version: 1, expectedVersion: 2 });
    assert.equal(restored.map.version, 3);
    assert.deepEqual(restored.edges, migrateHierarchy(legacy.nodes, [...legacy.edges, legacy.deleted], 'r'));
    assert.deepEqual(restored.nodes.map(({ updated_at, content_revision, ...node }) => node), legacy.nodes.map(({ updated_at, content_revision, ...node }) => node));
    assert.equal(db.prepare("SELECT before_data FROM version_changes WHERE entity_id = '09' AND version = 2").get().before_data, legacy.originalDelta);
    const back = await request('POST', '/maps/legacy/rollback', { version: 2, expectedVersion: 3 });
    assert.deepEqual(content(back), content({ nodes: legacy.nodes, edges: migrateHierarchy(legacy.nodes, legacy.edges, 'r') }));
  });

  await t.test('invalid parents, cycles, root parenting, kinds and order fail without partial content or history', async () => {
    for (const payload of [
      { id: 'invalid', source_node_id: 'b', target_node_id: 'a', kind: 'hierarchy' },
      { id: 'invalid', source_node_id: 'c', target_node_id: 'a', kind: 'hierarchy', replaceExistingParent: true },
      { id: 'invalid', source_node_id: 'c', target_node_id: 'r', kind: 'hierarchy' },
      { id: 'invalid', source_node_id: 'a', target_node_id: 'a', kind: 'hierarchy' },
      { id: 'invalid', source_node_id: 'a', target_node_id: 'b', kind: 'unknown' },
      { id: 'invalid', source_node_id: 'a', target_node_id: 'b', kind: null },
      { id: 'invalid', source_node_id: 'a', target_node_id: 'b', replaceExistingParent: 'true' },
      { id: 'invalid', source_node_id: 'a', target_node_id: 'b', kind: 'hierarchy', sort_order: -1 },
      { id: 'invalid', source_node_id: 'a', target_node_id: 'b', kind: 'hierarchy', sort_order: 0.5 },
      { id: 'invalid', source_node_id: 'a', target_node_id: 'b', kind: 'cross_link', sort_order: 1 }
    ]) await reject('POST', '/edges', payload);
    await reject('POST', '/nodes', { id: 'failed-node', parentNodeId: 'missing' }, 404);
    await reject('POST', '/nodes', { id: 'failed-node', restoreEdges: [
      { id: 'first-restore', source_node_id: 'a', target_node_id: 'failed-node', kind: 'hierarchy', sort_order: 0 },
      { id: 'bad-restore', source_node_id: 'failed-node', target_node_id: 'r', kind: 'hierarchy', sort_order: 0 }
    ] });
  });

  await t.test('auth, map ownership, endpoint membership and id collisions cannot leak or mutate another map', async () => {
    const outsider = (await request('POST', '/auth/signup', { username: 'hierarchy-other', password: 'test-password' }, 201, '')).token;
    await reject('POST', '/edges', { source_node_id: 'a', target_node_id: 'b' }, 401, '');
    await reject('POST', '/edges', { source_node_id: 'a', target_node_id: 'b' }, 404, outsider);
    await reject('POST', '/nodes', { id: 'forbidden' }, 404, outsider);
    await reject('DELETE', '/edges/01', undefined, 404, outsider);
    await reject('POST', '/rollback', { version: 1, expectedVersion: (await graph()).map.version }, 404, outsider);
    const other = (await request('POST', '/maps', { title: 'Other map' }, 201)).map;
    const otherNode = (await request('POST', `/maps/${other.id}/nodes`, { parentNodeId: other.root_node_id }, 201));
    await reject('POST', '/edges', { id: 'invalid', source_node_id: 'a', target_node_id: otherNode.node.id }, 404);
    await reject('POST', '/nodes', { id: 'failed-node', parentNodeId: other.root_node_id }, 404);
    await reject('POST', '/edges', { id: otherNode.edge.id, source_node_id: 'a', target_node_id: 'b' }, 409);
    await reject('POST', '/nodes', { id: otherNode.node.id }, 409);
    await reject('POST', '/nodes', { id: 'failed-node', restoreEdges: [{ ...otherNode.edge, source_node_id: 'a', target_node_id: 'failed-node' }] }, 409);
    assert.equal((await request('GET', `/maps/${other.id}`)).edges[0].source_node_id, other.root_node_id);
  });

  await t.test('child insertion, reordering, reparenting and retries preserve edge fields in one atomic history revision', async () => {
    const before = await graph();
    const inserted = await request('POST', '/maps/legacy/nodes', {
      id: 'new-sibling', parentNodeId: 'r', edgeId: 'r-new', sort_order: 1
    }, 201);
    assert.equal(inserted.map.version, before.map.version + 1);
    assert.deepEqual(childrenEdges(inserted.edges, 'r').map((edge) => edge.target_node_id), ['a', 'new-sibling', 'b']);
    const repeat = await request('POST', '/maps/legacy/nodes', {
      id: 'new-sibling', parentNodeId: 'r', edgeId: 'r-new', sort_order: 1
    }, 201);
    assert.equal(repeat.map.version, inserted.map.version);
    const moved = await request('POST', '/maps/legacy/edges', { id: '02', source_node_id: 'r', target_node_id: 'b', kind: 'hierarchy', sort_order: 0 }, 201);
    assert.deepEqual(childrenEdges(moved.edges, 'r').map((edge) => edge.target_node_id), ['b', 'a', 'new-sibling']);
    const deltas = db.prepare("SELECT before_data, after_data FROM version_changes WHERE map_id = 'legacy' AND version = ? AND entity_type = 'edge'").all(moved.map.version);
    assert.ok(deltas.length > 1);
    assert.ok(deltas.every((delta) => JSON.parse(delta.after_data).kind === 'hierarchy' && Number.isInteger(JSON.parse(delta.after_data).sort_order)));
    const movedGraph = await graph();
    const reparent = { id: 'new-parent', source_node_id: 'd', target_node_id: 'a', kind: 'hierarchy', replaceExistingParent: true, sort_order: 0 };
    const changed = await request('POST', '/maps/legacy/edges', reparent, 201);
    assert.equal(changed.map.version, moved.map.version + 1);
    assert.equal(changed.edges.find((edge) => edge.id === '01').kind, 'cross_link', 'old parent connection is retained');
    assert.equal(changed.edges.find((edge) => edge.id === '04').kind, 'cross_link', 'other cross-links survive reparent');
    assert.equal((await request('POST', '/maps/legacy/edges', reparent, 201)).map.version, changed.map.version);
    const restored = await request('POST', '/maps/legacy/rollback', { version: moved.map.version, expectedVersion: changed.map.version });
    assert.deepEqual(content(restored), content(movedGraph));
    const newer = await request('POST', '/maps/legacy/rollback', { version: changed.map.version, expectedVersion: restored.map.version });
    assert.deepEqual(newer.edges, changed.edges);
    assert.doesNotThrow(() => validateHierarchy(newer.nodes, newer.edges, 'r'));
    const cross = await request('POST', '/maps/legacy/edges', { id: 'cross-back', source_node_id: 'c', target_node_id: 'd', kind: 'cross_link' }, 201);
    assert.equal(cross.edge.kind, 'cross_link');
    assert.equal(cross.edge.sort_order, null);
  });

  await t.test('deletion and undo-style restoration retain order and every incident cross-link atomically', async () => {
    // Reverse creation order so a timestamp-ordered restore cannot accidentally
    // pass by appending the children in their original creation sequence.
    for (const id of ['child-1', 'child-2', 'child-3']) {
      await request('POST', '/maps/legacy/nodes', { id, parentNodeId: 'a', edgeId: `a-${id}` }, 201);
      await request('POST', '/maps/legacy/edges', { id: `a-${id}`, source_node_id: 'a', target_node_id: id, kind: 'hierarchy', sort_order: 0 }, 201);
    }
    await request('POST', '/maps/legacy/edges', { id: 'legacy-self', source_node_id: 'a', target_node_id: 'a', kind: 'cross_link' }, 201);
    const before = await graph();
    const node = before.nodes.find((node) => node.id === 'a');
    const restoreEdges = before.edges.filter((edge) => edge.source_node_id === 'a' || edge.target_node_id === 'a');
    await request('DELETE', '/maps/legacy/nodes/a');
    const restored = await request('POST', '/maps/legacy/nodes', { ...node, restoreEdges }, 201);
    assert.equal(restored.map.version, before.map.version + 2);
    assert.deepEqual(content(await graph()), content(before));
    const repeated = await request('POST', '/maps/legacy/nodes', { ...node, restoreEdges }, 201);
    assert.equal(repeated.map.version, restored.map.version);
  });

  await t.test('a repeated create is recognized after its idea was edited, moved or deleted and restored', async () => {
    const map = (await request('POST', '/maps', { title: 'Lost replies' }, 201)).map;
    const path = `/maps/${map.id}`;
    await request('POST', `${path}/nodes`, { id: 'lost-parent', label: 'Parent', parentNodeId: map.root_node_id }, 201);
    const create = { id: 'lost-idea', label: 'Idea', parentNodeId: 'lost-parent', edgeId: 'lost-edge', operationId: 'create-operation-1' };
    const first = await request('POST', `${path}/nodes`, create, 201);
    assert.equal(first.revisions['lost-idea'], first.node.content_revision);
    await request('PUT', `${path}/nodes/lost-idea`, { description: 'Written on another device' });
    await request('POST', `${path}/edges`, { ...first.edge, source_node_id: map.root_node_id }, 201);
    const before = await request('GET', path);
    const retry = await request('POST', `${path}/nodes`, create, 201);
    assert.deepEqual(await request('GET', path), before, 'the retry changes nothing');
    assert.equal(retry.node.description, 'Written on another device');
    assert.equal(retry.revisions['lost-idea'], first.node.content_revision, 'later edits still conflict with the other device');
    await request('POST', `${path}/nodes`, { ...create, operationId: 'create-operation-2' }, 409);

    // Undoing a branch deletion gives every idea in it a newer revision.
    await request('DELETE', `${path}/nodes/lost-parent`, { insideIds: ['lost-idea'] });
    const undo = { ...before.nodes.find((node) => node.id === 'lost-parent'), operationId: 'undo-operation-1',
      restoreNodes: [before.nodes.find((node) => node.id === 'lost-idea')], restoreEdges: before.edges };
    const restored = await request('POST', `${path}/nodes`, undo, 201);
    const rows = new Map((await request('GET', path)).nodes.map((node) => [node.id, node.content_revision]));
    assert.deepEqual(restored.revisions, { 'lost-parent': rows.get('lost-parent'), 'lost-idea': rows.get('lost-idea') });
  });

  await t.test('a move kept from an earlier visit skips an idea moved on another device since', async () => {
    const map = (await request('POST', '/maps', { title: 'Late moves' }, 201)).map;
    const path = `/maps/${map.id}`;
    for (const id of ['late-a', 'late-b']) await request('POST', `${path}/nodes`, { id, x: 1, y: 1 }, 201);
    await request('PUT', `${path}/nodes-batch`, { nodes: [{ id: 'late-b', x: 50, y: 50 }] });
    await request('PUT', `${path}/nodes-batch`, { nodes: ['late-a', 'late-b'].map((id) => ({ id, x: 9, y: 9, from: { x: 1, y: 1 } })) });
    const placed = Object.fromEntries((await request('GET', path)).nodes.map((node) => [node.id, node.x]));
    assert.equal(placed['late-a'], 9);
    assert.equal(placed['late-b'], 50);
  });

  await t.test('stable sibling anchors support out-of-order creations and creation retries do not rewind newer placements', async () => {
    const map = (await request('POST', '/maps', { title: 'Concurrent sibling saves' }, 201)).map;
    const path = `/maps/${map.id}`;
    for (const id of ['anchor-a', 'anchor-b']) {
      await request('POST', `${path}/nodes`, { id, label: id, parentNodeId: map.root_node_id, edgeId: `edge-${id}` }, 201);
    }
    const s = { id: 'anchor-s', label: 'S', parentNodeId: map.root_node_id, edgeId: 'edge-s', sort_order: 1, afterSiblingId: 'anchor-a', beforeSiblingId: 'anchor-b' };
    const later = await request('POST', `${path}/nodes`, { id: 'anchor-t', label: 'T', parentNodeId: map.root_node_id, edgeId: 'edge-t', sort_order: 2,
      afterSiblingId: 'anchor-s', beforeSiblingId: 'anchor-b' }, 201);
    const targets = (graph) => childrenEdges(graph.edges, map.root_node_id).map((edge) => edge.target_node_id);
    assert.deepEqual(targets(later), ['anchor-a', 'anchor-t', 'anchor-b']);
    const saved = await request('POST', `${path}/nodes`, s, 201);
    assert.deepEqual(targets(saved), ['anchor-a', 'anchor-s', 'anchor-t', 'anchor-b']);
    const newer = await request('POST', `${path}/nodes`, { id: 'anchor-x', parentNodeId: map.root_node_id, edgeId: 'edge-x', sort_order: 1,
      afterSiblingId: 'anchor-a', beforeSiblingId: 'anchor-s' }, 201);
    const retry = await request('POST', `${path}/nodes`, s, 201);
    assert.equal(retry.map.version, newer.map.version);
    assert.deepEqual(targets(retry), ['anchor-a', 'anchor-x', 'anchor-s', 'anchor-t', 'anchor-b']);
    const before = await request('GET', path);
    await request('POST', `${path}/nodes`, { id: 'invalid-anchor', parentNodeId: map.root_node_id, afterSiblingId: 'a' }, 400);
    assert.deepEqual(await request('GET', path), before, 'cross-map anchor rejection is atomic');
  });

  await t.test('reconciling a complete sibling order validates ownership/membership/version and records one restorable revision', async () => {
    const before = await graph();
    const ids = childrenEdges(before.edges, 'r').map((edge) => edge.id);
    const outsider = (await request('POST', '/auth/signup', { username: 'order-outsider', password: 'test-password' }, 201, '')).token;
    const valid = { parentNodeId: 'r', edgeIds: ids.slice().reverse(), expectedVersion: before.map.version };
    await reject('PUT', '/sibling-order', valid, 401, '');
    await reject('PUT', '/sibling-order', valid, 404, outsider);
    for (const invalid of [
      { ...valid, parentNodeId: 'missing' },
      { ...valid, edgeIds: [...ids, ids[0]] },
      { ...valid, edgeIds: ids.slice(1) },
      { ...valid, edgeIds: ids.map(() => '04') },
      { ...valid, edgeIds: ['edge-anchor-a'] },
      { ...valid, expectedVersion: 0 }
    ]) await reject('PUT', '/sibling-order', invalid);
    await reject('PUT', '/sibling-order', { ...valid, expectedVersion: before.map.version - 1 }, 409);
    const saved = await request('PUT', '/maps/legacy/sibling-order', valid);
    assert.equal(saved.map.version, before.map.version + 1);
    assert.deepEqual(childrenEdges(saved.edges, 'r').map((edge) => edge.id), valid.edgeIds);
    assert.deepEqual(saved.edges.map(({ sort_order, ...edge }) => edge), before.edges.map(({ sort_order, ...edge }) => edge));
    const deltas = db.prepare("SELECT entity_type FROM version_changes WHERE map_id = 'legacy' AND version = ?").all(saved.map.version);
    assert.ok(deltas.length >= 2);
    assert.ok(deltas.every((delta) => delta.entity_type === 'edge'));
    const retry = await request('PUT', '/maps/legacy/sibling-order', { ...valid, expectedVersion: saved.map.version });
    assert.equal(retry.map.version, saved.map.version);
    await reject('PUT', '/sibling-order', valid, 409);
    const restored = await request('POST', '/maps/legacy/rollback', { version: before.map.version, expectedVersion: saved.map.version });
    assert.deepEqual(content(restored), content(before));
  });
});
