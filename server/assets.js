const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { privateDirectory } = require('./assetAccess');
const { acquireBackupLock } = require('./backupLock');
const { ASSET_ID, filePath, quarantinePath, writeDurableFile } = require('./assetFiles');
const { generateId } = require('./ids');
const { addColumnIfMissing } = require('./schema');
const { immediateTransaction } = require('./transaction');
const { KEEP_DAYS, createUploadsFolder } = require('./uploadsFolder');
const { formatAssetLink } = require('../shared/assetLinks.mjs');
const { MAX_FILE_NAME_LENGTH, isFileName, detectType } = require('../shared/assetTypes.mjs');
const { badRequest, conflict, httpError } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');

const DEFAULT_ACCOUNT_STORAGE_BYTES = 1024 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'text/html', 'image/svg+xml'];
const DEFAULT_TYPES = TYPES.filter((type) => !['text/html', 'image/svg+xml'].includes(type));
function bounded(env, key, fallback, min, max) {
  const value = env[key] === undefined ? fallback : Number(env[key]);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${key} must be an integer between ${min} and ${max}.`);
  return value;
}
function configuration(env = process.env) {
  const allowedTypes = env.TURBO_ASSET_TYPES === undefined ? DEFAULT_TYPES : env.TURBO_ASSET_TYPES.split(',').map((type) => type.trim());
  if (!allowedTypes.length || allowedTypes.some((type) => !TYPES.includes(type))) throw new Error(`TURBO_ASSET_TYPES must be a comma-separated subset of ${TYPES.join(', ')}.`);
  const directory = privateDirectory(path.resolve(env.TURBO_ASSET_DIR || path.join(path.dirname(env.TURBO_DB_PATH || path.join(__dirname, '..', 'turbo.db')), 'uploads')));
  return {
    directory,
    maxBytes: bounded(env, 'TURBO_ASSET_MAX_BYTES', 10 * 1024 * 1024, 1, 25 * 1024 * 1024),
    maxPerMap: bounded(env, 'TURBO_ASSETS_PER_MAP', 200, 1, 10000),
    maxPerNode: bounded(env, 'TURBO_ASSETS_PER_NODE', 32, 1, 128),
    maxPerAccount: bounded(env, 'TURBO_ACCOUNT_STORAGE_BYTES', DEFAULT_ACCOUNT_STORAGE_BYTES, 1, 2 ** 50),
    graceMs: bounded(env, 'TURBO_ASSET_GRACE_SECONDS', 86400, 60, 2592000) * 1000,
    allowedTypes
  };
}
function generatedId() { return generateId('asset', 32); }
function contentHash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function filename(value) {
  if (!isFileName(value)) throw badRequest(`Use a file name of 1–${MAX_FILE_NAME_LENGTH} characters without paths or control characters.`);
  return value.trim();
}
function initialize(db) {
  addColumnIfMissing(db, 'nodes', 'asset_ids', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing(db, 'nodes', 'images', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing(db, 'nodes', 'attachment_labels', "TEXT NOT NULL DEFAULT '{}'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      name TEXT NOT NULL, media_type TEXT NOT NULL, size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_assets_map ON assets(map_id);
    CREATE TABLE IF NOT EXISTS asset_upload_receipts (
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      upload_id TEXT NOT NULL,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      content_hash TEXT,
      PRIMARY KEY (map_id, upload_id)
    );
    CREATE TABLE IF NOT EXISTS asset_deletions (id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS asset_delete_queue BEFORE DELETE ON assets BEGIN
      INSERT OR IGNORE INTO asset_deletions(id) VALUES (OLD.id);
    END;
  `);
  initializeReceipts(db);
}

// Separate so the schema migration can add the column to databases created by
// releases whose receipts only recorded a name and size.
function initializeReceipts(db) {
  addColumnIfMissing(db, 'asset_upload_receipts', 'content_hash', 'TEXT');
}

// Labels belong to the node reference, so renaming never changes a shared
// upload's filename or rewrites the labels in retained content versions.
function attachmentLabels(ids, value, previous = '{}') {
  if (value === undefined) {
    value = Object.fromEntries(Object.entries(JSON.parse(previous)).filter(([id]) => ids.includes(id)));
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.entries(value).some(([id, label]) =>
    !ids.includes(id) || typeof label !== 'string' || !label.trim() || label.length > 180 ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(label))) {
    throw badRequest('Attachment labels must name attached files and contain 1–180 characters without control characters.');
  }
  return JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([id, label]) => [id, label.trim()])));
}

// Bytes of every upload in an account's projects and templates, including files
// kept only by version history. Imports still being written count toward the
// quota but are not yet the account's to see.
function accountStorageBytes(db, userId, { publishedOnly = false } = {}) {
  return db.prepare(`SELECT COALESCE(SUM(size), 0) AS bytes FROM (
    SELECT a.size FROM assets a JOIN maps m ON m.id = a.map_id WHERE m.user_id = ?${publishedOnly ? " AND m.import_state = 'ready'" : ''}
    UNION ALL SELECT a.size FROM template_assets a JOIN templates t ON t.id = a.template_id WHERE t.user_id = ?)`).get(userId, userId).bytes;
}

function durableCleanupBarrier(db) {
  try {
    // A FULL checkpoint synchronizes the WAL and database whatever the
    // connection's synchronous setting. Partial/busy checkpoints authorize no unlink.
    const result = db.prepare('PRAGMA main.wal_checkpoint(FULL)').get();
    return result?.busy === 0 && result.log === result.checkpointed &&
      (result.log >= 0 || db.prepare('PRAGMA journal_mode').get().journal_mode === 'memory');
  } catch (_) { return false; }
}

function createStore(db, config = configuration(), io = fs) {
  try { io.mkdirSync(config.directory, { recursive: true, mode: 0o700 }); }
  catch (error) {
    throw new Error(`${brand.name} cannot use its uploads folder, ${config.directory} (${error.code}). Nothing was changed. `
      + `Check that its disk is connected and that your account may change files there, then start ${brand.name} again.`, { cause: error });
  }
  // Validate the physical target too, so symlinks cannot put files in public roots.
  config = { ...config, directory: privateDirectory(io.realpathSync(config.directory)) };
  const folder = createUploadsFolder(db, config.directory, io);
  // Without a claim nothing is deleted, so a folder that cannot be written now
  // does not stop the server. maintenance() tries again and reports the reason.
  try { folder.claim(); } catch (_) { /* See above. */ }
  // Called with each id whose file was removed, for caches derived from files.
  const removalListeners = new Set();
  function onRemove(listener) {
    removalListeners.add(listener);
    return () => removalListeners.delete(listener);
  }
  function validateReferenceIds(value) {
    if (!Array.isArray(value) || value.length > config.maxPerNode || value.some((id) => typeof id !== 'string' || !ASSET_ID.test(id)) || new Set(value).size !== value.length) {
      throw badRequest(`asset_ids must contain at most ${config.maxPerNode} unique server-generated asset identifiers.`);
    }
    return value;
  }
  function references(mapId, value) {
    validateReferenceIds(value);
    const find = db.prepare('SELECT 1 FROM assets WHERE id = ? AND map_id = ?');
    for (const id of value) if (!find.get(id, mapId)) throw badRequest('Every asset reference must belong to this map. Upload the file before saving its reference.');
    return JSON.stringify(value);
  }
  const hasNodeDescription = () => Boolean(db.prepare("SELECT 1 FROM pragma_table_info('nodes') WHERE name = 'description'").get());
  function retained(asset) {
    const token = formatAssetLink(asset.id);
    return Boolean(db.prepare(`SELECT 1 FROM nodes n, json_each(n.asset_ids) ref
      WHERE n.map_id = ? AND ref.value = ? LIMIT 1`).get(asset.map_id, asset.id) ||
      (hasNodeDescription() && db.prepare('SELECT 1 FROM nodes WHERE map_id = ? AND instr(description, ?) > 0 LIMIT 1').get(asset.map_id, token)) ||
      db.prepare(`SELECT 1 FROM version_changes c WHERE c.map_id = ? AND (
        EXISTS (SELECT 1 FROM json_each(json_extract(c.before_data, '$.asset_ids')) WHERE value = ?) OR
        EXISTS (SELECT 1 FROM json_each(json_extract(c.after_data, '$.asset_ids')) WHERE value = ?) OR
        instr(COALESCE(json_extract(c.before_data, '$.description'), ''), ?) > 0 OR
        instr(COALESCE(json_extract(c.after_data, '$.description'), ''), ?) > 0
      ) LIMIT 1`).get(asset.map_id, asset.id, asset.id, token, token));
  }
  function drain() {
    const deletions = db.prepare('SELECT id FROM asset_deletions').all();
    if (!deletions.length) return 0;
    if (!folder.isOwner()) return deletions.length;
    const unlock = acquireBackupLock(db);
    if (!unlock) return deletions.length;
    try {
      if (!durableCleanupBarrier(db)) return deletions.length;
      let pending = 0;
      for (const { id } of deletions) {
        try {
          for (const file of [filePath(config.directory, id), quarantinePath(config.directory, id)]) {
            if (io.existsSync(file)) io.unlinkSync(file);
          }
          for (const listener of removalListeners) listener(id);
          db.prepare('DELETE FROM asset_deletions WHERE id = ?').run(id);
        } catch (_) { pending++; }
      }
      return pending;
    } finally { unlock(); }
  }
  // Project imports and ordinary uploads share the same validation and durable
  // writes. A failed multi-file import rolls back every row and removes its files.
  function transactionWithUploads(callback) {
    const createdFiles = [];
    try {
      return immediateTransaction(db, () =>
        callback((mapId, name, bytes, uploadId = null, explicitId = null) => writeUpload(mapId, name, bytes, uploadId, createdFiles, explicitId)));
    } catch (error) {
      for (const target of createdFiles) {
        try { io.unlinkSync(target); } catch (_) { /* Startup orphan sweep retries after the grace period. */ }
      }
      throw error;
    }
  }
  function upload(mapId, name, bytes, uploadId = null) {
    return transactionWithUploads((write) => write(mapId, name, bytes, uploadId));
  }
  function writeUpload(mapId, name, bytes, uploadId, createdFiles, explicitId = null) {
    name = filename(name);
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw badRequest('The file is empty. Choose a non-empty file.');
    if (bytes.length > config.maxBytes) throw httpError(413, `File is too large. Maximum upload size is ${config.maxBytes} bytes.`);
    const type = detectType(bytes);
    if (!config.allowedTypes.includes(type)) throw httpError(415, `Unsupported file content. Allowed types: ${config.allowedTypes.join(', ')}.`);
    const id = explicitId || generatedId();
    assertUploadQuota(mapId, bytes.length);
    // The file is durable before SQLite commits a reference to it.
    writeDurableFile(config.directory, filePath(config.directory, id), bytes, { io, onCreate: (target) => createdFiles.push(target) });
    db.prepare('INSERT INTO assets(id, map_id, name, media_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, mapId, name, type, bytes.length, new Date().toISOString());
    if (uploadId) db.prepare('INSERT INTO asset_upload_receipts (map_id, upload_id, asset_id, content_hash) VALUES (?, ?, ?, ?)')
      .run(mapId, uploadId, id, contentHash(bytes));
    return db.prepare('SELECT * FROM assets WHERE id = ?').get(id);
  }
  // size is the bytes of all the files about to be added.
  function assertUploadQuota(mapId, size, files = 1) {
    if (db.prepare('SELECT COUNT(*) AS count FROM assets WHERE map_id = ?').get(mapId).count + files > config.maxPerMap) {
      throw conflict(`This map has reached its ${config.maxPerMap}-file limit, including files retained by history. Reclaim unused uploads or use another map.`);
    }
    const owner = db.prepare('SELECT user_id FROM maps WHERE id = ?').get(mapId);
    if (owner) assertAccountQuota(owner.user_id, size);
  }
  function assertAccountQuota(userId, size) {
    if (accountStorageBytes(db, userId) + size > (config.maxPerAccount ?? DEFAULT_ACCOUNT_STORAGE_BYTES)) {
      throw conflict('Your account has reached its upload storage quota, including files retained by history and files in templates. Reclaim unused uploads before uploading another file.');
    }
  }
  function remove(asset) {
    immediateTransaction(db, () => {
      if (retained(asset)) throw conflict('This file is still referenced by a node or retained version history. Detaching or deleting a node preserves its files for undo.');
      db.prepare('DELETE FROM assets WHERE id = ? AND map_id = ?').run(asset.id, asset.map_id);
    });
    return drain();
  }
  function reclaim(mapId, now = Date.now()) {
    let reclaimed = 0;
    for (const asset of db.prepare('SELECT * FROM assets WHERE map_id = ? AND created_at <= ?').all(mapId, new Date(now - config.graceMs).toISOString())) {
      if (!retained(asset)) { remove(asset); reclaimed++; }
    }
    return { reclaimed, cleanupPending: drain() };
  }
  function maintenance() {
    const mine = folder.claim();
    const { wanted, unknown, expired } = folder.survey(Date.now() - config.graceMs);
    const cleanup = mine && unknown.length + expired.length > 0;
    let failure = null;
    // One file that cannot be moved, such as one that is open on Windows, must
    // not hold up the others.
    const each = (ids, action) => ids.filter((id) => {
      try { action(id); return true; } catch (error) { failure ??= error; return false; }
    }).length;
    const unlock = wanted.length || cleanup ? acquireBackupLock(db) : null;
    if (unlock) {
      try {
        each(wanted, folder.putBack);
        // An absent metadata row may be a recent deletion that a power cut could
        // undo, so cleanup requires the same durability barrier as queued deletions.
        if (cleanup && durableCleanupBarrier(db)) {
          each(expired, (id) => io.unlinkSync(quarantinePath(config.directory, id)));
          const moved = each(unknown, folder.setAside);
          if (moved) console.log(`Moved ${moved} uploaded file(s) that no project in this database uses to ${folder.quarantine}. `
            + `${brand.name} deletes them after ${KEEP_DAYS} days, and puts them back if a database that uses them is opened.`);
        }
      } finally { unlock(); }
    }
    const pending = drain();
    if (failure) throw failure;
    return pending;
  }
  return { config, ownsFolder: folder.isOwner, onRemove, references, validateReferenceIds, assertUploadQuota, assertAccountQuota, retained, upload, transactionWithUploads, remove, reclaim, drain, maintenance };
}
module.exports = { configuration, generatedId, contentHash, filePath, filename, detectType, initialize, initializeReceipts, attachmentLabels, accountStorageBytes, createStore, durableCleanupBarrier };
