// Imports and exports pass through temporary files, so the memory they take does
// not grow with their size. The files sit beside the uploads because /tmp may be
// memory, as in the container.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { generateId } = require('./ids');
const { httpError } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');

const TEMPORARY = /^transfer_[a-f0-9]{32}\.tmp$/;
const ABANDONED_MS = 6 * 60 * 60 * 1000;
const CHUNK_BYTES = 1024 * 1024;
// Free space that transfers always leave for the database and other uploads.
const RESERVED_BYTES = 64 * 1024 * 1024;

const noSpace = () => httpError(507, `The ${brand.name} server does not have enough free disk space for this. Nothing was changed. Free some space on it, then try again.`);
const storageError = (error) => (['ENOSPC', 'EDQUOT'].includes(error?.code) || /database or disk is full/.test(error?.message) ? noSpace() : error);

const temporaryFile = (directory) => path.join(directory, `${generateId('transfer', 32)}.tmp`);
// An import's spool is named by its token, a UUID, so that whoever cleans up
// after a stopped worker can remove it.
const spoolFile = (directory, token) => path.join(directory, `transfer_${token.replaceAll('-', '')}.tmp`);

function remove(target) {
  try { fs.unlinkSync(target); } catch (error) { if (error.code !== 'ENOENT') console.error('A temporary transfer file could not be removed:', error.message); }
}

// Removes what a server that was stopped during a transfer left behind.
function removeAbandoned(directory) {
  for (const name of fs.readdirSync(directory)) {
    if (!TEMPORARY.test(name)) continue;
    const target = path.join(directory, name);
    try { if (fs.statSync(target).mtimeMs < Date.now() - ABANDONED_MS) remove(target); } catch { /* It finished meanwhile. */ }
  }
}

// A full disk would also stop everyone's saves, so refuse before that happens.
function assertSpace(directory, bytes) {
  const { bavail, bsize } = fs.statfsSync(directory);
  if (bavail * bsize < bytes + RESERVED_BYTES) throw noSpace();
}

// Writes a request body to a new file and resolves to its SHA-256. Rejects when
// the body exceeds the limit, or when nothing arrives for idleMs.
function receive(req, target, { limit, tooLarge, idleMs }) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const output = fs.createWriteStream(target, { flags: 'wx', mode: 0o600 });
    let size = 0;
    let checked = 0;
    let idle;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(idle);
      req.off('data', onData);
      // Read what still arrives, so that the sender gets to see the reply.
      req.resume();
      // Opening may still be under way: once closed, the file can be removed.
      if (output.closed) reject(storageError(error));
      else output.once('close', () => reject(storageError(error))).destroy();
    };
    const waitForData = () => {
      clearTimeout(idle);
      idle = setTimeout(() => fail(httpError(408, 'The upload stopped arriving, so nothing was imported. Check the connection and try again.')), idleMs);
    };
    function onData(chunk) {
      size += chunk.length;
      if (size > limit) { fail(tooLarge()); return; }
      // The size may not have been declared.
      if (size - checked > 16 * CHUNK_BYTES) {
        checked = size;
        try { assertSpace(path.dirname(target), 0); } catch (error) { fail(error); return; }
      }
      hash.update(chunk);
      waitForData();
      if (output.write(chunk)) return;
      // The disk is behind, not the sender.
      clearTimeout(idle);
      req.pause();
      output.once('drain', () => { if (settled) return; req.resume(); waitForData(); });
    }
    req.on('data', onData);
    req.once('end', () => { clearTimeout(idle); if (!settled) output.end(); });
    req.once('error', fail);
    req.once('close', () => { if (!req.complete) fail(httpError(499, 'The upload was interrupted. Nothing was imported.')); });
    output.on('error', fail);
    output.once('finish', () => {
      if (settled) return;
      settled = true;
      resolve(hash.digest('hex'));
    });
    waitForData();
  });
}

// Each chunk is valid only until the next one is read.
function* readChunks(source) {
  const fd = fs.openSync(source, 'r');
  const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
  try {
    for (;;) {
      const length = fs.readSync(fd, chunk);
      if (!length) return;
      yield chunk.subarray(0, length);
    }
  } finally { fs.closeSync(fd); }
}

function writeParts(target, parts, progress = () => {}) {
  const fd = fs.openSync(target, 'wx', 0o600);
  try {
    let text = '';
    for (const part of parts) {
      if (typeof part !== 'string') {
        fs.writeFileSync(fd, text);
        text = '';
        fs.writeFileSync(fd, part);
        progress();
        continue;
      }
      text += part;
      if (text.length < CHUNK_BYTES) continue;
      fs.writeFileSync(fd, text);
      text = '';
      progress();
    }
    fs.writeFileSync(fd, text);
  } finally { fs.closeSync(fd); }
}

// Keeps the embedded files of an import out of memory between decoding and
// storing them. keep() returns a function that reads the bytes back; they are
// valid only until another file is read.
function openSpool(target) {
  const fd = fs.openSync(target, 'wx+', 0o600);
  let end = 0;
  let buffer = Buffer.alloc(0);
  return {
    keep(bytes) {
      const start = end;
      const size = bytes.length;
      for (let written = 0; written < bytes.length;) written += fs.writeSync(fd, bytes, written, bytes.length - written, start + written);
      end += bytes.length;
      return () => {
        if (buffer.length < size) buffer = Buffer.allocUnsafe(size);
        const copy = buffer.subarray(0, size);
        for (let read = 0; read < copy.length;) {
          const length = fs.readSync(fd, copy, read, copy.length - read, start + read);
          if (!length) throw new Error('A temporary transfer file is incomplete.');
          read += length;
        }
        return copy;
      };
    },
    close() { fs.closeSync(fd); }
  };
}

module.exports = { temporaryFile, spoolFile, remove, removeAbandoned, assertSpace, receive, readChunks, writeParts, openSpool, storageError };
