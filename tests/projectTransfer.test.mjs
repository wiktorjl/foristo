import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { randomUUID } from 'node:crypto';
import { startApi } from './helpers/apiServer.mjs';
import { brand } from '../shared/branding.mjs';
const require = createRequire(import.meta.url);

test('authenticated OPML project transfers are atomic, portable and safe to retry', { timeout: 60000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-transfer-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'db.sqlite'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', TURBO_ASSET_MAX_BYTES: '1024', TURBO_ASSETS_PER_MAP: '5' });
  const server = await startApi();
  const { db } = server;
  t.after(async () => { await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const transfer = require('../server/projectTransfer');
  const assets = require('../server/assets');
  const store = assets.createStore(db);
  const base = `${server.origin}/turbo/api`;
  let token;
  const api = async (method, path, body, status = 200, auth = token) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };
  const owner = await api('POST', '/auth/signup', { username: 'owner', password: 'test-password' }, 201);
  token = owner.token;
  const other = await api('POST', '/auth/signup', { username: 'other', password: 'test-password' }, 201);
  const { map } = await api('POST', '/maps', { title: 'Project & 🗺', description: 'Project notes', rootLabel: 'Root' }, 201);
  const upload = async (name, bytes) => {
    const response = await fetch(`${base}/maps/${map.id}/assets`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-File-Name': encodeURIComponent(name) }, body: bytes });
    const data = await response.json(); assert.equal(response.status, 201, JSON.stringify(data)); return data.asset;
  };
  const textBytes = Buffer.from('plain text\r\nRésumé 🗺\n');
  const binaryBytes = Buffer.from('89504e470d0a1a0a00ff01ff', 'hex');
  const a = await upload('Résumé.txt', textBytes);
  const b = await upload('photo.png', binaryBytes);
  await upload('unused.txt', Buffer.from('not attached'));
  for (const [id, parentNodeId] of [['a', map.root_node_id], ['b', map.root_node_id], ['leaf', 'a'], ['outside', null]]) {
    await api('POST', `/maps/${map.id}/nodes`, { id, label: id, parentNodeId, edgeId: `edge-${id}`, x: 320, y: -50 }, 201);
  }
  const task = { status: 'blocked', priority: 'high', due_date: '2026-11-01', assignee: 'Sam' };
  await api('PUT', `/maps/${map.id}/nodes/a`, { label: 'A & "quoted"', description: '# Notes\n\n- item\n\tIndented', is_starred: 1,
    color: 'amber', emphasis: 'strong', icon: 'goal', detail_view_mode: 'raw', task, width: 360, height: 240,
    asset_ids: [a.id, b.id], images: [{ asset_id: b.id, alt: 'An image' }], attachment_labels: { [a.id]: 'Reference notes' } });
  await api('PUT', `/maps/${map.id}/nodes/leaf`, { asset_ids: [a.id] });
  await api('POST', `/maps/${map.id}/edges`, { id: 'cross', source_node_id: 'outside', target_node_id: 'a', kind: 'cross_link', label: 'Related' }, 201);
  await api('PUT', `/maps/${map.id}/tour`, { stops: [{ id: 'stop', node_id: 'leaf', kind: 'branch', title: 'Visit', notes: 'Speaker notes' }], expectedStops: [] });
  const before = await api('GET', `/maps/${map.id}`);
  let exported;
  const importFile = async (bytes, status = 201, auth = token, importId = randomUUID()) => {
    const response = await fetch(`${base}/maps/import`, { method: 'POST', headers: { 'Content-Type': 'text/x-opml', 'X-Import-Id': importId,
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: bytes });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM maps').get().n;

  await t.test('ownership, private responses, fresh ids and exact text/binary attachment round-trips', async () => {
    for (const [auth, status] of [['', 401], [other.token, 404]]) {
      const response = await fetch(`${base}/maps/${map.id}/export`, { headers: auth ? { Authorization: `Bearer ${auth}` } : {} });
      assert.equal(response.status, status);
    }
    const response = await fetch(`${base}/maps/${map.id}/export`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/x-opml/);
    assert.match(response.headers.get('content-disposition'), /attachment;/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    exported = await response.text();
    assert.ok(!exported.includes(owner.user.id));
    assert.ok(!exported.includes('unused.txt'));
    await importFile(exported, 401, '');
    const imported = await importFile(exported, 201, other.token);
    assert.equal(imported.map.user_id, other.user.id);
    assert.equal(imported.map.title, map.title);
    assert.equal(imported.map.description, map.description);
    assert.equal(imported.map.version, 1);
    assert.equal(imported.nodes.length, before.nodes.length);
    const originals = new Map(before.nodes.map((node) => [node.label, node]));
    const importedByLabel = new Map(imported.nodes.map((node) => [node.label, node]));
    const remapped = new Map(before.nodes.map((node) => [node.id, importedByLabel.get(node.label).id]));
    for (const node of imported.nodes) {
      assert.ok(!originals.has(node.id));
      const old = originals.get(node.label);
      assert.notEqual(node.id, old.id);
      for (const field of ['label', 'description', 'x', 'y', 'width', 'height', 'is_starred', 'is_root', 'color', 'emphasis', 'icon', 'detail_view_mode', 'task']) assert.deepEqual(node[field], old[field], field);
    }
    const normalizeEdges = (edges, remap) => edges.map((edge) => [remap.get(edge.source_node_id) || edge.source_node_id,
      remap.get(edge.target_node_id) || edge.target_node_id, edge.kind, edge.sort_order, edge.label]).sort();
    assert.deepEqual(normalizeEdges(imported.edges, new Map()), normalizeEdges(before.edges, remapped));
    const importedA = importedByLabel.get('A & "quoted"');
    assert.equal(importedByLabel.get('leaf').asset_ids[0], importedA.asset_ids[0], 'shared files stay shared');
    assert.equal(importedA.attachment_labels[importedA.asset_ids[0]], 'Reference notes');
    assert.deepEqual(importedA.images, [{ asset_id: importedA.asset_ids[1], alt: 'An image' }]);
    for (const [index, expected] of [textBytes, binaryBytes].entries()) {
      const response = await fetch(`${base}/maps/${imported.map.id}/assets/${importedA.asset_ids[index]}`, { headers: { Authorization: `Bearer ${other.token}` } });
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
      assert.notEqual(importedA.asset_ids[index], index ? b.id : a.id);
    }
    assert.equal(JSON.parse(imported.map.tour_stops)[0].node_id, importedByLabel.get('leaf').id);
    const versions = await api('GET', `/maps/${imported.map.id}/versions`, undefined, 200, other.token);
    assert.equal(versions.versions.length, 1);
    await api('PUT', `/maps/${imported.map.id}/nodes/${importedA.id}`, { asset_ids: [], images: [], label: 'Changed' }, 200, other.token);
    const latest = await api('GET', `/maps/${imported.map.id}`, undefined, 200, other.token);
    const restored = await api('POST', `/maps/${imported.map.id}/rollback`, { version: 1, expectedVersion: latest.map.version }, 200, other.token);
    assert.deepEqual(restored.nodes.find((node) => node.id === importedA.id).asset_ids, importedA.asset_ids);
    assert.deepEqual(await api('GET', `/maps/${map.id}`), before, 'export/import never modifies the source');
  });

  await t.test('markdown export turns the whole project into one readable text file', async () => {
    for (const [auth, status] of [['', 401], [other.token, 404]]) {
      const response = await fetch(`${base}/maps/${map.id}/export?format=markdown`, { headers: auth ? { Authorization: `Bearer ${auth}` } : {} });
      assert.equal(response.status, status);
    }
    const unsupported = await fetch(`${base}/maps/${map.id}/export?format=pdf`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(unsupported.status, 400);

    const response = await fetch(`${base}/maps/${map.id}/export?format=markdown`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/markdown/);
    assert.match(response.headers.get('content-disposition'), /\.md/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const document = await response.text();
    assert.ok(document.startsWith('# Project & 🗺\n\nProject notes\n\n'));
    assert.match(document, /## Root\n/);
    assert.match(document, /### ⭐ A & "quoted"\n/);
    assert.match(document, /\*Starred · Task: Blocked · High priority · Due 2026-11-01 · Assigned to Sam\*/);
    assert.match(document, /# Notes\n\n- item\n\tIndented/);
    assert.match(document, /\*\*Files:\*\* Reference notes \(Résumé\.txt\), An image \(photo\.png\)/);
    assert.match(document, /#### leaf\n\n\*\*Files:\*\* Résumé\.txt/);
    assert.match(document, /## Cross-links\n\n- outside → A & "quoted" \(Related\)/);
    assert.ok(!document.includes('unused.txt'));
    assert.ok(document.indexOf('### ⭐ A & "quoted"') < document.indexOf('#### leaf'));
    assert.ok(document.indexOf('#### leaf') < document.indexOf('### b'));
  });

  await t.test('ordinary outlines gain a root; receipt retries do not duplicate imports', async () => {
    const plain = '<opml version="1.0"><head><title>Plain</title></head><body><outline text="One"/><outline text="Two"/></body></opml>';
    const id = randomUUID();
    const n = count();
    const first = await importFile(plain, 201, token, id);
    assert.equal(first.nodes.length, 3);
    assert.ok(first.nodes.every((node) => node.width === 0 && node.height === 0));
    assert.equal(first.edges.length, 2);
    assert.equal(first.nodes.find((node) => node.id === first.map.root_node_id).label, 'Plain');
    assert.equal((await importFile(plain, 201, token, id)).map.id, first.map.id);
    await importFile(plain.replace('One', 'New'), 409, token, id);
    assert.equal(count(), n + 1);
  });

  await t.test('files over the import limit are refused before they are sent', async () => {
    const n = count();
    const { hostname, port } = new URL(server.origin);
    const { status, body } = await new Promise((resolve, reject) => {
      const upload = request({ hostname, port, path: '/turbo/api/maps/import', method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'X-Import-Id': randomUUID(), 'Content-Length': 1.5 * 1024 ** 3 + 1 } }, async (response) => {
        resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(await response.toArray())) });
        upload.destroy();
      });
      upload.once('error', reject);
      upload.flushHeaders();
    });
    assert.equal(status, 413);
    assert.equal(body.error, 'OPML files must be at most 1.5 GiB, including attachments.');
    assert.equal(count(), n);
  });

  await t.test('invalid files, references, type policies and disk/DB failures leave no partial project or files', async () => {
    const n = count();
    const filenames = readdirSync(store.config.directory).sort();
    for (const bytes of ['', 'not xml', exported.replace('base64', 'url'), exported.replace('Reference notes', 'x'.repeat(181)), exported.replace(a.id, 'missing-file'),
      exported.replace('&quot;width&quot;:360', '&quot;width&quot;:-1')]) {
      await importFile(bytes, 400);
      assert.equal(count(), n);
      assert.deepEqual(readdirSync(store.config.directory).sort(), filenames);
    }
    const restricted = assets.createStore(db, { ...store.config, allowedTypes: ['text/plain'] });
    assert.throws(() => transfer.importProject(db, restricted, owner.user.id, Buffer.from(exported), randomUUID()), { status: 415 });
    const small = assets.createStore(db, { ...store.config, maxPerMap: 1 });
    assert.throws(() => transfer.importProject(db, small, owner.user.id, Buffer.from(exported), randomUUID()), { status: 413 });
    db.exec("CREATE TRIGGER fail_import BEFORE INSERT ON nodes BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
    await importFile(exported, 503);
    db.exec('DROP TRIGGER fail_import');
    assert.equal(count(), n);
    assert.deepEqual(readdirSync(store.config.directory).sort(), filenames);
    const io = require('node:fs');
    let writes = 0;
    const broken = assets.createStore(db, store.config, { ...io, writeFileSync(...args) {
      if (++writes === 2) throw new Error('disk full');
      return io.writeFileSync(...args);
    } });
    assert.throws(() => transfer.importProject(db, broken, owner.user.id, Buffer.from(exported), randomUUID()), /disk full/);
    assert.equal(count(), n);
    assert.deepEqual(readdirSync(store.config.directory).sort(), filenames);
  });

  await t.test('missing source bytes are named without blocking the export', async () => {
    const path = assets.filePath(store.config.directory, b.id);
    renameSync(path, `${path}.hold`);
    try {
      const response = await fetch(`${base}/maps/${map.id}/export`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      assert.match(JSON.parse(response.headers.get('x-turbo-notices'))[0], new RegExp(`missing from ${brand.name}’s storage: “photo\\.png” in “A & "quoted"”`));
      const document = await response.text();
      assert.doesNotMatch(document, /name="photo\.png"/);
      assert.match(document, /name="Résumé\.txt"/, 'every other file is still exported');
      const markdownResponse = await fetch(`${base}/maps/${map.id}/export?format=markdown`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(markdownResponse.status, 200, 'notes remain exportable without attachment bytes');
      assert.match(await markdownResponse.text(), /photo\.png/);
    } finally { renameSync(`${path}.hold`, path); }
  });

  await t.test('long Unicode filenames and missing tour targets survive transfers', async () => {
    const title = `${'x'.repeat(119)}🗺`;
    await api('PUT', `/maps/${map.id}`, { title });
    await api('DELETE', `/maps/${map.id}/nodes/leaf`);
    const response = await fetch(`${base}/maps/${map.id}/export`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-disposition').includes(encodeURIComponent(title)));
    const imported = await importFile(await response.text());
    const stops = JSON.parse(imported.map.tour_stops);
    assert.equal(imported.nodes.some((node) => node.id === stops[0].node_id), false);
    assert.notEqual(stops[0].node_id, 'leaf');
    assert.ok(db.prepare('SELECT 1 FROM node_positions WHERE node_id = ? AND map_id = ?').get(stops[0].node_id, imported.map.id));
    await api('PUT', `/maps/${imported.map.id}/tour`, { stops: stops.map((stop) => ({ ...stop, title: 'Still repairable' })), expectedStops: stops });
  });
});
