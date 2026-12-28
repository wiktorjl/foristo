const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { pause } = require('./durableFiles');

const SQLITE_BUSY = 5;
const SQLITE_NOTADB = 26;

function processIdentity(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return `${fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()}:${stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]}`;
  } catch (_) { return null; }
}

function dead(owner) {
  if (!Number.isSafeInteger(owner?.pid) || owner.pid < 1) return false;
  try { process.kill(owner.pid, 0); }
  catch (error) { return error.code === 'ESRCH'; }
  const identity = processIdentity(owner.pid);
  return Boolean(owner.processIdentity && identity && owner.processIdentity !== identity);
}

function databaseFile(db) {
  return db.prepare('PRAGMA database_list').all().find((row) => row.name === 'main')?.file || null;
}

const lockFile = (filename) => `${filename}.backup-lock.db`;

// The lock is SQLite's own exclusive lock on an empty database file. The
// operating system drops it when its process ends, however that happens, so it
// can never be left behind. The file stays, always empty: deleting it would let
// two processes lock two different files.
function holdLockFile(filename) {
  const file = lockFile(filename);
  try {
    // Only ever opened directly while creating it: closing a second descriptor
    // would drop this process's lock on POSIX systems.
    fs.closeSync(fs.openSync(file, 'wx', 0o600));
    // A backup run as root must not lock out the server's own account.
    if (process.getuid?.() === 0) { const { uid, gid } = fs.statSync(filename); fs.chownSync(file, uid, gid); }
  } catch (error) { if (error.code !== 'EEXIST') throw error; }
  for (let attempt = 1; ; attempt += 1) {
    const lock = new DatabaseSync(file);
    try {
      lock.exec('PRAGMA busy_timeout = 0; PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE');
      return lock;
    } catch (error) {
      lock.close();
      if (error.errcode === SQLITE_BUSY) return null;
      // Nobody can hold a file with foreign contents, so emptying it is safe.
      if (error.errcode !== SQLITE_NOTADB || attempt > 1) throw error;
      fs.truncateSync(file, 0);
    }
  }
}

// Versions up to 1.1.26 lock with this directory alone. We hold the lock file,
// so a directory found here belongs to such a version or was left by a crash.
function heldByOlderVersion(directory) {
  if (!fs.existsSync(directory)) return false;
  const read = () => {
    try { return JSON.parse(fs.readFileSync(`${directory}/owner.json`, 'utf8')); } catch (_) { return null; }
  };
  let owner = read();
  if (!owner?.pid) {
    // An older version writes its owner just after creating the directory. If
    // nothing readable follows, a crash or power cut damaged the lock.
    pause(250);
    owner = read();
  }
  if (!Number.isSafeInteger(owner?.pid) || owner.lockFile || dead(owner)) return false;
  // Without /proc (macOS, Windows) another program may have the same process id
  // by now, so there a directory counts only for as long as a backup may take.
  return Boolean(owner.processIdentity) || Date.now() - fs.statSync(directory).mtimeMs < 3600000;
}

// Both backups and physical file reclamation acquire this lock. Metadata may
// continue changing during an online backup; immutable uploaded bytes cannot
// disappear until the database snapshot and its files have been copied.
// Returns a function that releases it, or null while another process holds it.
function acquireBackupLock(db) {
  const filename = databaseFile(db);
  if (!filename) return () => {};
  const lock = holdLockFile(filename);
  if (!lock) return null;
  const directory = `${filename}.backup-lock`;
  let created = false;
  const release = () => {
    // A directory that cannot be removed names lockFile, so it blocks nobody.
    try { if (created) fs.rmSync(directory, { recursive: true, force: true }); } catch (_) { /* See above. */ }
    lock.close();
  };
  try {
    if (heldByOlderVersion(directory)) { release(); return null; }
    fs.rmSync(directory, { recursive: true, force: true });
    // Also shut out an older version that is running at the same time.
    fs.mkdirSync(directory, { mode: 0o700 });
    created = true;
    fs.writeFileSync(`${directory}/owner.json`, JSON.stringify({ pid: process.pid, processIdentity: processIdentity(process.pid),
      lockFile: true, token: randomUUID(), startedAt: new Date().toISOString() }), { mode: 0o600 });
    return release;
  } catch (error) {
    release();
    if (error.code === 'EEXIST') return null;
    throw error;
  }
}

module.exports = { databaseFile, acquireBackupLock, lockFile, processIdentity, dead };
