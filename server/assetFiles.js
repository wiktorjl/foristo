// The upload directory's files. Each upload is one file named by its
// server-generated id; reading checks the file still matches its metadata.
const fs = require('node:fs');
const path = require('node:path');
const { syncDirectory } = require('./durableFiles');
const { badRequest } = require('../shared/errors.mjs');

const ASSET_ID = /^asset_[a-f0-9]{32}$/;

function filePath(directory, id) {
  if (!ASSET_ID.test(id)) throw badRequest('Invalid asset id. Use the server-generated asset identifier.');
  return path.join(directory, `${id}.blob`);
}

// Where uploadsFolder.js sets aside files that no database row names.
function quarantinePath(directory, id) {
  return filePath(path.join(directory, 'quarantine'), id);
}

// An upload's file, also while it is set aside. A missing upload gives its
// ordinary path.
function locateAssetFile(directory, id, io = fs) {
  const [file, setAside] = [filePath(directory, id), quarantinePath(directory, id)];
  return !io.existsSync(file) && io.existsSync(setAside) ? setAside : file;
}

// Opens an upload for reading without following links. A missing file, or one
// whose size differs from its metadata, fails instead of serving other bytes.
function openAssetFile(directory, asset, io = fs) {
  const fd = io.openSync(locateAssetFile(directory, asset.id, io), io.constants.O_RDONLY | io.constants.O_NOFOLLOW);
  try {
    const stat = io.fstatSync(fd);
    if (!stat.isFile() || stat.size !== asset.size) throw new Error('File size does not match metadata.');
    return fd;
  } catch (error) {
    io.closeSync(fd);
    throw error;
  }
}

function readAssetFile(directory, asset, io = fs) {
  const fd = openAssetFile(directory, asset, io);
  try { return io.readFileSync(fd); } finally { io.closeSync(fd); }
}

// Creates a new file and flushes it and its directory entry, so the file is
// durable before the database records a reference to it. `onCreate` runs as
// soon as the file exists, so a caller can remove it if a later step fails.
function writeDurableFile(directory, target, bytes, { io = fs, onCreate = () => {} } = {}) {
  const fd = io.openSync(target, 'wx', 0o600);
  try {
    onCreate(target);
    io.writeFileSync(fd, bytes);
    io.fsyncSync(fd);
  } finally {
    io.closeSync(fd);
  }
  syncDirectory(directory, io);
}

module.exports = { ASSET_ID, filePath, quarantinePath, locateAssetFile, openAssetFile, readAssetFile, writeDurableFile };
