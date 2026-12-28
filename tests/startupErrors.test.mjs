import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { brand } from '../shared/branding.mjs';

const require = createRequire(import.meta.url);
const assets = require('../server/assets');
const { createBackup } = require('../server/backups');
const { createDatabase } = require('../server/db');

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-startup-errors-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, 'turbo.db');
  const backups = join(directory, 'backups');
  const env = { TURBO_SEED_DEMO: '0', TURBO_ASSET_DIR: join(directory, 'uploads'), TURBO_BACKUP_DIR: backups };
  const open = (release = {}) => createDatabase(filename, { env, release, busyTimeoutMs: 100 });
  const failure = (release) => {
    try { open(release).close(); } catch (error) { return error.message; }
    return assert.fail('The server started.');
  };
  return { directory, filename, backups, env, open, failure };
}

test('a damaged database names the file and the newest backup, and is left as it is', (t) => {
  const { filename, backups, env, open, failure } = setup(t);
  const db = open();
  createBackup(db, { directory: backups, uploadsDirectory: env.TURBO_ASSET_DIR });
  const { directory: newest } = createBackup(db, { directory: backups, uploadsDirectory: env.TURBO_ASSET_DIR });
  db.close();
  const damage = (bytes) => { for (const suffix of ['-wal', '-shm']) rmSync(`${filename}${suffix}`, { force: true }); writeFileSync(filename, bytes); };
  const header = readFileSync(filename).subarray(0, 100);
  for (const bytes of [Buffer.from('not a database '.repeat(500)), Buffer.concat([header, Buffer.alloc(40000, 7)])]) {
    damage(bytes);
    const message = failure({ buildId: 'new-image' });
    for (const part of [filename, newest, 'deleted nothing', 'Copy turbo.db from the backup']) assert.ok(message.includes(part), `${part} in: ${message}`);
    assert.deepEqual(readFileSync(filename), bytes);
  }
  rmSync(backups, { recursive: true });
  assert.ok(failure().includes(`no backup in ${backups}`));
});

test('a database from a newer version is refused unchanged, with both ways forward', (t) => {
  const { filename, backups, open, failure } = setup(t);
  const db = open();
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  db.exec(`PRAGMA user_version = ${version + 1}`);
  db.close();
  const before = readFileSync(filename);
  const message = failure({ buildId: 'old-image' });
  assert.match(message, new RegExp(`newer version of ${brand.name} has already upgraded`));
  assert.match(message, /Nothing was changed\. Install or start the newer version again/);
  assert.ok(message.includes(`restore the snapshot taken before that upgrade (in ${backups})`));
  assert.deepEqual(readFileSync(filename), before);
  assert.equal(existsSync(backups), false);
});

test('a database in use, a missing folder and an unusable uploads folder say what to do', (t) => {
  const { directory, filename, env, open, failure } = setup(t);
  open().close();
  const other = new DatabaseSync(filename);
  other.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
  assert.match(failure(), new RegExp(`Another program is using ${brand.name}'s database.*Close other copies`));
  other.close();
  assert.throws(() => createDatabase(join(directory, 'gone', 'turbo.db'), { env, release: {} }), /cannot open or write its database.*Check that the folder/);
  const db = open();
  writeFileSync(join(directory, 'file'), '');
  assert.throws(() => assets.createStore(db, { ...assets.configuration(env), directory: join(directory, 'file', 'uploads') }), /cannot use its uploads folder/);
  db.close();
});

test('the server and the desktop app report the same message', (t) => {
  const { directory, filename, env } = setup(t);
  writeFileSync(filename, 'not a database '.repeat(500));
  const processEnv = { ...process.env, ...env, TURBO_DB_PATH: filename, PORT: '0', NODE_ENV: 'production' };
  const server = spawnSync(process.execPath, ['server/index.js'], { encoding: 'utf8', env: processEnv });
  assert.equal(server.status, 1);
  assert.match(server.stderr, new RegExp(`is damaged or is not a ${brand.name} database`));
  // Electron's parentPort, reduced to what server.cjs uses.
  const script = `const { EventEmitter } = require('node:events');
    process.parentPort = Object.assign(new EventEmitter(), { postMessage(message) { process.stdout.write(JSON.stringify(message)); setTimeout(() => process.exit(0), 50); } });
    require('./desktop/server.cjs');
    process.parentPort.emit('message', { data: { type: 'start', accessKey: 'k'.repeat(43) } });`;
  const desktop = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: processEnv });
  assert.equal(desktop.status, 0, 'the process outlives its message');
  const message = JSON.parse(desktop.stdout);
  assert.equal(message.type, 'failed');
  assert.match(message.message, new RegExp(`is damaged or is not a ${brand.name} database`));
  assert.ok(message.message.includes(directory));
});

test('Windows, which cannot flush folders or read-only files, can store files and back up', (t) => {
  const { directory, env, open } = setup(t);
  const { writeDurableFile } = require('../server/assetFiles');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  t.after(() => Object.defineProperty(process, 'platform', platform));
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  const fs = require('node:fs');
  // Windows: FlushFileBuffers needs a handle opened for writing.
  const writable = new Set();
  const { openSync, fsyncSync } = fs;
  t.mock.method(fs, 'openSync', (file, flags, ...rest) => {
    const fd = openSync(file, flags, ...rest);
    if (/[wa+]/.test(String(flags))) writable.add(fd); else writable.delete(fd);
    return fd;
  });
  t.mock.method(fs, 'fsyncSync', (fd) => {
    if (!writable.has(fd)) throw Object.assign(new Error('EPERM: operation not permitted, fsync'), { code: 'EPERM' });
    fsyncSync(fd);
  });
  const db = open();
  mkdirSync(env.TURBO_ASSET_DIR, { recursive: true });
  writeDurableFile(env.TURBO_ASSET_DIR, join(env.TURBO_ASSET_DIR, 'file'), Buffer.from('bytes'));
  assert.equal(createBackup(db, { directory: join(directory, 'backups'), uploadsDirectory: env.TURBO_ASSET_DIR }).complete, true);
  db.close();
});

test('a read-only database folder is explained', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { directory, open, failure } = setup(t);
  open().close();
  chmodSync(directory, 0o500);
  try { assert.match(failure(), /cannot open or write its database/); } finally { chmodSync(directory, 0o700); }
});
