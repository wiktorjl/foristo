import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startApi } from './helpers/apiServer.mjs';

const require = createRequire(import.meta.url);
const assets = require('../server/assets');
const templates = require('../server/templates');

function fixture(t) {
  const temp = fs.mkdtempSync(join(tmpdir(), 'turbo-asset-unit-'));
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE maps(id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT 'owner');
    CREATE TABLE nodes(id TEXT PRIMARY KEY, map_id TEXT);
    CREATE TABLE version_changes(map_id TEXT, before_data TEXT, after_data TEXT);
    INSERT INTO maps(id) VALUES ('map');`);
  assets.initialize(db);
  templates.initialize(db);
  templates.initializeFiles(db);
  const config = assets.configuration({ TURBO_ASSET_DIR: temp, TURBO_ASSET_MAX_BYTES: '32', TURBO_ASSETS_PER_MAP: '2', TURBO_ASSETS_PER_NODE: '1', TURBO_ASSET_GRACE_SECONDS: '60' });
  t.after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
  return { temp, db, config, store: assets.createStore(db, config) };
}

test('server-generated ids, isolated paths, display names and bounded configuration', (t) => {
  const { temp, db, config } = fixture(t);
  const publicRoot = join(dirname(require.resolve('../server/assets')), '..', 'dist');
  assert.throws(() => assets.configuration({ TURBO_ASSET_DIR: publicRoot }), /outside frontend/);
  assert.throws(() => assets.createStore(db, config, { ...fs, realpathSync: () => publicRoot }), /outside frontend/);
  const ids = new Set(Array.from({ length: 100 }, () => assets.generatedId()));
  assert.equal(ids.size, 100);
  for (const id of ids) {
    assert.match(id, /^asset_[a-f0-9]{32}$/);
    assert.equal(dirname(assets.filePath(temp, id)), temp);
  }
  for (const id of ['../outside', '/tmp/file', 'asset_x', 'asset_' + 'a'.repeat(32) + '/..', 'a'.repeat(10000)]) {
    assert.throws(() => assets.filePath(temp, id), { status: 400 });
  }
  for (const name of ['', '.', '..', '../secret', 'a\\b', 'a\r\nb', 'a\u0000b', 'a\u202eb', 'x'.repeat(181)]) {
    assert.throws(() => assets.filename(name), { status: 400 });
  }
  assert.equal(assets.filename(' Résumé 💡.txt '), 'Résumé 💡.txt');
  for (const [key, value] of [['TURBO_ASSET_MAX_BYTES', '0'], ['TURBO_ASSET_MAX_BYTES', '26214401'],
    ['TURBO_ASSETS_PER_MAP', '10001'], ['TURBO_ASSETS_PER_NODE', '129'], ['TURBO_ASSET_GRACE_SECONDS', '59'], ['TURBO_ASSET_TYPES', 'application/javascript']]) {
    assert.throws(() => assets.configuration({ [key]: value }), new RegExp(key));
  }
});

const uploadedFiles = (directory) => fs.readdirSync(directory).filter((name) => name.endsWith('.blob'));

test('content detection, size/type quotas, atomic failures and file permissions', (t) => {
  const { temp, db, store, config } = fixture(t);
  for (const [data, type] of [[Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png'], [Buffer.from([255, 216, 255]), 'image/jpeg'],
    [Buffer.from('GIF89a'), 'image/gif'], [Buffer.from('RIFF1234WEBP'), 'image/webp'], [Buffer.from('%PDF-1.7'), 'application/pdf'],
    [Buffer.from('hello 💡'), 'text/plain'], [Buffer.from('<script>alert(1)</script>'), 'text/html'], [Buffer.from('<svg/>'), 'image/svg+xml']]) {
    assert.equal(assets.detectType(data), type);
  }
  assert.throws(() => store.upload('map', 'empty', Buffer.alloc(0)), { status: 400 });
  assert.throws(() => store.upload('map', 'large', Buffer.alloc(33)), { status: 413 });
  assert.throws(() => store.upload('map', 'photo.png', Buffer.from('<html>hi</html>')), { status: 415 });
  assert.throws(() => store.upload('map', 'text.txt', Buffer.from([0, 1, 2])), { status: 415 });
  assert.throws(() => store.upload('map', 'text.txt', Buffer.from([0xff, 0xff])), { status: 415 });
  const file = store.upload('map', 'untrusted.html', Buffer.from('safe text'));
  assert.equal(file.media_type, 'text/plain');
  assert.equal(fs.statSync(assets.filePath(temp, file.id)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(store.references('map', [file.id])), [file.id]);
  for (const refs of [null, file.id, [file.id, file.id], [assets.generatedId()]]) assert.throws(() => store.references('map', refs), { status: 400 });
  db.exec("INSERT INTO maps(id) VALUES ('other')");
  assert.throws(() => store.references('other', [file.id]), { status: 400 });
  db.exec("CREATE TRIGGER fail_asset BEFORE INSERT ON assets BEGIN SELECT RAISE(ABORT, 'injected sqlite failure'); END");
  assert.throws(() => store.upload('map', 'db.txt', Buffer.from('hello')), /injected sqlite failure/);
  assert.equal(uploadedFiles(temp).length, 1, 'a failed metadata insert removes its file');
  db.exec('DROP TRIGGER fail_asset');
  const broken = assets.createStore(db, config, { ...fs, fsyncSync() { throw new Error('injected disk failure'); } });
  assert.throws(() => broken.upload('map', 'disk.txt', Buffer.from('hello')), /injected disk failure/);
  assert.equal(uploadedFiles(temp).length, 1);
  store.upload('map', 'second.txt', Buffer.from('second'));
  assert.throws(() => store.upload('map', 'quota.txt', Buffer.from('third')), { status: 409 });
});

test('reclamation retains current and history references; deletion queues survive filesystem failure', (t) => {
  const { temp, db, store, config } = fixture(t);
  const a = store.upload('map', 'a.txt', Buffer.from('a'));
  const b = store.upload('map', 'b.txt', Buffer.from('b'));
  db.prepare('INSERT INTO nodes(id, map_id, asset_ids) VALUES (?, ?, ?)').run('node', 'map', JSON.stringify([a.id]));
  assert.throws(() => store.remove(a), { status: 409 });
  db.exec('DELETE FROM nodes');
  db.prepare('INSERT INTO version_changes VALUES (?, ?, ?)').run('map', JSON.stringify({ asset_ids: JSON.stringify([a.id]) }), null);
  assert.throws(() => store.remove(a), { status: 409 });
  db.exec('DELETE FROM version_changes');
  db.prepare('INSERT INTO version_changes VALUES (?, ?, ?)').run('map', null, JSON.stringify({ asset_ids: JSON.stringify([a.id]) }));
  assert.equal(store.reclaim('map').reclaimed, 0, 'new uploads have a grace period');
  assert.equal(store.reclaim('map', Date.now() + 61000).reclaimed, 1, 'only the unreferenced file is reclaimed');
  assert.equal(fs.existsSync(assets.filePath(temp, b.id)), false);
  assert.equal(fs.existsSync(assets.filePath(temp, a.id)), true);
  db.exec('DELETE FROM version_changes');
  db.exec("CREATE TRIGGER fail_delete BEFORE DELETE ON assets BEGIN SELECT RAISE(ABORT, 'delete failed'); END");
  assert.throws(() => store.remove(a), /delete failed/);
  assert.equal(fs.existsSync(assets.filePath(temp, a.id)), true);
  db.exec('DROP TRIGGER fail_delete');
  const broken = assets.createStore(db, config, { ...fs, unlinkSync() { throw new Error('volume unavailable'); } });
  assert.equal(broken.remove(a), 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM asset_deletions').get().n, 1);
  assert.equal(store.drain(), 0);
  assert.equal(fs.existsSync(assets.filePath(temp, a.id)), false);
  const orphan = assets.filePath(temp, assets.generatedId());
  fs.writeFileSync(orphan, 'orphan');
  const recent = assets.filePath(temp, assets.generatedId());
  fs.writeFileSync(recent, 'recent');
  fs.utimesSync(orphan, new Date(0), new Date(0));
  fs.writeFileSync(join(temp, 'unrelated.txt'), 'keep');
  store.maintenance();
  assert.equal(fs.existsSync(orphan), false);
  assert.equal(fs.existsSync(recent), true);
  assert.equal(fs.existsSync(join(temp, 'unrelated.txt')), true);
  const projectFile = store.upload('map', 'project.txt', Buffer.from('project bytes'));
  db.exec("DELETE FROM maps WHERE id = 'map'");
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assets').get().n, 0);
  assert.equal(broken.drain(), 1, 'map cascade queues file cleanup durably');
  assert.equal(fs.existsSync(assets.filePath(temp, projectFile.id)), true);
  assert.equal(assets.createStore(db, config).drain(), 0, 'a new store retries pending project cleanup');
  assert.equal(fs.existsSync(assets.filePath(temp, projectFile.id)), false);
});

test('authenticated asset APIs, prefixes, history, restart durability and project cleanup', { timeout: 30000 }, async (t) => {
  const temp = fs.mkdtempSync(join(tmpdir(), 'turbo-asset-api-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/apps/turbo/', TURBO_ASSET_MAX_BYTES: '1024', TURBO_ASSET_GRACE_SECONDS: '60' });
  let server, db, origin;
  async function start() {
    server = await startApi();
    db = server.db;
    origin = server.origin;
  }
  async function stop() {
    await server.close();
  }
  t.after(async () => { await stop(); fs.rmSync(temp, { recursive: true, force: true }); });
  await start();
  let token = '';
  async function req(method, path, data, status = 200, auth = token, raw = false) {
    const response = await fetch(`${origin}${path}`, { method, headers: {
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      'Content-Type': raw ? 'application/octet-stream' : 'application/json',
      ...(raw ? { 'X-File-Name': encodeURIComponent('Résumé 💡.txt') } : {})
    }, ...(data === undefined ? {} : { body: raw ? data : JSON.stringify(data) }) });
    assert.equal(response.status, status, `${method} ${path}: ${response.status !== status ? await response.text() : ''}`);
    return response;
  }
  const api = async (...args) => (await req(...args)).json();
  token = (await api('POST', '/api/auth/signup', { username: 'asset-owner', password: 'password123' }, 201)).token;
  const other = (await api('POST', '/api/auth/signup', { username: 'asset-other', password: 'password123' }, 201)).token;
  const { map } = await api('POST', '/api/maps', { title: 'With files' }, 201);
  const root = `/apps/turbo/api/maps/${map.id}`;
  let file;
  await t.test('unauthenticated and cross-account upload/list/reclaim fail before accepting bytes', async () => {
    for (const [auth, status] of [['', 401], [other, 404]]) {
      await req('POST', `${root}/assets`, Buffer.from('hello'), status, auth, true);
      await req('GET', `${root}/assets`, undefined, status, auth);
      await req('POST', `${root}/assets/reclaim`, undefined, status, auth);
    }
    assert.equal(uploadedFiles(process.env.TURBO_ASSET_DIR).length, 0);
  });
  await t.test('uploads enforce raw byte limits, content allowlist and safe display names', async () => {
    await req('POST', `${root}/assets`, Buffer.alloc(1025, 97), 413, token, true);
    await req('POST', `${root}/assets`, Buffer.from('<svg onload="alert(1)"/>'), 415, token, true);
    await req('POST', `${root}/assets`, Buffer.from('<html>active</html>'), 415, token, true);
    await req('POST', `${root}/assets`, Buffer.from([0, 1, 2]), 415, token, true);
    await req('POST', `${root}/assets`, Buffer.alloc(0), 400, token, true);
    const encoded = await fetch(`${origin}${root}/assets`, { method: 'POST', headers: { Authorization: `Bearer ${token}`,
      'X-File-Name': 'notes.txt', 'Content-Encoding': 'gzip' }, body: 'compressed data' });
    assert.equal(encoded.status, 415);
    for (const name of ['..%2Fsecret.txt', '%00.txt', '%E0%A4%A', 'a%0d%0ab']) {
      const response = await fetch(`${origin}${root}/assets`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-File-Name': name }, body: 'data' });
      assert.equal(response.status, 400);
    }
    file = (await api('POST', `${root}/assets`, Buffer.from('hello asset'), 201, token, true)).asset;
    assert.match(file.id, /^asset_[a-f0-9]{32}$/);
    assert.equal(Object.hasOwn(file, 'path'), false);
    assert.equal(file.name, 'Résumé 💡.txt');
    assert.equal(file.download_url, `${root}/assets/${file.id}`);
    const listing = await api('GET', `${root}/assets`);
    assert.equal(listing.assets.length, 1);
    assert.equal(listing.limits.maxBytes, 1024);
  });
  await t.test('legacy receipts are verified against the original upload before accepting retries', async () => {
    const upload = (body) => fetch(`${origin}${root}/assets`, { method: 'POST', body, headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream',
      'X-File-Name': 'legacy.txt', 'X-Upload-Id': 'legacy-test' } });
    const original = await upload('first');
    assert.equal(original.status, 201);
    const { asset } = await original.json();
    db.prepare('UPDATE asset_upload_receipts SET content_hash=NULL WHERE asset_id=?').run(asset.id);
    assert.equal((await upload('other')).status, 409);
    assert.equal((await upload('first')).status, 200);
    await req('DELETE', asset.download_url);
  });

  await t.test('every direct download/delete is authenticated, scoped, and traversal resistant', async () => {
    for (const [auth, status] of [['', 401], [other, 404]]) {
      for (const method of ['GET', 'HEAD', 'DELETE']) await req(method, file.download_url, undefined, status, auth);
    }
    const otherMap = (await api('GET', '/api/maps', undefined, 200, other)).maps[0];
    await req('GET', `/api/maps/${otherMap.id}/assets/${file.id}`, undefined, 404, other);
    for (const id of ['invalid', '..%2Fsecret', 'asset_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.blob']) await req('GET', `${root}/assets/${id}`, undefined, 400);
    const response = await req('GET', file.download_url);
    assert.equal(await response.text(), 'hello asset');
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-disposition'), /^attachment;/);
    assert.match(response.headers.get('content-security-policy'), /sandbox/);
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
    await req('GET', `/api/maps/${map.id}/assets/${file.id}`); // proxy-stripped prefix
    await req('GET', `/uploads/${file.id}.blob`, undefined, 404, '');
    await req('GET', `/assets/${file.id}.blob`, undefined, 404, '');
  });
  let child, attachedVersion;
  await t.test('references save atomically, survive node deletion/undo and protect history files', async () => {
    child = (await api('POST', `${root}/nodes`, { label: 'file node', emphasis: 'strong', icon: 'idea', asset_ids: [file.id], attachment_labels: { [file.id]: 'Research notes' }, parentNodeId: map.root_node_id }, 201)).node;
    assert.deepEqual(child.asset_ids, [file.id]);
    assert.deepEqual(child.attachment_labels, { [file.id]: 'Research notes' });
    attachedVersion = (await api('GET', root)).map.version;
    assert.deepEqual((await api('GET', '/api/maps')).allNodes.find((n) => n.id === child.id).asset_ids, [file.id]);
    assert.deepEqual((await api('GET', '/api/maps')).allNodes.find((n) => n.id === child.id).attachment_labels, child.attachment_labels);
    await req('DELETE', file.download_url, undefined, 409);
    for (const refs of [null, [file.id, file.id], [assets.generatedId()], ['../../bad']]) await req('PUT', `${root}/nodes/${child.id}`, { asset_ids: refs }, 400);
    for (const labels of [null, [], { [assets.generatedId()]: 'Other map' }, { [file.id]: '' },
      { [file.id]: 'x'.repeat(181) }, { [file.id]: 'line\nbreak' }, { [file.id]: 12 }]) {
      await req('PUT', `${root}/nodes/${child.id}`, { attachment_labels: labels }, 400);
      await req('POST', `${root}/nodes`, { asset_ids: [file.id], attachment_labels: labels }, 400);
    }
    await req('PUT', `${root}/nodes/${child.id}`, { attachment_labels: { [file.id]: 'Unauthorized' } }, 401, '');
    await req('PUT', `${root}/nodes/${child.id}`, { attachment_labels: { [file.id]: 'Unauthorized' } }, 404, other);
    await req('POST', `/api/maps/${(await api('GET', '/api/maps', undefined, 200, other)).maps[0].id}/nodes`, { asset_ids: [file.id] }, 400, other);
    assert.equal((await api('GET', root)).map.version, attachedVersion);
    await api('DELETE', `${root}/nodes/${child.id}`);
    await req('DELETE', file.download_url, undefined, 409);
    assert.equal((await api('POST', `${root}/assets/reclaim`)).reclaimed, 0);
    await req('GET', file.download_url);
    const undo = await api('POST', `${root}/nodes`, { ...child }, 201);
    assert.deepEqual(undo.node.asset_ids, [file.id]);
    assert.deepEqual(undo.node.attachment_labels, child.attachment_labels);
    assert.equal(undo.node.emphasis, 'strong');
    assert.equal(undo.node.icon, 'idea');
    const detached = await api('PUT', `${root}/nodes/${child.id}`, { asset_ids: [] });
    assert.deepEqual(detached.node.asset_ids, []);
    assert.deepEqual(detached.node.attachment_labels, {}, 'detaching prunes reference labels');
    assert.equal(detached.node.emphasis, 'strong');
    assert.equal(detached.node.icon, 'idea');
    await req('DELETE', file.download_url, undefined, 409);
  });
  await t.test('inline turbo-asset:// image links in note Markdown protect files from deletion and reclamation', async () => {
    const inline = (await api('POST', `${root}/assets`, 'inline image bytes', 201, token, {
      'Content-Type': 'application/octet-stream', 'X-File-Name': 'inline.txt'
    })).asset;
    const noteNode = (await api('POST', `${root}/nodes`, {
      label: 'Inline image note',
      description: `Embedded ![diagram](turbo-asset://${inline.id})`,
      parentNodeId: map.root_node_id
    }, 201)).node;
    await req('DELETE', inline.download_url, undefined, 409);
    assert.equal((await api('POST', `${root}/assets/reclaim`)).reclaimed, 0);
    // Even after editing the description to remove the link, version history keeps it protected.
    await api('PUT', `${root}/nodes/${noteNode.id}`, { description: 'Removed image' });
    await req('DELETE', inline.download_url, undefined, 409);
  });
  await t.test('legacy deltas without references restore empty references; later versions retain valid downloads', async () => {
    // Model pre-upgrade history by removing the newly added key from baseline JSON.
    db.prepare("UPDATE version_changes SET after_data = json_remove(after_data, '$.asset_ids', '$.attachment_labels') WHERE map_id = ? AND version = 1").run(map.id);
    let head = (await api('GET', root)).map.version;
    const legacy = await api('POST', `${root}/rollback`, { version: 1, expectedVersion: head });
    assert.deepEqual(legacy.nodes[0].asset_ids, []);
    assert.deepEqual(legacy.nodes[0].attachment_labels, {});
    await req('DELETE', file.download_url, undefined, 409);
    const restored = await api('POST', `${root}/rollback`, { version: attachedVersion, expectedVersion: legacy.map.version });
    assert.deepEqual(restored.nodes.find((n) => n.id === child.id).asset_ids, [file.id]);
    assert.deepEqual(restored.nodes.find((n) => n.id === child.id).attachment_labels, child.attachment_labels);
    assert.equal(restored.nodes.find((n) => n.id === child.id).emphasis, 'strong');
    assert.equal(restored.nodes.find((n) => n.id === child.id).icon, 'idea');
    await req('GET', file.download_url);
  });
  await t.test('SQLite and missing-file failures are actionable and do not leave partial references', async () => {
    const filesBefore = uploadedFiles(process.env.TURBO_ASSET_DIR);
    db.exec("CREATE TRIGGER fail_asset_insert BEFORE INSERT ON assets BEGIN SELECT RAISE(ABORT, 'injected'); END");
    await req('POST', `${root}/assets`, Buffer.from('fail'), 503, token, true);
    assert.deepEqual(uploadedFiles(process.env.TURBO_ASSET_DIR), filesBefore);
    db.exec('DROP TRIGGER fail_asset_insert');
    const version = (await api('GET', root)).map.version;
    db.exec("CREATE TRIGGER fail_node_update BEFORE UPDATE ON nodes BEGIN SELECT RAISE(ABORT, 'injected'); END");
    await req('PUT', `${root}/nodes/${child.id}`, { asset_ids: [] }, 500);
    db.exec('DROP TRIGGER fail_node_update');
    const graph = await api('GET', root);
    assert.equal(graph.map.version, version);
    assert.deepEqual(graph.nodes.find((n) => n.id === child.id).asset_ids, [file.id]);
    const target = assets.filePath(process.env.TURBO_ASSET_DIR, file.id);
    fs.renameSync(target, `${target}.backup`);
    await req('GET', file.download_url, undefined, 503);
    fs.renameSync(`${target}.backup`, target);
  });
  await t.test('restart preserves bytes/references and active content is always an inert download', async () => {
    await stop();
    process.env.TURBO_ASSET_TYPES = 'text/plain,text/html,image/svg+xml';
    await start();
    assert.equal(await (await req('GET', file.download_url)).text(), 'hello asset');
    assert.deepEqual((await api('GET', root)).nodes.find((n) => n.id === child.id).asset_ids, [file.id]);
    assert.deepEqual((await api('GET', root)).nodes.find((n) => n.id === child.id).attachment_labels, child.attachment_labels);
    for (const content of ['<html><script>alert(1)</script></html>', '<svg onload="alert(1)"/>']) {
      const active = (await api('POST', `${root}/assets`, Buffer.from(content), 201, token, true)).asset;
      const response = await req('GET', active.download_url);
      assert.equal(response.headers.get('content-type'), 'application/octet-stream');
      assert.match(response.headers.get('content-disposition'), /^attachment;/);
      assert.match(response.headers.get('content-security-policy'), /sandbox/);
      assert.equal(await response.text(), content);
      await api('DELETE', active.download_url);
    }
  });
  await t.test('display labels are per-node content and never change the stored download filename', async () => {
    const shared = (await api('POST', `${root}/nodes`, { label: 'Another reference', asset_ids: [file.id],
      attachment_labels: { [file.id]: 'Independent label' } }, 201)).node;
    const renamed = await api('PUT', `${root}/nodes/${child.id}`, { attachment_labels: { [file.id]: ' Renamed brief ' } });
    assert.deepEqual(renamed.node.attachment_labels, { [file.id]: 'Renamed brief' });
    const graph = await api('GET', root);
    assert.deepEqual(graph.nodes.find((n) => n.id === shared.id).attachment_labels, { [file.id]: 'Independent label' });
    assert.equal((await api('GET', `${root}/assets`)).assets.find((asset) => asset.id === file.id).name, file.name);
    assert.ok((await req('GET', file.download_url)).headers.get('content-disposition').includes(encodeURIComponent(file.name)));
    const restored = await api('POST', `${root}/rollback`, { version: attachedVersion, expectedVersion: graph.map.version });
    assert.deepEqual(restored.nodes.find((n) => n.id === child.id).attachment_labels, child.attachment_labels);
  });
  await t.test('restoring a matching stopped SQLite/files backup preserves version downloads', async () => {
    const previousDb = process.env.TURBO_DB_PATH;
    const previousFiles = process.env.TURBO_ASSET_DIR;
    await stop();
    const restoredDirectory = join(temp, 'restored');
    fs.mkdirSync(restoredDirectory);
    process.env.TURBO_DB_PATH = join(restoredDirectory, 'test.db');
    process.env.TURBO_ASSET_DIR = join(restoredDirectory, 'files');
    fs.copyFileSync(previousDb, process.env.TURBO_DB_PATH);
    fs.cpSync(previousFiles, process.env.TURBO_ASSET_DIR, { recursive: true });
    await start();
    let current = await api('GET', root);
    current = await api('POST', `${root}/rollback`, { version: 1, expectedVersion: current.map.version });
    const restored = await api('POST', `${root}/rollback`, { version: attachedVersion, expectedVersion: current.map.version });
    assert.deepEqual(restored.nodes.find((n) => n.id === child.id).asset_ids, [file.id]);
    assert.equal(await (await req('GET', file.download_url)).text(), 'hello asset');
  });
  await t.test('abandoned uploads reclaim after grace; project deletion removes every retained file', async () => {
    const unused = (await api('POST', `${root}/assets`, Buffer.from('unused'), 201, token, true)).asset;
    db.prepare('UPDATE assets SET created_at = ? WHERE id = ?').run(new Date(0).toISOString(), unused.id);
    assert.equal((await api('POST', `${root}/assets/reclaim`)).reclaimed, 1);
    await req('GET', unused.download_url, undefined, 404);
    db.exec("CREATE TRIGGER fail_map_delete BEFORE DELETE ON maps BEGIN SELECT RAISE(ABORT, 'injected delete failure'); END");
    await req('DELETE', root, undefined, 503);
    assert.equal((await api('GET', root)).map.id, map.id);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM asset_deletions').get().n, 0);
    await req('GET', file.download_url);
    db.exec('DROP TRIGGER fail_map_delete');
    await api('DELETE', root);
    assert.equal(uploadedFiles(process.env.TURBO_ASSET_DIR).length, 0);
    for (const table of ['assets', 'version_changes', 'map_versions']) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE map_id = ?`).get(map.id).n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM asset_deletions').get().n, 0);
    await req('GET', file.download_url, undefined, 404);
  });
});
