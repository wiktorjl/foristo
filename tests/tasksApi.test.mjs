import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, scryptSync } from 'node:crypto';
import { normalizeTask } from '../shared/tasks.mjs';
import { nodeContentUndo } from '../src/utils/nodeContentUndo.mjs';
import { createNodeSaveQueue } from '../src/utils/nodeSaveQueue.mjs';
import { startApi } from './helpers/apiServer.mjs';

const task = normalizeTask({ status: 'in_progress', priority: 'high', due_date: '2026-11-01', assignee: 'Sam' });

// Persist the schema, history deltas, and content hashes from before task
// support. The app must upgrade this file without rewriting old history.
function preTaskDatabase(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      password_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE maps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', root_node_id TEXT, last_edited_node_id TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE nodes (id TEXT PRIMARY KEY, map_id TEXT NOT NULL REFERENCES maps(id), label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0,
      is_starred INTEGER NOT NULL DEFAULT 0, is_root INTEGER NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT 'default', detail_view_mode TEXT NOT NULL DEFAULT 'markdown',
      asset_ids TEXT NOT NULL DEFAULT '[]', images TEXT NOT NULL DEFAULT '[]',
      attachment_labels TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE edges (id TEXT PRIMARY KEY, map_id TEXT NOT NULL REFERENCES maps(id),
      source_node_id TEXT NOT NULL REFERENCES nodes(id), target_node_id TEXT NOT NULL REFERENCES nodes(id),
      created_at TEXT NOT NULL, kind TEXT, sort_order INTEGER);
    CREATE TABLE map_versions (map_id TEXT NOT NULL REFERENCES maps(id), version INTEGER NOT NULL,
      summary TEXT NOT NULL, created_at TEXT NOT NULL, restored_from_version INTEGER,
      parent_version INTEGER, content_hash TEXT, PRIMARY KEY (map_id, version));
    CREATE TABLE version_changes (id INTEGER PRIMARY KEY, map_id TEXT NOT NULL, version INTEGER NOT NULL,
      entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, before_data TEXT, after_data TEXT,
      FOREIGN KEY (map_id, version) REFERENCES map_versions(map_id, version) ON DELETE CASCADE);
  `);
  const ts = '2026-01-02T03:04:05.000Z';
  db.prepare('INSERT INTO users VALUES (?, ?, ?, 0, ?)').run('old-owner', 'task-owner',
    scryptSync('test-password', 'turbo_mindmap_salt_v1', 32).toString('hex'), ts);
  db.prepare('INSERT INTO maps VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2, 2)').run(
    'old-map', 'old-owner', 'Existing tasks project', '', 'old-root', 'old-child', ts, ts);
  const insertNode = db.prepare(`INSERT INTO nodes
    (id, map_id, label, description, x, y, is_starred, is_root, color, created_at, updated_at)
    VALUES (?, 'old-map', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  insertNode.run('old-root', 'Root', 'Root notes', 10, 20, 1, 1, 'indigo', ts, ts);
  insertNode.run('old-child', 'Changed', 'Child notes', 400, -60, 0, 0, 'amber', ts, ts);
  db.prepare('INSERT INTO edges VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'old-edge', 'old-map', 'old-root', 'old-child', ts, 'hierarchy', 0);

  const fields = ['id', 'map_id', 'label', 'description', 'is_starred', 'is_root', 'color', 'asset_ids', 'images', 'attachment_labels', 'created_at'];
  const content = (row) => Object.fromEntries(fields.map((field) => [field, row[field]]));
  const nodes = db.prepare('SELECT * FROM nodes ORDER BY id').all().map(content);
  const edge = db.prepare('SELECT * FROM edges').get();
  const oldNodes = nodes.map((node) => node.id === 'old-child' ? { ...node, label: 'Before' } : node);
  const hash = (rows) => {
    const value = createHash('sha256').update('nodes');
    for (const node of rows) value.update(JSON.stringify(node));
    return value.update('edges').update(JSON.stringify(edge)).digest('hex');
  };
  const insertVersion = db.prepare('INSERT INTO map_versions VALUES (?, ?, ?, ?, NULL, ?, ?)');
  insertVersion.run('old-map', 1, 'Initial version', ts, null, hash(oldNodes));
  insertVersion.run('old-map', 2, 'Changed child', ts, 1, hash(nodes));
  const insertChange = db.prepare(`INSERT INTO version_changes
    (map_id, version, entity_type, entity_id, before_data, after_data) VALUES ('old-map', ?, ?, ?, ?, ?)`);
  for (const node of oldNodes) insertChange.run(1, 'node', node.id, null, JSON.stringify(node));
  insertChange.run(1, 'edge', edge.id, null, JSON.stringify(edge));
  insertChange.run(2, 'node', 'old-child', JSON.stringify(oldNodes[0]), JSON.stringify(nodes[0]));
  const saved = { nodes: db.prepare('SELECT * FROM nodes ORDER BY id').all(), edge,
    versions: db.prepare('SELECT * FROM map_versions ORDER BY version').all(),
    changes: db.prepare('SELECT * FROM version_changes ORDER BY id').all() };
  db.close();
  return saved;
}

test('task APIs preserve ownership, durable content, atomic history and pre-task projects', { timeout: 45_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-tasks-api-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', VITE_DEV: 'false' });
  const legacy = preTaskDatabase(process.env.TURBO_DB_PATH);
  let server;
  let db;
  let base;
  const start = async () => {
    server = await startApi();
    db = server.db;
    base = `${server.origin}/turbo/api`;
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
    const body = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  };
  token = (await request('POST', '/auth/login', { username: 'task-owner', password: 'test-password' }, 200, '')).token;
  const graph = (mapId = 'old-map') => request('GET', `/maps/${mapId}`);
  const reject = async (method, path, data, status = 400, auth = token, mapId = 'old-map') => {
    const before = await graph(mapId);
    const history = db.prepare('SELECT * FROM version_changes ORDER BY id').all();
    const result = await request(method, path, data, status, auth);
    assert.deepEqual(await graph(mapId), before, 'rejected writes must preserve all content, positions and map metadata');
    assert.deepEqual(db.prepare('SELECT * FROM version_changes ORDER BY id').all(), history);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM version_context').get().n, 0);
    return result;
  };

  await t.test('upgrade and repeated startup preserve old nodes, deltas and hashes with null tasks', async () => {
    const first = await graph();
    assert.deepEqual(first.nodes.map(({ task: value, content_revision, ...node }) => {
      assert.equal(value, null);
      assert.equal(content_revision, 0);
      return { ...node, asset_ids: JSON.stringify(node.asset_ids), images: JSON.stringify(node.images),
        attachment_labels: JSON.stringify(node.attachment_labels) };
    }).sort((a, b) => a.id.localeCompare(b.id)), legacy.nodes.map((node) => ({ ...node, emphasis: 'default', icon: 'none', style: {}, groups: [], width: 0, height: 0 })));
    assert.deepEqual(first.edges, [{ ...legacy.edge, label: '' }]);
    assert.deepEqual(db.prepare('SELECT * FROM map_versions ORDER BY version').all().map(({ edit_group, edited_at, ...row }) => {
      assert.equal(edit_group, null);
      assert.equal(edited_at, null);
      return row;
    }), legacy.versions.map((row) => ({ ...row })));
    assert.deepEqual(db.prepare('SELECT * FROM version_changes ORDER BY id').all(), legacy.changes);
    await stop();
    await start();
    assert.deepEqual(await graph(), first);
    assert.equal(db.prepare('PRAGMA table_info(nodes)').all().filter((column) => column.name === 'task').length, 1);
  });

  await t.test('converting and removing a task reuse pre-upgrade undo/redo versions', async () => {
    const path = '/maps/old-map/nodes/old-child';
    const saved = await request('PUT', path, { task });
    assert.equal(saved.map.version, 3);
    assert.deepEqual(saved.node.task, task);
    const undone = await request('PUT', path, { task: null, reuseVersion: true });
    assert.equal(undone.map.version, 2, 'null task must match the hash persisted before upgrade');
    const redone = await request('PUT', path, { task, reuseVersion: true });
    assert.equal(redone.map.version, 3);
    assert.equal((await request('GET', '/maps/old-map/versions')).versions.length, 3);
    await request('PUT', path, { task: null, reuseVersion: true });
  });

  let map;
  let node;
  let outsider;
  let otherMap;
  await t.test('create/update/list/reload expose normalized tasks; removal preserves the whole idea', async () => {
    ({ map } = await request('POST', '/maps', { title: 'Task content' }, 201));
    const upload = await fetch(`${base}/maps/${map.id}/assets`, { method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'notes.txt' },
      body: 'Supporting notes' });
    assert.equal(upload.status, 201);
    const { asset } = await upload.json();
    const input = { id: 'task-child', label: 'Deliver', description: 'Keep **notes**', x: 360, y: -180,
      is_starred: true, color: 'amber', emphasis: 'strong', icon: 'goal', parentNodeId: map.root_node_id, edgeId: 'task-edge',
      asset_ids: [asset.id], attachment_labels: { [asset.id]: 'Context' }, task: { ...task, assignee: '  Sam  ' } };
    const created = await request('POST', `/maps/${map.id}/nodes`, input, 201);
    node = created.node;
    assert.deepEqual(node.task, task);
    assert.equal(created.map.version, 2);
    const changes = db.prepare('SELECT * FROM version_changes WHERE map_id = ? AND version = 2').all(map.id);
    assert.deepEqual(changes.map((row) => row.entity_type).sort(), ['edge', 'node']);
    assert.equal(JSON.parse(JSON.parse(changes.find((row) => row.entity_type === 'node').after_data).task).due_date, task.due_date);
    const repeated = await request('POST', `/maps/${map.id}/nodes`, input, 201);
    assert.equal(repeated.map.version, created.map.version, 'creation retries must not duplicate content history');
    assert.deepEqual((await request('POST', `/maps/${map.id}/nodes`, { ...input, task: undefined }, 201)).node.task, task);
    assert.deepEqual((await request('PUT', `/maps/${map.id}/nodes/${node.id}`, { label: node.label })).node.task, task);
    const list = await request('GET', '/maps');
    assert.deepEqual(list.allNodes.find((item) => item.id === node.id).task, task);
    assert.deepEqual(list.graphsByMapId[map.id].nodes.find((item) => item.id === node.id).task, task);
    const before = await graph(map.id);
    const removed = await request('PUT', `/maps/${map.id}/nodes/${node.id}`, { task: null });
    const { task: removedTask, updated_at: _updated, content_revision: removedRevision, ...rest } = removed.node;
    const { task: _oldTask, updated_at: _oldUpdated, content_revision: previousRevision, ...expected } = node;
    assert.equal(removedRevision, previousRevision + 1);
    assert.equal(removedTask, null);
    assert.deepEqual(rest, expected);
    assert.deepEqual((await graph(map.id)).edges, before.edges);
    assert.equal(removed.map.version, 3);
    const empty = await request('PUT', `/maps/${map.id}/nodes/${node.id}`, { task: {} });
    assert.deepEqual(empty.node.task, normalizeTask({}));
    assert.deepEqual((await request('PUT', `/maps/${map.id}/nodes/${node.id}`, { task })).node.task, task);
    const replacement = await request('PUT', `/maps/${map.id}/nodes/${node.id}`, { task: { status: 'done' } });
    assert.deepEqual(replacement.node.task, normalizeTask({ status: 'done' }), 'a task object replaces all task fields');
    await request('PUT', `/maps/${map.id}/nodes/${node.id}`, { task });
  });

  await t.test('validation errors reject whole create/update writes and task reference objects', async () => {
    for (const value of [false, [], 'todo', { status: 'finished' }, { priority: 1 }, { due_date: '2026-02-29' },
      { due_date: '2026-11-01T00:00:00Z' }, { assignee: '' }, { assignee: { id: 'other-user' } },
      { assignee_id: 'foreign-node' }, { map_id: 'other-map' }, { dependencies: ['foreign-node'] }]) {
      const error = await reject('PUT', '/maps/old-map/nodes/old-child', { label: 'Must not change', task: value });
      assert.match(error.error, /task/);
      await reject('POST', '/maps/old-map/nodes', { id: 'invalid-task-node', label: 'Must not exist', task: value });
    }
    await reject('PUT', '/maps/old-map/nodes-batch', { nodes: [{ id: 'old-child', x: 999, y: 999, task }] });
    assert.equal(db.prepare('SELECT 1 FROM nodes WHERE id = ?').get('invalid-task-node'), undefined);
  });

  await t.test('all operations enforce ownership and cross-map node/edge references remain atomic', async () => {
    outsider = await request('POST', '/auth/signup', { username: 'task-outsider', password: 'test-password' }, 201, '');
    ({ map: otherMap } = await request('POST', '/maps', { title: 'Second owner map' }, 201));
    const ownedPath = '/maps/old-map';
    for (const [method, suffix, data] of [
      ['GET', '', undefined], ['GET', '/versions', undefined], ['POST', '/nodes', { task }],
      ['PUT', '/nodes/old-child', { task }], ['DELETE', '/nodes/old-child', undefined],
      ['POST', '/rollback', { version: 1, expectedVersion: 2 }]
    ]) {
      await reject(method, ownedPath + suffix, data, 401, '');
      await reject(method, ownedPath + suffix, data, 404, outsider.token);
    }
    await reject('PUT', `/maps/old-map/nodes/${otherMap.root_node_id}`, { task }, 404);
    await reject('POST', '/maps/old-map/nodes', { id: otherMap.root_node_id, task }, 409);
    await reject('POST', '/maps/old-map/nodes', { id: 'cross-map-task', task, parentNodeId: otherMap.root_node_id }, 404);
    await reject('POST', '/maps/old-map/nodes', { id: 'cross-map-task', task,
      restoreEdges: [{ id: 'foreign-task-edge', source_node_id: otherMap.root_node_id, target_node_id: 'cross-map-task' }] }, 404);
    assert.equal(db.prepare('SELECT 1 FROM nodes WHERE id = ?').get('cross-map-task'), undefined);
    const list = await request('GET', '/maps', undefined, 200, outsider.token);
    assert.equal(list.allNodes.some((item) => item.map_id === 'old-map' || item.map_id === map.id), false);
    assert.equal(list.allNodes.some((item) => item.task?.assignee === 'Sam'), false);
    // A label that happens to match an account name grants no access.
    await request('PUT', '/maps/old-map/nodes/old-child', { task: { assignee: 'task-outsider' } });
    await request('GET', '/maps/old-map', undefined, 404, outsider.token);
    await request('PUT', '/maps/old-map/nodes/old-child', { task: null, reuseVersion: true });
  });

  await t.test('database/history failures roll back task, notes, positions and revision together', async () => {
    db.exec(`CREATE TRIGGER reject_task_history BEFORE INSERT ON version_changes
      WHEN NEW.map_id = 'old-map' BEGIN SELECT RAISE(ABORT, 'injected history failure'); END;`);
    try {
      await reject('PUT', '/maps/old-map/nodes/old-child', { label: 'Broken write', description: 'Broken notes', x: 999, task }, 500);
      await reject('POST', '/maps/old-map/nodes', { id: 'failed-task', label: 'Broken creation', task }, 500);
    } finally { db.exec('DROP TRIGGER reject_task_history'); }
    assert.equal(db.prepare('SELECT 1 FROM nodes WHERE id = ?').get('failed-task'), undefined);
  });

  await t.test('save retry after a lost response is idempotent and complete undo/redo reuses versions', async () => {
    let loseResponse = true;
    let firstVersion;
    let state;
    const queue = createNodeSaveQueue({ delay: 60_000, onChange: (value) => { state = value; },
      save: async (mapId, nodeId, patch, options) => {
        const saved = await request('PUT', `/maps/${mapId}/nodes/${nodeId}`, { ...patch, ...options });
        firstVersion ??= saved.map.version;
        if (loseResponse) { loseResponse = false; throw new Error('lost response'); }
      } });
    try {
      const undo = nodeContentUndo((await graph()).nodes.find((item) => item.id === 'old-child'), { task });
      queue.enqueue('old-map', 'old-child', undo.afterPatch);
      assert.equal(await queue.flushAll(), false);
      assert.equal(state['old-child'].status, 'error');
      assert.deepEqual(queue.overlay({ id: 'old-child', task: null }).task, task);
      assert.equal(await queue.flushAll(), true);
      assert.equal((await graph()).map.version, firstVersion, 'retry must not add an extra version');
      queue.enqueue('old-map', 'old-child', undo.beforePatch, { reuseVersion: true });
      assert.equal(await queue.flushAll(), true);
      assert.equal((await graph()).map.version, 2);
      queue.enqueue('old-map', 'old-child', undo.afterPatch, { reuseVersion: true });
      assert.equal(await queue.flushAll(), true);
      assert.equal((await graph()).map.version, firstVersion);
    } finally { queue.clear(); }
  });

  await t.test('project restores include all tasks atomically and pre-task versions clear them', async () => {
    const changed = await request('PUT', '/maps/old-map/nodes/old-child', { task, label: 'Task child', description: 'Task notes' });
    const saved = await request('PUT', '/maps/old-map/nodes/old-root', { task: { status: 'blocked', priority: 'urgent' }, description: 'Task root notes' });
    assert.equal(saved.map.version, changed.map.version + 1);
    const taskVersion = saved.map.version;
    await request('PUT', '/maps/old-map/nodes-batch', { nodes: [{ id: 'old-child', x: 1250, y: -740 }] });
    const old = await request('POST', '/maps/old-map/rollback', { version: 1, expectedVersion: taskVersion });
    assert.ok(old.nodes.every((item) => item.task === null));
    assert.equal(old.nodes.find((item) => item.id === 'old-child').label, 'Before');
    assert.equal(old.nodes.find((item) => item.id === 'old-child').description, 'Child notes');
    assert.equal(old.nodes.find((item) => item.id === 'old-child').x, 1250);
    assert.equal(old.nodes.find((item) => item.id === 'old-child').y, -740);
    const restored = await request('POST', '/maps/old-map/rollback', { version: taskVersion, expectedVersion: old.map.version });
    assert.deepEqual(restored.nodes.find((item) => item.id === 'old-child').task, task);
    assert.equal(restored.nodes.find((item) => item.id === 'old-child').description, 'Task notes');
    assert.equal(restored.nodes.find((item) => item.id === 'old-root').task.status, 'blocked');
    assert.equal(restored.nodes.find((item) => item.id === 'old-root').description, 'Task root notes');
    assert.deepEqual(restored.edges, old.edges);
    await reject('POST', '/maps/old-map/rollback', { version: 1, expectedVersion: old.map.version }, 409);

    // A malformed historical task reference must not partially restore a graph.
    const delta = db.prepare("SELECT id, before_data FROM version_changes WHERE map_id = 'old-map' AND version = ? AND entity_id = 'old-child'").get(old.map.version);
    const corrupted = { ...JSON.parse(delta.before_data), task: JSON.stringify({ assignee: { map_id: otherMap.id } }) };
    db.prepare('UPDATE version_changes SET before_data = ? WHERE id = ?').run(JSON.stringify(corrupted), delta.id);
    try {
      await reject('POST', '/maps/old-map/rollback', { version: taskVersion, expectedVersion: restored.map.version }, 409);
    } finally { db.prepare('UPDATE version_changes SET before_data = ? WHERE id = ?').run(delta.before_data, delta.id); }
  });

  await t.test('node deletion/recreation and server restarts preserve tasks and version history', async () => {
    const before = await graph(map.id);
    const original = before.nodes.find((item) => item.id === node.id);
    const incident = before.edges.filter((edge) => edge.target_node_id === node.id || edge.source_node_id === node.id);
    await request('DELETE', `/maps/${map.id}/nodes/${node.id}`);
    const recreated = await request('POST', `/maps/${map.id}/nodes`, { ...original, restoreEdges: incident, reuseVersion: true }, 201);
    assert.deepEqual(recreated.node.task, task);
    assert.equal(recreated.map.version, before.map.version);
    assert.deepEqual(recreated.edges, before.edges);
    const snapshots = await Promise.all([graph(), graph(map.id), request('GET', '/maps/old-map/versions')]);
    await stop();
    await start();
    assert.deepEqual(await Promise.all([graph(), graph(map.id), request('GET', '/maps/old-map/versions')]), snapshots);
    assert.equal(db.prepare("SELECT json_extract(task, '$.due_date') AS due FROM nodes WHERE id = 'old-child'").get().due, task.due_date);
    assert.deepEqual(db.prepare("SELECT * FROM version_changes WHERE map_id = 'old-map' AND version <= 2 ORDER BY id").all(), legacy.changes);
  });
});
