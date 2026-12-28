import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brand } from '../shared/branding.mjs';

const require = createRequire(import.meta.url);

test('ideas hold whole notes, and a branch is deleted and restored as one change', { timeout: 60_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-idea-notes-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server, db;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    db?.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const { createDatabase, databasePath } = require('../server/db.js');
  db = createDatabase(databasePath());
  server = await require('../server/index.js').startServer({ db });
  const base = `http://localhost:${server.address().port}`;
  const call = async (token, method, path, body) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };
  const signup = async (username) => (await call(null, 'POST', '/api/auth/signup', { username, password: 'test-password' })).body.token;
  const owner = await signup('notes-owner');
  const other = await signup('notes-other');
  const { map } = (await call(owner, 'POST', '/api/maps', { title: 'Launch' })).body;
  const p = (path) => `/api/maps/${map.id}${path}`;
  const graph = async () => (await call(owner, 'GET', p(''))).body;
  const add = async (id, parentNodeId, fields = {}) =>
    (await call(owner, 'POST', p('/nodes'), { id, label: id, parentNodeId, edgeId: `edge_${id}`, ...fields })).body.node;
  const children = ({ edges }, parentId) => edges.filter((edge) => edge.kind === 'hierarchy' && edge.source_node_id === parentId)
    .sort((a, b) => a.sort_order - b.sort_order).map((edge) => edge.target_node_id);

  await t.test('the separate notes API tells tabs opened before the merge to reload', async () => {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 10);
    for (const [method, path] of [['GET', p('/notes')], ['PUT', p('/notes/note_1')], ['GET', p('/notes/search?q=x')],
      ['POST', p('/note-folders')], ['DELETE', p('/note-folders/folder_1')], ['PUT', '/api/notes/note_1']]) {
      const { status, body } = await call(owner, method, path, method === 'GET' ? undefined : { content: 'x', baseRevision: 1 });
      assert.equal(status, 410, `${method} ${path}`);
      assert.match(body.error, new RegExp(`Reload ${brand.name}.*unsaved text is kept`));
    }
    const [listed] = (await call(owner, 'GET', '/api/maps?view=metadata')).body.maps;
    assert.equal(Object.hasOwn(listed, 'note_count'), false);
  });

  await t.test('an idea holds a note of up to two million characters', async () => {
    const description = `# Long\n\n${'x'.repeat(2_000_000 - 8)}`;
    assert.equal(description.length, 2_000_000);
    const long = await add('long', map.root_node_id, { description });
    assert.equal(long.description.length, 2_000_000);
    const tooLong = await call(owner, 'PUT', p('/nodes/long'), { description: `${description}x`, expectedRevision: long.content_revision });
    assert.equal(tooLong.status, 400);
    assert.match(tooLong.body.error, /at most 2000000 characters/);
    assert.equal((await call(owner, 'DELETE', p('/nodes/long'))).status, 200);
  });

  await t.test('deleting a branch deletes the ideas named with it, in one version', async () => {
    await add('before', map.root_node_id);
    await add('folder', map.root_node_id, { description: 'Folder note' });
    await add('after', map.root_node_id);
    await add('first', 'folder', { description: '# First', is_starred: 1, color: 'rose' });
    await add('second', 'folder');
    await add('deep', 'first', { task: { status: 'todo' } });
    await call(owner, 'POST', p('/edges'), { id: 'link', source_node_id: 'deep', target_node_id: 'before', kind: 'cross_link', label: 'see' });
    const whole = await graph();
    const versions = async () => (await call(owner, 'GET', p('/versions'))).body.versions;
    const count = (await versions()).length;

    // Another tab has just moved "second" out of the branch: it is not named, so it stays.
    for (const insideIds of ['first', [1], [map.root_node_id]]) {
      assert.equal((await call(owner, 'DELETE', p('/nodes/folder'), { insideIds })).status, 400);
    }
    assert.equal((await call(other, 'DELETE', p('/nodes/folder'), { insideIds: ['first'] })).status, 404);
    const partial = await call(owner, 'DELETE', p('/nodes/folder'), { insideIds: ['first', 'deep', 'gone_already'] });
    assert.equal(partial.status, 200);
    const left = await graph();
    assert.deepEqual(left.nodes.map((node) => node.id).sort(), ['after', 'before', 'second', map.root_node_id].sort());
    assert.deepEqual(children(left, map.root_node_id), ['before', 'after'], 'The siblings close the gap');
    assert.equal(left.edges.length, 2, 'Connections of deleted ideas go with them');
    const [latest, ...earlier] = await versions();
    assert.equal(latest.summary, 'Deleted “folder” and 2 inside it');
    assert.equal(earlier.length, count);

    // Undo recreates the branch with everything the deletion removed.
    const lost = whole.nodes.filter((node) => ['first', 'deep'].includes(node.id));
    const lostEdges = whole.edges.filter((edge) => !left.edges.some((kept) => kept.id === edge.id));
    const restore = { ...whole.nodes.find((node) => node.id === 'folder'), restoreNodes: lost, restoreEdges: lostEdges, reuseVersion: true };
    assert.equal((await call(owner, 'POST', p('/nodes'), { ...restore, restoreNodes: [{ label: 'No id' }] })).status, 400);
    assert.equal((await call(owner, 'POST', p('/nodes'), { ...restore, restoreNodes: [...lost, { id: 'second' }] })).status, 409);
    assert.equal((await graph()).nodes.length, left.nodes.length, 'A refused restore changes nothing');
    assert.equal((await call(owner, 'POST', p('/nodes'), restore)).status, 201);
    const back = await graph();
    const content = ({ nodes, edges }) => ({
      nodes: nodes.map(({ updated_at: _updated, content_revision: _revision, ...node }) => node).sort((a, b) => (a.id < b.id ? -1 : 1)),
      edges: edges.slice().sort((a, b) => (a.id < b.id ? -1 : 1))
    });
    assert.deepEqual(content(back), content(whole));
    assert.equal((await versions()).length, count + 1, 'Undo returns to the version it came from');
    assert.equal((await call(owner, 'POST', p('/nodes'), restore)).status, 201, 'A retried restore acknowledges the first');
    assert.deepEqual(content(await graph()), content(whole));
  });

  await t.test('without naming them, deleting an idea keeps the ideas under it', async () => {
    assert.equal((await call(owner, 'DELETE', p('/nodes/folder'))).status, 200);
    const { nodes, edges } = await graph();
    assert.ok(['first', 'second', 'deep'].every((id) => nodes.some((node) => node.id === id)));
    assert.ok(!edges.some((edge) => edge.kind === 'hierarchy' && ['first', 'second'].includes(edge.target_node_id)));
  });
});
