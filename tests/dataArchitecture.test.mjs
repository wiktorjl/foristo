import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { copyFileSync, statSync, unlinkSync, utimesSync, mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { scryptSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
process.env.TURBO_DB_PATH = ':memory:';
process.env.TURBO_SEED_DEMO = '0';
process.env.TURBO_SCRYPT_N = '16384';
const { createDatabase } = require('../server/db');
const history = require('../server/history');
const hierarchy = require('../server/hierarchy');
const assets = require('../server/assets');
const { pruneHistory, pruneHistoryStep } = require('../server/historyRetention');
const { createBackup, retainBackups } = require('../server/backups');
const { acquireBackupLock } = require('../server/backupLock');
const { migrate } = require('../server/migrations');
const passwords = require('../server/passwords');
const { startHistoryMaintenance, retentionPolicy } = require('../server/historyMaintenance');
const { ideaDefaults, normalizeIdeaFields, publicIdea, storedIdea } = require('../shared/ideaFields.mjs');
const { nodeStatements } = require('../server/nodeRecords');
const { reconcile } = require('../server/derivedSchema');

function setup(t, disk = false) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-data-architecture-'));
  const filename = disk ? join(directory, 'live.db') : ':memory:';
  const env = { TURBO_SEED_DEMO: '0', TURBO_ASSET_DIR: join(directory, 'uploads') };
  const db = createDatabase(filename, { env, release: {} });
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  const now = new Date().toISOString();
  db.prepare('INSERT INTO users(id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run('owner', 'owner', 'test', now);
  db.prepare('INSERT INTO maps(id, user_id, title, root_node_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('map', 'owner', 'Map', 'root', now, now);
  db.prepare('INSERT INTO nodes(id, map_id, label, is_root, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)').run('root', 'map', 'Root', now, now);
  history.ensureBaseline(db, 'map');
  const change = (run, options = {}) => {
    db.exec('BEGIN IMMEDIATE');
    try { history.beginRevision(db, 'map', 'Test edit'); run(); history.finishRevision(db, 'map', options); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    assert.equal(db.prepare("SELECT content_fingerprint FROM maps WHERE id = 'map'").get().content_fingerprint, history.recomputeFingerprint(db, 'map'));
    return db.prepare("SELECT version FROM maps WHERE id = 'map'").get().version;
  };
  const state = () => ({
    nodes: db.prepare("SELECT id, label, description, is_starred, color, asset_ids FROM nodes WHERE map_id = 'map' ORDER BY id").all(),
    edges: db.prepare("SELECT id, source_node_id, target_node_id, kind, sort_order FROM edges WHERE map_id = 'map' ORDER BY id").all(),
    tour: db.prepare("SELECT tour_stops FROM maps WHERE id = 'map'").get().tour_stops
  });
  return { directory, filename, db, env, change, state };
}

test('incremental fingerprints agree with full recomputation across edits, undo, rollback and deletions', (t) => {
  const { db, change } = setup(t);
  const initial = db.prepare("SELECT content_fingerprint FROM maps WHERE id = 'map'").get().content_fingerprint;
  change(() => {
    for (let i = 0; i < 100; i++) db.prepare("INSERT INTO nodes(id, map_id, label, created_at, updated_at) VALUES (?, 'map', ?, '2026-01-01', '2026-01-01')").run(`n${i}`, `Idea ${i}`);
  });
  for (let i = 0; i < 20; i++) change(() => db.prepare('UPDATE nodes SET description = ?, color = ? WHERE id = ?').run(`Notes ${i}`, i % 2 ? 'amber' : 'default', `n${i}`));
  change(() => hierarchy.putEdge(db, { id: 'map', root_node_id: 'root' }, { id: 'edge', source_node_id: 'root', target_node_id: 'n1', kind: 'hierarchy' }, '2026-01-01'));
  change(() => db.prepare("UPDATE maps SET tour_stops = ? WHERE id = 'map'").run(JSON.stringify(['root', 'n1'])));
  change(() => db.prepare("UPDATE maps SET tour_stops = '[]' WHERE id = 'map'").run(), { reuseVersion: true });
  change(() => db.prepare("DELETE FROM nodes WHERE id != 'root'").run(), { reuseVersion: true });
  assert.equal(db.prepare("SELECT content_fingerprint FROM maps WHERE id = 'map'").get().content_fingerprint, initial);
  assert.equal(db.prepare("SELECT version FROM maps WHERE id = 'map'").get().version, 1, 'Undo returns to the original content version');
  history.rollback(db, 'map', 2, 1);
  assert.equal(db.prepare("SELECT content_fingerprint FROM maps WHERE id = 'map'").get().content_fingerprint, history.recomputeFingerprint(db, 'map'));
});

test('idea defaults and shared normalization keep public and stored contracts consistent', () => {
  const first = ideaDefaults();
  first.asset_ids.push('local-file');
  first.attachment_labels.local = 'local label';
  assert.deepEqual(ideaDefaults().asset_ids, []);
  assert.deepEqual(ideaDefaults().attachment_labels, {});
  const normalized = normalizeIdeaFields({ label: 'Idea', description: '**Note**', color: 'amber', emphasis: 'strong', icon: 'goal',
    width: 340, height: 180, is_starred: true, asset_ids: ['file'], images: [], attachment_labels: { file: 'Context' },
    task: { status: 'done', priority: 'high', due_date: '2026-12-01', assignee: 'Ada' } });
  const stored = storedIdea(normalized);
  assert.equal(typeof stored.asset_ids, 'string');
  assert.equal(typeof stored.task, 'string');
  const roundTrip = publicIdea(stored);
  for (const [key, value] of Object.entries(normalized)) assert.deepEqual(roundTrip[key], value, key);
  assert.equal(normalizeIdeaFields({}, { color: 'legacy-accent' }).color, 'legacy-accent', 'omitted accent keeps a historical value');
  assert.equal(normalizeIdeaFields({ color: 'legacy-accent' }, {}, { legacyColors: true }).color, 'default', 'imports normalize old accents');
  for (const invalid of [{ emphasis: 'bold' }, { icon: 'unsafe' }, { width: -1 }, { task: { status: 'unknown' } }, { label: 'x'.repeat(513) }, { images: {} }]) {
    assert.throws(() => normalizeIdeaFields(invalid), { status: 400 });
  }
});

test('registry-generated writes preserve identity and creation metadata and reject cross-project upserts', (t) => {
  const { db, change } = setup(t);
  const writes = nodeStatements(db);
  const original = db.prepare("SELECT * FROM nodes WHERE id='root'").get();
  change(() => writes.update({ ...original, label: 'Changed', created_at: '2020-01-01T00:00:00.000Z', is_root: 0, content_revision: 999 }));
  const updated = db.prepare("SELECT * FROM nodes WHERE id='root'").get();
  assert.equal(updated.label, 'Changed');
  assert.equal(updated.created_at, original.created_at);
  assert.equal(updated.is_root, 1);
  assert.equal(updated.content_revision, original.content_revision + 1);
  db.exec("INSERT INTO maps(id,user_id,title,created_at,updated_at) VALUES ('other','owner','Other','','')");
  assert.equal(writes.upsert({ ...updated, map_id: 'other', label: 'Hijacked' }).changes, 0);
  assert.equal(db.prepare("SELECT label FROM nodes WHERE id='root'").get().label, 'Changed');
});

test('content revisions ignore layout, advance on content and survive deletion/restoration', (t) => {
  const { db, change } = setup(t);
  const revision = () => db.prepare("SELECT content_revision FROM nodes WHERE id = 'root'").get().content_revision;
  const initial = revision();
  change(() => db.exec("UPDATE nodes SET x = 42, y = 30, detail_view_mode = 'raw' WHERE id = 'root'"));
  assert.equal(revision(), initial);
  const version = change(() => db.exec("UPDATE nodes SET description = 'edited' WHERE id = 'root'"));
  assert.equal(revision(), initial + 1);
  history.rollback(db, 'map', 1, version);
  assert.equal(revision(), initial + 2);
  const childVersion = change(() => db.exec("INSERT INTO nodes(id,map_id,label,created_at,updated_at) VALUES ('child','map','Child','2026-01-01','2026-01-01')"));
  const childRevision = db.prepare("SELECT content_revision FROM nodes WHERE id='child'").get().content_revision;
  const deletedVersion = change(() => db.exec("DELETE FROM nodes WHERE id='child'"));
  history.rollback(db, 'map', childVersion, deletedVersion);
  assert.equal(db.prepare("SELECT content_revision FROM nodes WHERE id='child'").get().content_revision, childRevision + 1);
});

test('text history groups one editing session and ends at another writer, formatting or undo', (t) => {
  const { db, change } = setup(t);
  const save = (text, groupKey = 'session-a') => change(() => db.prepare("UPDATE nodes SET description = ? WHERE id='root'").run(text), { groupKey });
  const first = save('a');
  assert.equal(save('ab'), first);
  assert.equal(save('abc'), first);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM map_versions WHERE map_id='map'").get().n, 2);
  const delta = db.prepare("SELECT * FROM version_changes WHERE map_id='map' AND version=?").get(first);
  assert.equal(JSON.parse(delta.before_data).description, '');
  assert.equal(JSON.parse(delta.after_data).description, 'abc');
  const second = save('abcd', 'session-b');
  assert.notEqual(second, first);
  const third = change(() => db.exec("UPDATE nodes SET color = 'amber' WHERE id='root'"), { groupKey: 'session-b' });
  assert.notEqual(save('abcde', 'session-b'), third);
  change(() => db.exec("UPDATE nodes SET description='abcd' WHERE id='root'"), { reuseVersion: true });
  const before = db.prepare("SELECT version FROM maps WHERE id='map'").get().version;
  assert.notEqual(save('abcdef', 'session-b'), before);
});

test('sustained typing saved every five seconds shares one version until a pause longer than the idle window', (t) => {
  const { db, change } = setup(t);
  const start = Date.now();
  const versions = () => db.prepare("SELECT COUNT(*) AS n FROM map_versions WHERE map_id='map'").get().n - 1;
  for (let seconds = 0; seconds <= 55; seconds += 5) {
    change(() => db.prepare("UPDATE nodes SET description = ? WHERE id='root'").run('x'.repeat(seconds + 1)), { groupKey: 'typing', now: start + seconds * 1000 });
  }
  assert.equal(versions(), 1, 'twelve saves five seconds apart make one version');
  change(() => db.prepare("UPDATE nodes SET description = 'after a pause' WHERE id='root'").run(), { groupKey: 'typing', now: start + 55000 + 16000 });
  assert.equal(versions(), 2, 'a pause longer than the idle window starts a new version');
});

for (const batch of [1, 3, 200]) test(`retention rebases branched history in rounds of ${batch} while preserving every retained state and current content`, (t) => {
  const { db, change, state } = setup(t);
  const states = new Map([[1, state()]]);
  for (let i = 1; i <= 9; i++) {
    const version = change(() => db.prepare("UPDATE nodes SET description = ? WHERE id='root'").run(`text ${i}`));
    states.set(version, state());
  }
  change(() => db.prepare("UPDATE nodes SET description = ? WHERE id='root'").run('text 3'), { reuseVersion: true });
  for (let i = 10; i <= 14; i++) {
    const version = change(() => db.prepare("UPDATE nodes SET description = ?, color = 'amber' WHERE id='root'").run(`branch ${i}`));
    states.set(version, state());
  }
  const now = Date.now();
  for (const { version } of db.prepare("SELECT version FROM map_versions WHERE map_id='map'").all()) {
    const age = version < 5 ? 100 * 86400000 : (version % 3 + 2) * 86400000;
    db.prepare("UPDATE map_versions SET created_at = ? WHERE map_id='map' AND version=?").run(new Date(now - age).toISOString(), version);
  }
  const before = state();
  const result = pruneHistory(db, 'map', { now, allHours: 0, hourlyDays: 0, dailyDays: 90, batch });
  assert.ok(result.removed > 0);
  assert.equal(pruneHistory(db, 'map', { now, allHours: 0, hourlyDays: 0, dailyDays: 90, batch }).removed, 0, 'a finished pass is stable');
  assert.deepEqual(state(), before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM map_versions WHERE map_id='map' AND parent_version IS NULL").get().n, 1);
  assert.equal(db.prepare("SELECT 1 FROM map_versions WHERE map_id='map' AND version=1").get(), undefined, 'old baseline is replaced, not pinned forever');
  const retained = db.prepare("SELECT version FROM map_versions WHERE map_id='map' ORDER BY version").all();
  for (const { version } of retained) {
    const current = db.prepare("SELECT version FROM maps WHERE id='map'").get().version;
    if (current !== version) history.rollback(db, 'map', version, current);
    assert.deepEqual(state(), states.get(version), `retained version ${version} restores exactly`);
  }
});

test('retention rounds are bounded and take the write lock before reading', (t) => {
  const { db, change, filename } = setup(t, true);
  for (let i = 0; i < 40; i++) change(() => db.prepare("UPDATE nodes SET description = ? WHERE id='root'").run(`text ${i}`));
  db.exec("UPDATE map_versions SET created_at = '2020-01-01T00:00:00.000Z'");
  const policy = { allHours: 24, hourlyDays: 7, dailyDays: 90, batch: 10 };
  const other = new DatabaseSync(filename);
  other.exec('PRAGMA busy_timeout = 0');
  const original = db.exec.bind(db);
  const statements = [];
  db.exec = (sql) => { statements.push(sql); return original(sql); };
  const step = pruneHistoryStep(db, 'map', policy);
  db.exec = original;
  assert.equal(statements[0], 'BEGIN IMMEDIATE');
  assert.equal(step.removed, 10);
  assert.ok(step.remaining > 0);
  assert.equal(db.isTransaction, false, 'the lock is released between rounds');
  other.exec("UPDATE nodes SET label = 'other writer' WHERE id = 'root'");
  other.close();
});

// tests/fixtures/release-cdaf057.db was written by the server at commit cdaf057
// (tests/fixtures/makeReleaseDatabase.mjs). Every other test starts from an empty
// database; this one starts from what an installed release left behind.
test('a database written by the previous release opens, keeps its content and keeps recording history and revisions', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-previous-release-'));
  const filename = join(directory, 'turbo.db');
  copyFileSync(new URL('./fixtures/release-cdaf057.db', import.meta.url), filename);
  const db = createDatabase(filename, { env: { TURBO_SEED_DEMO: '0' }, release: { buildId: 'next' } });
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  const note = () => db.prepare("SELECT description, content_revision FROM nodes WHERE id = 'a'").get();
  assert.equal(note().description, 'Edited before the upgrade.');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM map_versions WHERE map_id = 'fixture-map'").get().n, 3);
  const before = db.prepare("SELECT version FROM maps WHERE id = 'fixture-map'").get().version;
  const revision = note().content_revision;
  db.exec('BEGIN IMMEDIATE');
  history.beginRevision(db, 'fixture-map', 'Edit after upgrade');
  db.prepare("UPDATE nodes SET description = 'Edited after the upgrade.' WHERE id = 'a'").run();
  history.finishRevision(db, 'fixture-map', {});
  db.exec('COMMIT');
  const version = db.prepare("SELECT version FROM maps WHERE id = 'fixture-map'").get().version;
  assert.ok(version > before);
  assert.equal(note().content_revision, revision + 1);
  assert.equal(db.prepare("SELECT content_fingerprint FROM maps WHERE id = 'fixture-map'").get().content_fingerprint, history.recomputeFingerprint(db, 'fixture-map'));
  history.rollback(db, 'fixture-map', before, version);
  assert.equal(note().description, 'Edited before the upgrade.');
});

test('objects derived from the idea-field registry are rebuilt when an existing database was built from an older registry', (t) => {
  const { db, change } = setup(t);
  assert.equal(reconcile(db).changed, false, 'a current database is left alone');
  // Simulate a database built before the registry had `width`, `height` and a
  // fingerprint of its content: stale triggers, missing columns, stale hashes.
  for (const name of ['version_node_insert', 'version_node_update', 'version_node_delete', 'node_revision_insert', 'node_revision_update']) db.exec(`DROP TRIGGER ${name}`);
  db.exec('ALTER TABLE nodes DROP COLUMN width; ALTER TABLE nodes DROP COLUMN height;');
  db.exec(`CREATE TRIGGER version_node_update AFTER UPDATE ON nodes WHEN EXISTS (SELECT 1 FROM version_context WHERE map_id = NEW.map_id) AND OLD.label IS NOT NEW.label BEGIN
    INSERT INTO version_changes (map_id, version, entity_type, entity_id, before_data, after_data) SELECT NEW.map_id, version, 'node', NEW.id, json_object('label', OLD.label), json_object('label', NEW.label) FROM version_context WHERE map_id = NEW.map_id; END`);
  db.exec("UPDATE schema_state SET value = 'older' WHERE key IN ('triggers', 'content')");
  db.exec("UPDATE maps SET content_fingerprint = 'v2:stale' WHERE id = 'map'");
  const result = reconcile(db);
  assert.deepEqual(result.addedColumns.sort(), ['height', 'width']);
  assert.equal(db.prepare("SELECT content_fingerprint FROM maps WHERE id = 'map'").get().content_fingerprint, history.recomputeFingerprint(db, 'map'));
  const revision = () => db.prepare("SELECT content_revision FROM nodes WHERE id = 'root'").get().content_revision;
  const before = revision();
  const version = change(() => db.prepare("UPDATE nodes SET description = 'after rebuild', width = 120 WHERE id = 'root'").run());
  assert.equal(revision(), before + 1, 'content changes advance the revision again');
  const recorded = JSON.parse(db.prepare("SELECT after_data FROM version_changes WHERE map_id = 'map' AND version = ? AND entity_type = 'node'").get(version).after_data);
  assert.equal(recorded.description, 'after rebuild');
  assert.equal(recorded.width, 120, 'every registry history field is recorded');
  assert.equal(reconcile(db).changed, false);
});

test('endpoint indexes and local validation enforce parenting even when promoting an older cross-link', (t) => {
  const { db, change } = setup(t);
  const indexes = db.prepare("PRAGMA index_list('edges')").all().map((row) => row.name);
  assert.ok(indexes.includes('idx_edges_source_node_id'));
  assert.ok(indexes.includes('idx_edges_target_node_id'));
  change(() => db.exec("INSERT INTO nodes(id,map_id,label,created_at,updated_at) VALUES ('a','map','A','',''), ('b','map','B','','')"));
  const put = (edge) => change(() => hierarchy.putEdge(db, { id: 'map', root_node_id: 'root' }, edge, '2026-01-01'));
  put({ id: 'cross', source_node_id: 'a', target_node_id: 'b', kind: 'cross_link' });
  put({ id: 'parent', source_node_id: 'root', target_node_id: 'b', kind: 'hierarchy' });
  put({ id: 'cross', source_node_id: 'a', target_node_id: 'b', kind: 'hierarchy', replaceExistingParent: true });
  assert.equal(db.prepare("SELECT kind FROM edges WHERE id='parent'").get().kind, 'cross_link');
  assert.throws(() => put({ id: 'cycle', source_node_id: 'b', target_node_id: 'a', kind: 'hierarchy' }), /cycle/);
  assert.throws(() => db.exec("INSERT INTO edges(id,map_id,source_node_id,target_node_id,kind,sort_order,created_at) VALUES ('bad','map','root','b','hierarchy',0,'')"), /UNIQUE/);
});

test('changing many connections at once gives the same result as one by one, in one pass', (t) => {
  const map = { id: 'map', root_node_id: 'root' };
  const now = '2026-01-01';
  const ideas = Array.from({ length: 3000 }, (_, index) => `n${index}`);
  const prepared = () => {
    const context = setup(t);
    const insert = context.db.prepare("INSERT INTO nodes(id,map_id,label,created_at,updated_at) VALUES (?,'map','','','')");
    context.change(() => ideas.forEach((id) => insert.run(id)));
    return context;
  };
  const child = (id, source, target, more) => ({ id, source_node_id: source, target_node_id: target, kind: 'hierarchy', ...more });
  const batches = [
    [child('a', 'root', 'n1'), child('b', 'root', 'n2'), child('c', 'root', 'n3', { sort_order: 0 }), child('d', 'n1', 'n4')],
    // Reorder, move under another parent, take over a child, and turn a parent into a link.
    [child('a', 'root', 'n1', { sort_order: 2 }), child('b', 'n3', 'n2'), child('e', 'n2', 'n4', { replaceExistingParent: true }),
      { id: 'c', source_node_id: 'root', target_node_id: 'n3', kind: 'cross_link', label: 'see' }, child('f', 'root', 'n5', { beforeSiblingId: 'n1' })],
    // Two connections trade ideas.
    [child('a', 'root', 'n5', { replaceExistingParent: true }), child('f', 'root', 'n1')],
  ];
  const single = prepared(), many = prepared();
  for (const batch of batches) {
    single.change(() => batch.forEach((edge) => hierarchy.putEdge(single.db, map, edge, now)));
    many.change(() => hierarchy.putEdges(many.db, map, batch, now));
    assert.deepEqual(many.state().edges, single.state().edges);
  }

  const { db, change, state } = many;
  const before = state();
  assert.throws(() => change(() => hierarchy.putEdges(db, map, [child('x', 'n10', 'n11'), child('y', 'n11', 'n12'), child('z', 'n12', 'n10')], now)), /cycle/);
  assert.throws(() => change(() => hierarchy.putEdges(db, map, [child('x', 'n10', 'n11'), child('not an id', 'n11', 'n12')], now)), /Identifiers may contain/);
  assert.deepEqual(state(), before, 'a refused set stores nothing');

  // Each of these goes first in the branch. One by one, that renumbers all the
  // others every time; one pass writes every connection once.
  const rows = () => db.prepare('SELECT total_changes() AS n').get().n;
  const start = rows();
  change(() => hierarchy.putEdges(db, map, ideas.slice(100).map((id, index) => child(`wide${index}`, 'n20', id, { sort_order: 0 })), now));
  assert.ok(rows() - start < ideas.length * 10, `${rows() - start} rows written`);
  assert.deepEqual(db.prepare("SELECT target_node_id AS id FROM edges WHERE source_node_id = 'n20' ORDER BY sort_order").all().map(({ id }) => id),
    ideas.slice(100).reverse());
});

test('online backup contains snapshot files and key and excludes cleanup until complete', (t) => {
  const { db, filename, directory, env } = setup(t, true);
  const store = assets.createStore(db, assets.configuration(env));
  const upload = store.upload('map', 'note.txt', Buffer.from('backup bytes'));
  writeFileSync(`${filename}.ai-key`, 'test-encryption-key');
  const backup = createBackup(db, { directory: join(directory, 'backups'), uploadsDirectory: env.TURBO_ASSET_DIR });
  const snapshot = new DatabaseSync(join(backup.directory, 'turbo.db'), { readOnly: true });
  assert.equal(snapshot.prepare('SELECT id FROM assets').get().id, upload.id);
  snapshot.close();
  assert.equal(readFileSync(join(backup.directory, 'uploads', `${upload.id}.blob`), 'utf8'), 'backup bytes');
  assert.equal(readFileSync(join(backup.directory, 'turbo.db.ai-key'), 'utf8'), 'test-encryption-key');
  const restored = createDatabase(join(backup.directory, 'turbo.db'), {
    env: { TURBO_SEED_DEMO: '0', TURBO_ASSET_DIR: join(backup.directory, 'uploads') }, release: {}
  });
  assert.equal(restored.prepare('SELECT id FROM assets').get().id, upload.id);
  assert.equal(restored.prepare("SELECT content_fingerprint FROM maps WHERE id='map'").get().content_fingerprint, history.recomputeFingerprint(restored, 'map'));
  restored.close();
  const unlock = acquireBackupLock(db);
  try {
    assert.equal(store.remove(upload), 1);
    assert.equal(existsSync(assets.filePath(env.TURBO_ASSET_DIR, upload.id)), true);
    assert.throws(() => createBackup(db, { directory: join(directory, 'backups') }), /already running/);
  } finally { unlock(); }
  assert.equal(store.drain(), 0);
  assert.equal(existsSync(assets.filePath(env.TURBO_ASSET_DIR, upload.id)), false);
});

test('automatic snapshots link uploads instead of copying them, manual backups copy, and stale partial snapshots are removed', (t) => {
  const { db, directory, env } = setup(t, true);
  const store = assets.createStore(db, assets.configuration(env));
  const upload = store.upload('map', 'note.txt', Buffer.from('snapshot bytes'));
  const original = assets.filePath(env.TURBO_ASSET_DIR, upload.id);
  const backups = join(directory, 'backups');
  const linked = createBackup(db, { directory: backups, uploadsDirectory: env.TURBO_ASSET_DIR, reason: 'image-change', linkUploads: true });
  const linkedFile = join(linked.directory, 'uploads', `${upload.id}.blob`);
  assert.equal(statSync(linkedFile).ino, statSync(original).ino);
  assert.equal(statSync(linkedFile).mode & 0o777, 0o600);
  const copied = createBackup(db, { directory: backups, uploadsDirectory: env.TURBO_ASSET_DIR });
  assert.notEqual(statSync(join(copied.directory, 'uploads', `${upload.id}.blob`)).ino, statSync(original).ino);
  unlinkSync(original);
  assert.equal(readFileSync(linkedFile, 'utf8'), 'snapshot bytes', 'the snapshot keeps the bytes after the live file is deleted');
  const stale = join(backups, `.turbo-${linked.sourceId}-2026-01-01T00-00-00.000Z-00000000-0000-4000-8000-000000000000.partial`);
  const unrelated = join(backups, '.other.partial');
  mkdirSync(unrelated);
  const recent = join(backups, '.recent.partial');
  mkdirSync(stale); mkdirSync(recent);
  const old = new Date(Date.now() - 3 * 86400000);
  utimesSync(stale, old, old);
  utimesSync(unrelated, old, old);
  retainBackups(backups, 5);
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(unrelated), true);
  assert.equal(existsSync(recent), true, 'a snapshot that may still be running is left alone');
});

test('retention only rotates complete automatic backups for the selected database', (t) => {
  const { db, directory } = setup(t, true);
  const other = setup(t, true);
  const root = join(directory, 'backups');
  const automatic = { directory: root, reason: 'image-change' };
  const oldest = createBackup(db, automatic);
  const manual = createBackup(db, { directory: root });
  const separate = createBackup(other.db, automatic);
  const unknown = join(root, '2022-files');
  mkdirSync(unknown);
  writeFileSync(join(unknown, 'manifest.json'), '{}');
  const newest = createBackup(db, automatic);
  retainBackups(root, 1, newest.sourceId);
  assert.equal(existsSync(oldest.directory), false);
  for (const path of [newest.directory, manual.directory, separate.directory, unknown]) assert.ok(existsSync(path));
});

test('the backup CLI refuses a missing or unrelated source and can back up a live database', (t) => {
  const { directory, filename } = setup(t, true);
  const output = join(directory, 'manual');
  const run = (input) => spawnSync(process.execPath, ['scripts/backup-database.mjs', input, output], { encoding: 'utf8' });
  const missing = join(directory, 'typo.db');
  assert.notEqual(run(missing).status, 0);
  assert.equal(existsSync(missing), false);
  const other = new DatabaseSync(missing);
  other.exec('CREATE TABLE unrelated(id INTEGER)');
  other.close();
  assert.notEqual(run(missing).status, 0);
  assert.equal(existsSync(output), false);
  const result = run(filename);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).reason, 'manual');
});

test('backup locks recover a dead owner and never steal a live owner', (t) => {
  const { db, filename } = setup(t, true);
  const lock = `${filename}.backup-lock`;
  mkdirSync(lock);
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid }));
  assert.equal(acquireBackupLock(db), null);
  const deadPid = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
  assert.ok(deadPid > 0);
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: deadPid }));
  const unlock = acquireBackupLock(db);
  assert.equal(typeof unlock, 'function');
  assert.equal(JSON.parse(readFileSync(join(lock, 'owner.json'), 'utf8')).pid, process.pid);
  unlock();
});

test('background retention runs outside the server and can be disabled', async (t) => {
  const { db, filename, change, state } = setup(t, true);
  for (let i = 0; i < 8; i++) change(() => db.prepare("UPDATE nodes SET description=? WHERE id='root'").run(`text ${i}`));
  db.exec("UPDATE map_versions SET created_at='2020-01-01T00:00:00.000Z'");
  const before = state();
  const errors = [];
  let resolve;
  const finished = new Promise((done) => { resolve = done; });
  const service = startHistoryMaintenance(filename, { initialDelay: 0, env: { TURBO_HISTORY_RETENTION_DAYS: '1' },
    logger: { info() { resolve(); }, error(...args) { errors.push(args); resolve(); } } });
  t.after(() => service.close());
  const timeout = setTimeout(() => resolve(), 5000);
  await finished; clearTimeout(timeout);
  assert.deepEqual(errors, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM map_versions').get().n, 1);
  assert.deepEqual(state(), before);
  assert.equal(retentionPolicy({ TURBO_HISTORY_RETENTION_DAYS: '0' }).dailyDays, 0);
});

test('administrator bootstrap preserves existing identities and blank signup policy', (t) => {
  const { db, filename, env } = setup(t, true);
  db.exec("UPDATE settings SET value='0' WHERE key='allow_signups'");
  const configured = createDatabase(filename, { env: { ...env, TURBO_ADMIN_USERNAME: 'operator', TURBO_ADMIN_PASSWORD: 'bootstrap-password', TURBO_ALLOW_SIGNUPS: '' }, release: {} });
  const admin = configured.prepare("SELECT * FROM users WHERE username='operator'").get();
  assert.equal(admin.is_admin, 1);
  assert.equal(configured.prepare("SELECT value FROM settings WHERE key='allow_signups'").get().value, '0');
  configured.close();
  const reopened = createDatabase(filename, { env: { ...env, TURBO_ADMIN_USERNAME: 'operator', TURBO_ADMIN_PASSWORD: 'different-password' }, release: {} });
  assert.equal(reopened.prepare("SELECT password_hash FROM users WHERE username='operator'").get().password_hash, admin.password_hash);
  reopened.close();
  assert.throws(() => createDatabase(filename, { env: { ...env, TURBO_ADMIN_USERNAME: 'owner', TURBO_ADMIN_PASSWORD: 'bootstrap-password' }, release: {} }), /will not elevate/);
  assert.throws(() => createDatabase(filename, { env: { ...env, TURBO_ADMIN_USERNAME: 'demo', TURBO_ADMIN_PASSWORD: 'bootstrap-password' }, release: {} }), /non-demo/);
  assert.equal(db.prepare("SELECT is_admin FROM users WHERE username='owner'").get().is_admin, 0);
});

test('an upgraded image that keeps failing before it goes live never rotates out its pre-upgrade snapshot', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-restart-loop-test-'));
  const db = new DatabaseSync(join(directory, 'turbo.db'));
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  db.exec("CREATE TABLE original(value TEXT); INSERT INTO original VALUES ('before');");
  const backups = join(directory, 'backups');
  const env = { TURBO_BACKUP_DIR: backups, TURBO_BACKUP_KEEP: '2' };
  const upgrade = [{ version: 1, up(connection) { connection.exec("UPDATE original SET value='after'"); } }];
  const manifests = () => readdirSync(backups).sort().map((name) => JSON.parse(readFileSync(join(backups, name, 'manifest.json'), 'utf8')));
  const restoredValue = (manifest) => {
    const name = readdirSync(backups).find((entry) => JSON.parse(readFileSync(join(backups, entry, 'manifest.json'), 'utf8')).databaseSha256 === manifest.databaseSha256);
    const snapshot = new DatabaseSync(join(backups, name, 'turbo.db'), { readOnly: true });
    try { return snapshot.prepare('SELECT value FROM original').get().value; } finally { snapshot.close(); }
  };

  migrate(db, upgrade, { env, release: { buildId: 'failing-image' } });
  // The image upgraded the schema, then crashed before markLive(); it restarts repeatedly.
  for (let restart = 0; restart < 4; restart += 1) migrate(db, upgrade, { env, release: { buildId: 'failing-image' } });
  assert.deepEqual(manifests().map(({ reason, schemaVersion }) => [reason, schemaVersion]), [['schema-upgrade', 0]]);
  assert.equal(restoredValue(manifests()[0]), 'before');

  // A manual backup in the same directory does not mean another image started.
  createBackup(db, { directory: backups });
  migrate(db, upgrade, { env, release: { buildId: 'failing-image' } });
  assert.deepEqual(manifests().map(({ buildId }) => buildId), ['failing-image', null]);

  // A different image still takes its own snapshot of the current data.
  migrate(db, upgrade, { env, release: { buildId: 'fixed-image' } });
  assert.deepEqual(manifests().map(({ buildId, schemaVersion }) => [buildId, schemaVersion]),
    [['failing-image', 0], [null, 1], ['fixed-image', 1]], 'A manual backup does not consume an automatic retention slot');
});

test('an older image names the pre-upgrade snapshot when the schema is newer than it supports', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-downgrade-test-'));
  const db = new DatabaseSync(join(directory, 'turbo.db'));
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  db.exec('CREATE TABLE original(value TEXT); PRAGMA user_version = 2;');
  const backups = join(directory, 'backups');
  assert.throws(() => migrate(db, [{ version: 1, up() {} }], { env: { TURBO_BACKUP_DIR: backups } }),
    (error) => error.message.includes('newer than this server (1)') && error.message.includes(`restore the snapshot taken before that upgrade (in ${backups})`));
});

test('migrations snapshot before changing existing data and roll back a failed migration', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-migration-test-'));
  const db = new DatabaseSync(join(directory, 'legacy.db'));
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  db.exec("CREATE TABLE original(value TEXT); INSERT INTO original VALUES ('before');");
  const backups = join(directory, 'backups');
  const env = { TURBO_BACKUP_DIR: backups };
  assert.throws(() => migrate(db, [{ version: 1, up(connection) { connection.exec("UPDATE original SET value='after'; CREATE TABLE partial(id)"); throw new Error('failed migration'); } }], { env }), /failed migration/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(db.prepare('SELECT value FROM original').get().value, 'before');
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='partial'").get(), undefined);
  const backup = new DatabaseSync(join(backups, readdirSync(backups)[0], 'turbo.db'), { readOnly: true });
  assert.equal(backup.prepare('SELECT value FROM original').get().value, 'before'); backup.close();
  migrate(db, [{ version: 1, up(connection) { connection.exec("UPDATE original SET value='after'"); } }], { env });
  const count = readdirSync(backups).length;
  migrate(db, [{ version: 1, up() { throw new Error('must not rerun'); } }], { env });
  assert.equal(readdirSync(backups).length, count);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
});

test('account storage includes uploads in other projects and password format upgrades safely', async (t) => {
  const { db, env } = setup(t);
  db.exec("INSERT INTO maps(id,user_id,title,created_at,updated_at) VALUES ('other','owner','Other','','')");
  const store = assets.createStore(db, assets.configuration({ ...env, TURBO_ACCOUNT_STORAGE_BYTES: '10' }));
  store.upload('map', 'first.txt', Buffer.from('123456'));
  assert.throws(() => store.upload('other', 'second.txt', Buffer.from('12345')), { status: 409 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM assets WHERE map_id='other'").get().n, 0);
  const encoded = await passwords.hashPassword('test-password');
  assert.match(encoded, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await passwords.verifyPassword('test-password', encoded), true);
  assert.equal(await passwords.verifyPassword('wrong', encoded), false);
  assert.equal(passwords.isLegacyPasswordHash(encoded), false);
  const legacy = scryptSync('test-password', 'turbo_mindmap_salt_v1', 32).toString('hex');
  assert.equal(await passwords.verifyPassword('test-password', legacy), true);
  assert.equal(passwords.isLegacyPasswordHash(legacy), true);
  const salt = 'a'.repeat(32);
  const previous = `scrypt$${salt}$${scryptSync('test-password', salt, 32).toString('hex')}`;
  assert.equal(await passwords.verifyPassword('test-password', previous), true);
  assert.equal(passwords.isLegacyPasswordHash(previous), true);
});

test('a confirmed save is synced to disk, past the drive cache on macOS too', (t) => {
  const { db } = setup(t, true);
  const pragma = (name) => Object.values(db.prepare(`PRAGMA ${name}`).get())[0];
  assert.deepEqual(['journal_mode', 'synchronous', 'fullfsync', 'checkpoint_fullfsync'].map(pragma), ['wal', 2, 1, 1]);
});
