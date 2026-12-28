import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { acquireBackupLock, lockFile, processIdentity } = require('../server/backupLock');

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-backup-lock-'));
  const filename = join(directory, 'turbo.db');
  const db = new DatabaseSync(filename);
  db.exec('CREATE TABLE data(value)');
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  return { db, filename, folder: `${filename}.backup-lock`, owner: join(`${filename}.backup-lock`, 'owner.json') };
}

const HOLDER = `const { DatabaseSync } = require('node:sqlite');
  const release = require('./server/backupLock').acquireBackupLock(new DatabaseSync(process.argv[1]));
  process.stdout.write(release ? 'held' : 'refused');
  process.stdin.once('data', () => { release(); process.exit(0); });`;

async function holdElsewhere(t, filename) {
  const child = spawn(process.execPath, ['-e', HOLDER, filename], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  assert.equal(String((await once(child.stdout, 'data'))[0]), 'held');
  return child;
}

test('two processes exclude each other, and a released or killed holder lets the next one in at once', async (t) => {
  const { db, filename } = setup(t);
  for (const end of [(child) => child.stdin.write('release'), (child) => child.kill('SIGKILL')]) {
    const child = await holdElsewhere(t, filename);
    assert.equal(acquireBackupLock(db), null);
    assert.equal(spawnSync(process.execPath, ['-e', HOLDER, filename], { encoding: 'utf8', input: '' }).stdout, 'refused');
    end(child);
    await once(child, 'exit');
    const release = acquireBackupLock(db);
    assert.equal(typeof release, 'function');
    assert.equal(acquireBackupLock(db), null, 'one process cannot take it twice');
    release();
  }
});

test('only one of many processes recovers a damaged lock', async (t) => {
  const { filename, folder, owner } = setup(t);
  mkdirSync(folder);
  writeFileSync(owner, '');
  writeFileSync(lockFile(filename), 'damaged '.repeat(200));
  const children = Array.from({ length: 6 }, () => spawn(process.execPath, ['-e', HOLDER, filename], { stdio: ['pipe', 'pipe', 'inherit'] }));
  t.after(() => { for (const child of children) child.kill('SIGKILL'); });
  const answers = await Promise.all(children.map(async (child) => String((await once(child.stdout, 'data'))[0])));
  assert.equal(answers.filter((answer) => answer === 'held').length, 1, answers.join());
});

test('a lock left damaged by a crash or power cut is recovered', (t) => {
  const { db, filename, folder, owner } = setup(t);
  for (const [name, damage] of [
    ['empty owner', () => { mkdirSync(folder); writeFileSync(owner, ''); }],
    ['half an owner', () => { mkdirSync(folder); writeFileSync(owner, '{"pid":12'); }],
    ['no owner', () => mkdirSync(folder)],
    ['a file in place of the folder', () => writeFileSync(folder, '')],
    ['foreign lock file', () => writeFileSync(lockFile(filename), 'damaged '.repeat(200))],
    // The process id now belongs to another program, and nothing can tell (macOS, Windows).
    ['reused process id', () => { mkdirSync(folder); writeFileSync(owner, JSON.stringify({ pid: process.pid, processIdentity: null, lockFile: true })); }],
    ['reused process id from an older version', () => {
      mkdirSync(folder); writeFileSync(owner, JSON.stringify({ pid: process.pid, processIdentity: null }));
      const old = new Date(Date.now() - 2 * 3600000); utimesSync(folder, old, old);
    }]
  ]) {
    damage();
    const release = acquireBackupLock(db);
    assert.equal(typeof release, 'function', name);
    release();
    assert.equal(existsSync(folder), false, name);
    assert.equal(statSync(lockFile(filename)).size, 0, name);
  }
});

test('a running backup of an older version, which knows only the folder, is respected', (t) => {
  const { db, folder, owner } = setup(t);
  mkdirSync(folder);
  writeFileSync(owner, JSON.stringify({ pid: process.pid, processIdentity: processIdentity(process.pid) }));
  assert.equal(acquireBackupLock(db), null);
  assert.ok(existsSync(owner), 'its lock is left alone');
});
