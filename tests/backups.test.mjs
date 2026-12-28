import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const aiStore = require('../server/aiStore');
const assets = require('../server/assets');
const { createBackup, retainBackups } = require('../server/backups');
const { createDatabase } = require('../server/db');

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-backups-'));
  const filename = join(directory, 'turbo.db');
  const backups = join(directory, 'backups');
  const env = { TURBO_SEED_DEMO: '0', TURBO_ASSET_DIR: join(directory, 'uploads'), TURBO_BACKUP_DIR: backups };
  const open = new Set();
  t.after(() => { for (const db of open) db.close(); rmSync(directory, { recursive: true, force: true }); });
  const start = (buildId) => {
    const db = createDatabase(filename, { env, release: buildId ? { buildId } : {} });
    open.add(db);
    return db;
  };
  const stop = (db) => { open.delete(db); db.close(); };
  const db = start();
  db.exec("INSERT INTO users(id,username,password_hash,created_at) VALUES('owner','owner','x','2026'); INSERT INTO maps(id,user_id,title,created_at,updated_at) VALUES('map','owner','Trip','2026','2026')");
  const store = assets.createStore(db, assets.configuration(env));
  const upload = (name, text) => store.upload('map', name, Buffer.from(text));
  const file = (asset) => join(env.TURBO_ASSET_DIR, `${asset.id}.blob`);
  const warnings = t.mock.method(console, 'warn', () => {});
  const logged = () => warnings.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
  const manifests = () => readdirSync(backups).sort().map((name) => ({ name, ...JSON.parse(readFileSync(join(backups, name, 'manifest.json'), 'utf8')) }));
  return { directory, filename, backups, env, db, start, stop, upload, file, logged, manifests };
}

function saveKey(store, apiKey, slot = 'simple', userId = 'owner') {
  const { revision, configs } = store.publicSettings(userId);
  return store.save(userId, { expectedRevision: revision, configs: configs.map(({ hasApiKey, ready, ...config }) =>
    (config.id === slot ? { ...config, apiKey } : config)) });
}

test('a new version starts although uploads are missing or damaged, and says exactly which', (t) => {
  const context = setup(t);
  const [good, gone, cut] = [context.upload('good.txt', 'good'), context.upload('gone.txt', 'gone'), context.upload('cut.txt', 'cut short')];
  unlinkSync(context.file(gone));
  truncateSync(context.file(cut), 3);
  context.stop(context.db);
  const upgraded = context.start('new-image');
  assert.equal(upgraded.prepare('SELECT COUNT(*) AS n FROM assets').get().n, 3);
  const [manifest] = context.manifests();
  assert.equal(manifest.complete, false);
  assert.equal(manifest.uploads, 2);
  const listed = Object.fromEntries(manifest.missing.uploads.map((entry) => [entry.id, entry]));
  assert.deepEqual(listed[gone.id], { id: gone.id, name: 'gone.txt', size: 4, project: 'Trip', problem: 'missing' });
  assert.match(listed[cut.id].problem, /damaged \(3 of 9 bytes/);
  assert.equal(listed[good.id], undefined);
  const copy = (asset) => join(context.backups, manifest.name, 'uploads', `${asset.id}.blob`);
  assert.equal(readFileSync(copy(good), 'utf8'), 'good');
  assert.equal(readFileSync(copy(cut), 'utf8'), 'cut', 'what is left of a damaged file is kept');
  assert.match(context.logged(), /INCOMPLETE/);
  assert.ok(context.logged().includes(`${gone.id}: missing`));
});

test('a manual backup with missing files completes, names them and exits with status 2', (t) => {
  const context = setup(t);
  const gone = context.upload('gone.txt', 'gone');
  const run = () => spawnSync(process.execPath, ['scripts/backup-database.mjs', context.filename, context.backups],
    { encoding: 'utf8', env: { ...process.env, TURBO_ASSET_DIR: context.env.TURBO_ASSET_DIR } });
  const whole = run();
  assert.equal(whole.status, 0, whole.stderr);
  assert.equal(JSON.parse(whole.stdout).complete, true);
  unlinkSync(context.file(gone));
  const partial = run();
  assert.equal(partial.status, 2);
  assert.match(partial.stderr, /INCOMPLETE/);
  assert.ok(partial.stderr.includes(gone.id));
  const report = JSON.parse(partial.stdout);
  assert.equal(report.complete, false);
  assert.ok(existsSync(join(report.directory, 'turbo.db')));
});

test('an upgrade still stops, with nothing changed, when the backup itself cannot be written', { skip: process.getuid?.() === 0 }, (t) => {
  const context = setup(t);
  context.stop(context.db);
  writeFileSync(context.backups, 'a file where the folder should be');
  assert.throws(() => context.start('new-image'), (error) => /could not save a backup/.test(error.message)
    && error.message.includes(context.backups) && /Nothing was changed/.test(error.message));
  rmSync(context.backups);
  context.stop(context.start('new-image'));
});

test('after the AI key file is lost, upgrades start, keys can be entered again, and the old file still works when it returns', (t) => {
  const context = setup(t);
  context.db.exec("INSERT INTO users(id,username,password_hash,created_at) VALUES('second','second','x','2026')");
  const store = aiStore.createStore(context.db, context.filename);
  saveKey(store, 'sk-first');
  saveKey(store, 'sk-second', 'simple', 'second');
  const original = `${context.filename}.ai-key`;
  renameSync(original, `${original}.away`);
  context.stop(context.db);

  const db = context.start('new-image');
  assert.deepEqual(context.manifests().map(({ complete, missing }) => [complete, missing.unreadableApiKeys]), [[false, 2]]);
  assert.match(context.logged(), /2 saved AI provider key\(s\) cannot be decrypted/);
  const later = aiStore.createStore(db, context.filename);
  const simple = (userId = 'owner') => later.publicSettings(userId).configs.find(({ id }) => id === 'simple');
  assert.deepEqual([simple().hasApiKey, simple().ready], [true, false]);
  assert.throws(() => later.resolve('owner', 'simple'), (error) => error.status === 503 && /enter the API key again/.test(error.message));
  saveKey(later, 'sk-new');
  assert.equal(simple().ready, true);
  assert.equal(later.resolve('owner', 'simple').apiKey, 'sk-new');
  assert.equal(existsSync(original), false, 'the lost file is not replaced');
  assert.throws(() => later.resolve('second', 'simple'), { status: 503 });

  const backup = createBackup(db, { directory: context.backups, uploadsDirectory: context.env.TURBO_ASSET_DIR });
  assert.equal(backup.missing.unreadableApiKeys, 1);
  assert.ok(existsSync(join(backup.directory, 'turbo.db.replacement.ai-key')));
  assert.equal(aiStore.createStore(db, join(backup.directory, 'turbo.db')).resolve('owner', 'simple').apiKey, 'sk-new', 'the backup can read the new key');

  renameSync(`${original}.away`, original);
  assert.equal(later.resolve('second', 'simple').apiKey, 'sk-second', 'the returned file works without a restart');
  assert.equal(later.resolve('owner', 'simple').apiKey, 'sk-new');
  assert.equal(createBackup(db, { directory: context.backups, uploadsDirectory: context.env.TURBO_ASSET_DIR }).complete, true);
});

test('a damaged AI key file is left as it is while new keys work', (t) => {
  const context = setup(t);
  const original = `${context.filename}.ai-key`;
  writeFileSync(original, '');
  const store = aiStore.createStore(context.db, context.filename);
  saveKey(store, 'sk-new');
  assert.equal(store.resolve('owner', 'simple').apiKey, 'sk-new');
  assert.equal(readFileSync(original, 'utf8'), '');
});

test('the snapshot from before a schema upgrade outlives later versions for 90 days, and so does the last complete one', (t) => {
  const context = setup(t);
  const asset = context.upload('file.txt', 'bytes');
  const snapshot = (reason) => createBackup(context.db, { directory: context.backups, uploadsDirectory: context.env.TURBO_ASSET_DIR, reason, linkUploads: true });
  const reasons = () => context.manifests().map(({ reason, complete }) => (complete ? reason : `${reason} incomplete`));
  snapshot('schema-upgrade');
  const upgrade = snapshot('schema-upgrade');
  for (let i = 0; i < 6; i += 1) { snapshot('image-change'); retainBackups(context.backups, 3); }
  assert.deepEqual(reasons(), ['schema-upgrade', 'image-change', 'image-change', 'image-change'], 'one more than TURBO_BACKUP_KEEP, however many versions follow');
  assert.ok(existsSync(upgrade.directory));

  unlinkSync(context.file(asset));
  for (let i = 0; i < 5; i += 1) { snapshot('image-change'); retainBackups(context.backups, 3); }
  assert.deepEqual(reasons(), ['schema-upgrade', 'image-change', ...Array(3).fill('image-change incomplete')]);

  const manifest = join(upgrade.directory, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), createdAt: new Date(Date.now() - 91 * 86400000).toISOString() }));
  retainBackups(context.backups, 3);
  assert.equal(existsSync(upgrade.directory), false);
});

test('an unreadable upload does not stop a backup either', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const context = setup(t);
  const asset = context.upload('locked.txt', 'locked');
  chmodSync(context.file(asset), 0);
  const backup = createBackup(context.db, { directory: context.backups, uploadsDirectory: context.env.TURBO_ASSET_DIR });
  assert.deepEqual(backup.missing.uploads.map(({ problem }) => problem), ['unreadable (EACCES)']);
});
