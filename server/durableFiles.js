// Making files and folder entries survive a power cut, on Linux, macOS and
// Windows. Node flushes a Mac's drive cache too when it syncs a file.
const fs = require('node:fs');

// Pragmas for connections whose commits are acknowledged to someone. FULL syncs
// the write-ahead log on every commit; macOS needs fullfsync to pass the drive
// cache as well (it has no effect elsewhere).
const DURABLE_COMMITS = 'PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA checkpoint_fullfsync = ON;';

function syncFile(filename) {
  // Windows refuses to flush a file that is open for reading only.
  const fd = fs.openSync(filename, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

// Makes created and renamed entries durable. Windows cannot flush a folder and
// needs no such step: NTFS journals its entries.
function syncDirectory(directory, io = fs) {
  if (process.platform === 'win32') return;
  const fd = io.openSync(directory, 'r');
  try { io.fsyncSync(fd); } finally { io.closeSync(fd); }
}

// On Windows a virus scanner or indexer can hold a new file open for a moment.
function rename(source, target) {
  for (let attempt = 1; ; attempt += 1) {
    try { return fs.renameSync(source, target); }
    catch (error) {
      if (process.platform !== 'win32' || attempt === 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      pause(100);
    }
  }
}

function pause(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

module.exports = { DURABLE_COMMITS, syncFile, syncDirectory, rename, pause };
