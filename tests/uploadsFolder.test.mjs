import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const assets = require('../server/assets');
const { createDatabase } = require('../server/db');
const { createBackup } = require('../server/backups');
const { readAssetFile } = require('../server/assetFiles');

const DAY = 86400000;

// One uploads folder, and any number of databases beside it.
function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-uploads-folder-'));
  const uploads = join(directory, 'uploads');
  const env = { TURBO_SEED_DEMO: '0', TURBO_ASSET_DIR: uploads };
  const open = new Set();
  t.after(() => { for (const db of open) db.close(); rmSync(directory, { recursive: true, force: true }); });
  // What a server start does with uploads: open the database, then clean up.
  function start(name = 'turbo.db') {
    const db = createDatabase(join(directory, name), { env, release: {} });
    open.add(db);
    const store = assets.createStore(db, assets.configuration(env));
    store.maintenance();
    if (!db.prepare("SELECT 1 FROM maps WHERE id = 'map'").get()) {
      db.exec("INSERT OR IGNORE INTO users(id,username,password_hash,created_at) VALUES('owner','owner','x','2026'); INSERT INTO maps(id,user_id,title,created_at,updated_at) VALUES('map','owner','Map','2026','2026')");
    }
    return { db, store, upload: (text) => store.upload('map', 'file.txt', Buffer.from(text)),
      read: (asset) => readAssetFile(uploads, asset).toString(),
      stop() { open.delete(db); db.close(); } };
  }
  const file = (asset) => join(uploads, `${asset.id}.blob`);
  const setAside = (asset) => join(uploads, 'quarantine', `${asset.id}.blob`);
  const marker = join(uploads, '.turbo-database.json');
  function age(path, days) { const time = new Date(Date.now() - days * DAY); utimesSync(path, time, time); }
  function ageAll(days = 2) { for (const name of readdirSync(uploads)) if (name.endsWith('.blob')) age(join(uploads, name), days); }
  // A folder and database as 1.1.26 left them.
  function forgetOwner(db) { rmSync(marker, { force: true }); db.exec("DELETE FROM schema_state WHERE key = 'uploads_database_id'"); }
  function unusedFor(days) {
    const { databaseId } = JSON.parse(readFileSync(marker, 'utf8'));
    writeFileSync(marker, JSON.stringify({ databaseId, usedAt: new Date(Date.now() - days * DAY).toISOString() }));
  }
  return { directory, uploads, start, file, setAside, marker, age, ageAll, forgetOwner, unusedFor };
}

test('a different database beside the same uploads folder deletes and moves nothing', (t) => {
  const folder = setup(t);
  const live = folder.start();
  const files = ['a', 'b', 'c'].map(live.upload);
  live.stop();
  folder.ageAll();
  const other = folder.start('test.db');
  assert.equal(other.store.ownsFolder(), false);
  const own = other.upload('own');
  assert.equal(other.read(own), 'own', 'it can still store its own files');
  assert.equal(other.store.remove(own), 1, 'even its own deletions wait');
  for (const asset of files) assert.ok(existsSync(folder.file(asset)));
  other.stop();
  const again = folder.start();
  assert.equal(again.store.ownsFolder(), true);
  assert.deepEqual(files.map(again.read), ['a', 'b', 'c']);
});

test('an uploads folder from 1.1.26 or earlier goes to the database that uses its files, whichever starts first', (t) => {
  const folder = setup(t);
  const live = folder.start();
  const file = live.upload('precious');
  folder.forgetOwner(live.db);
  live.stop();
  folder.ageAll();
  const other = folder.start('empty.db');
  assert.equal(other.store.ownsFolder(), false);
  assert.ok(existsSync(folder.file(file)));
  other.stop();
  const again = folder.start();
  assert.equal(again.store.ownsFolder(), true, 'the real database adopts the folder on its first start');
  assert.equal(again.read(file), 'precious');
  again.stop();
  assert.equal(folder.start('empty.db').store.ownsFolder(), false);
});

test('files newer than a restored older copy of the database survive and return with the newer database', (t) => {
  const folder = setup(t);
  const db = join(folder.directory, 'turbo.db');
  let live = folder.start();
  const old = live.upload('old');
  live.stop();
  copyFileSync(db, join(folder.directory, 'older.db'));
  live = folder.start();
  const newer = live.upload('newer');
  live.stop();
  folder.ageAll();
  renameSync(db, join(folder.directory, 'current.db'));
  copyFileSync(join(folder.directory, 'older.db'), db);
  const restored = folder.start();
  assert.equal(restored.read(old), 'old');
  assert.ok(existsSync(folder.setAside(newer)), 'the unknown file is set aside, not deleted');
  // Weeks of ordinary cleanup do not delete it either.
  folder.age(folder.setAside(newer), 29);
  restored.store.maintenance();
  assert.ok(existsSync(folder.setAside(newer)));
  // Opened by a second server at the same time, the newer database can read it at once.
  assert.equal(restored.read(newer), 'newer');
  restored.stop();
  renameSync(join(folder.directory, 'current.db'), db);
  live = folder.start();
  assert.ok(existsSync(folder.file(newer)), 'the file is back in its place');
  assert.equal(live.read(newer), 'newer');
});

test('a backup taken while the newer files are set aside still contains them', (t) => {
  const folder = setup(t);
  const live = folder.start();
  const asset = live.upload('kept');
  mkdirSync(join(folder.uploads, 'quarantine'), { recursive: true });
  renameSync(folder.file(asset), folder.setAside(asset));
  const backup = createBackup(live.db, { directory: join(folder.directory, 'backups'), uploadsDirectory: folder.uploads });
  assert.equal(readFileSync(join(backup.directory, 'uploads', `${asset.id}.blob`), 'utf8'), 'kept');
});

test('a restored backup of a running import never deletes files the newer database published', (t) => {
  const folder = setup(t);
  const live = folder.start();
  const asset = live.upload('imported');
  // The backup saw the import unfinished; its owner process is long gone.
  live.db.exec("UPDATE maps SET import_state = 'staging' WHERE id = 'map'");
  live.db.prepare('INSERT INTO staged_imports VALUES(?,?,?,?,?,?,?,?,?)').run('owner', 'import', 'hash', 'map', 'token', 0, null, 'elsewhere', '2026');
  live.stop();
  folder.ageAll();
  const restored = folder.start();
  assert.equal(restored.db.prepare('SELECT COUNT(*) AS n FROM assets').get().n, 0, 'the unfinished import is discarded');
  assert.equal(restored.read(asset), 'imported', 'its file is only set aside');
});

test('real leftovers are deleted once they were set aside for 30 days', (t) => {
  const folder = setup(t);
  const live = folder.start();
  const used = live.upload('used');
  const leftover = { id: assets.generatedId(), size: 8 };
  writeFileSync(folder.file(leftover), 'leftover');
  folder.ageAll(400);
  live.store.maintenance();
  assert.equal(existsSync(folder.file(leftover)), false);
  assert.ok(existsSync(folder.setAside(leftover)), 'the 30 days start when it is set aside, whatever its age');
  live.store.maintenance();
  assert.ok(existsSync(folder.setAside(leftover)));
  folder.age(folder.setAside(leftover), 31);
  live.store.maintenance();
  assert.equal(existsSync(folder.setAside(leftover)), false);
  assert.equal(live.read(used), 'used');
  // Deleting a file on purpose still frees its space at once.
  assert.equal(live.store.remove(used), 0);
  assert.equal(existsSync(folder.file(used)), false);
});

test('a database that replaced another one takes over its folder after 30 days without it', (t) => {
  const folder = setup(t);
  const old = folder.start('old.db');
  const file = old.upload('old');
  old.stop();
  folder.ageAll();
  folder.unusedFor(29);
  const replacement = folder.start();
  const own = replacement.upload('own');
  assert.equal(replacement.store.ownsFolder(), false);
  assert.equal(replacement.store.remove(own), 1);
  folder.unusedFor(31);
  replacement.store.maintenance();
  assert.equal(replacement.store.ownsFolder(), true);
  assert.equal(existsSync(folder.file(own)), false, 'waiting deletions are carried out');
  assert.ok(existsSync(folder.setAside(file)), 'the old files get 30 more days');
  replacement.stop();
  assert.equal(folder.start('old.db').read(file), 'old');
});

test('a damaged or missing marker is rebuilt from the files the database knows', (t) => {
  const folder = setup(t);
  const live = folder.start();
  const file = live.upload('data');
  live.stop();
  for (const damage of [() => writeFileSync(folder.marker, ''), () => unlinkSync(folder.marker)]) {
    damage();
    const again = folder.start();
    assert.equal(again.store.ownsFolder(), true);
    assert.equal(again.read(file), 'data');
    again.stop();
  }
});

test('a file that cannot be moved does not hold up the rest of the cleanup', (t) => {
  const folder = setup(t);
  const live = folder.start();
  const kept = live.upload('deleted on purpose');
  const [stuck, expired] = [assets.generatedId(), assets.generatedId()].map((id) => ({ id }));
  writeFileSync(folder.file(stuck), 'stuck');
  mkdirSync(join(folder.uploads, 'quarantine'));
  writeFileSync(folder.setAside(expired), 'expired');
  folder.ageAll();
  folder.age(folder.setAside(expired), 31);
  const store = assets.createStore(live.db, live.store.config, { ...fs, utimesSync() { throw Object.assign(new Error('EPERM: file is open'), { code: 'EPERM' }); } });
  live.db.prepare('DELETE FROM assets WHERE id = ?').run(kept.id);
  assert.throws(() => store.maintenance(), /file is open/, 'the reason still reaches the log');
  assert.equal(existsSync(folder.setAside(expired)), false);
  assert.equal(existsSync(folder.file(kept)), false);
  assert.ok(existsSync(folder.file(stuck)));
});
