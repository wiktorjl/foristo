const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { databaseFile, acquireBackupLock } = require('./backupLock');
const { privateDirectory } = require('./assetAccess');
const aiKeys = require('./aiKeys');
const { ASSET_ID, locateAssetFile } = require('./assetFiles');
const { rename, syncDirectory, syncFile } = require('./durableFiles');
const { hasTable } = require('./schema');

// A snapshot from before a schema upgrade is the only way back to the older
// version, and a problem may take weeks to notice.
const UPGRADE_SNAPSHOT_DAYS = 90;

// An operator may share one backup root across databases and manual exports.
// A path change starts a new retention group and leaves old snapshots intact.
const backupSourceId = (filename) => createHash('sha256').update(path.resolve(filename)).digest('hex');
const snapshotName = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const automatic = (reason) => reason === 'schema-upgrade' || reason === 'image-change';

function copyPrivate(source, target) {
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(target, 0o600);
  syncFile(target);
}

// Uploaded files are written once (exclusive create) and afterwards only ever
// moved or unlinked, never modified, so a hard link keeps exactly the snapshotted
// bytes without copying them and without using more disk. Where links are
// impossible (another filesystem, no permission) the file is copied.
function linkOrCopyPrivate(source, target) {
  try { fs.linkSync(source, target); }
  catch (error) {
    if (!['EXDEV', 'EPERM', 'EMLINK', 'ENOTSUP', 'EACCES'].includes(error.code)) throw error;
    copyPrivate(source, target);
  }
}

function hashFile(filename) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filename, 'r');
  const buffer = Buffer.alloc(64 * 1024);
  try {
    for (let length; (length = fs.readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, length));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

// Copies one file into a backup. Returns what is wrong with a source that cannot
// be read: a damaged upload must not prevent backups and upgrades. Failing to
// write the backup still throws.
function copyInput(source, target, copy) {
  const unreadable = (error) => (error.code === 'ENOENT' ? 'missing' : `unreadable (${error.code})`);
  try {
    if (!fs.lstatSync(source).isFile()) return 'not a regular file';
    fs.accessSync(source, fs.constants.R_OK);
  } catch (error) { return unreadable(error); }
  try { copy(source, target); } catch (error) {
    try { hashFile(source); } catch (readError) {
      fs.rmSync(target, { force: true });
      return unreadable(readError);
    }
    throw error;
  }
  return null;
}

// linkUploads: the automatic pre-upgrade snapshot links uploads instead of copying
// them, so the start-up pause does not grow with the size of the uploads. A manual
// backup always writes a self-contained copy. Uploads or AI keys that cannot be
// read are listed in the manifest's `missing`, and `complete` is then false.
function createBackup(db, { directory, uploadsDirectory, reason = 'manual', buildId = null, linkUploads = false } = {}) {
  const filename = databaseFile(db);
  if (!filename) throw new Error('An in-memory database cannot be backed up to the deployment backup directory.');
  const root = privateDirectory(path.resolve(directory || `${filename}.backups`));
  const uploads = path.resolve(uploadsDirectory || process.env.TURBO_ASSET_DIR || path.join(path.dirname(filename), 'uploads'));
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const unlock = acquireBackupLock(db);
  if (!unlock) throw new Error('Another backup or file cleanup of this database is already running. Nothing was changed. Wait for it to finish, then try again.');
  const name = `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}`;
  const sourceId = backupSourceId(filename);
  const pending = path.join(root, `.turbo-${sourceId}-${name}.partial`);
  const target = path.join(root, name);
  let snapshot;
  try {
    fs.mkdirSync(pending, { mode: 0o700 });
    const database = path.join(pending, 'turbo.db');
    db.prepare('VACUUM INTO ?').run(database);
    fs.chmodSync(database, 0o600);
    snapshot = new DatabaseSync(database, { readOnly: true });
    const assets = hasTable(snapshot, 'assets') ? snapshot.prepare(`SELECT a.id, a.name, a.size, m.title AS project
      FROM assets a LEFT JOIN maps m ON m.id = a.map_id ORDER BY a.id`).all() : [];
    if (hasTable(snapshot, 'template_assets')) {
      assets.push(...snapshot.prepare(`SELECT a.id, a.name, a.size, t.name AS template
        FROM template_assets a LEFT JOIN templates t ON t.id = a.template_id ORDER BY a.id`).all());
    }
    const assetDirectory = path.join(pending, 'uploads');
    fs.mkdirSync(assetDirectory, { mode: 0o700 });
    const missing = { uploads: [], unreadableApiKeys: 0 };
    let copied = 0;
    for (const asset of assets) {
      let problem = 'invalid identifier';
      if (ASSET_ID.test(asset.id)) {
        const target = path.join(assetDirectory, `${asset.id}.blob`);
        problem = copyInput(locateAssetFile(uploads, asset.id), target, linkUploads ? linkOrCopyPrivate : copyPrivate);
        if (!problem) {
          copied += 1;
          const { size } = fs.statSync(target);
          if (size !== asset.size) problem = `damaged (${size} of ${asset.size} bytes, copied as it is)`;
        }
      }
      if (problem) missing.uploads.push({ ...asset, problem });
    }
    // The key files' names in the backup match its database, turbo.db.
    const keys = aiKeys.keyFiles(filename).map((key, index) =>
      !copyInput(key, path.join(pending, path.basename(aiKeys.keyFiles('turbo.db')[index])), copyPrivate));
    missing.unreadableApiKeys = aiKeys.countUnreadable(snapshot, filename);
    const manifest = { format: 1, sourceId, createdAt: new Date().toISOString(), reason, buildId,
      schemaVersion: snapshot.prepare('PRAGMA user_version').get().user_version,
      database: 'turbo.db', uploads: copied, hasEncryptionKey: keys.some(Boolean),
      databaseSha256: hashFile(database), complete: !missing.uploads.length && !missing.unreadableApiKeys, missing };
    snapshot.close(); snapshot = null;
    fs.writeFileSync(path.join(pending, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    syncFile(database); syncFile(path.join(pending, 'manifest.json')); syncDirectory(assetDirectory); syncDirectory(pending);
    rename(pending, target); syncDirectory(root);
    return { directory: target, ...manifest };
  } finally {
    snapshot?.close();
    fs.rmSync(pending, { recursive: true, force: true });
    unlock();
  }
}

// What an incomplete backup lacks, for the log and the command line.
function describeMissing({ directory, missing }) {
  const listed = missing.uploads.slice(0, 20).map(({ id, problem }) => `  ${id}: ${problem}`);
  if (missing.uploads.length > listed.length) listed.push(`  and ${missing.uploads.length - listed.length} more`);
  return [`This backup is INCOMPLETE: ${directory}`,
    ...(missing.uploads.length ? [`${missing.uploads.length} uploaded file(s) could not be copied whole:`, ...listed,
      'manifest.json in the backup gives their names and projects. If an older backup has them, copy them from its uploads folder to yours.'] : []),
    ...(missing.unreadableApiKeys ? [`${missing.unreadableApiKeys} saved AI provider key(s) cannot be decrypted, because the key file beside the database is missing or was replaced. `
      + 'Put the original .ai-key file back, or enter those keys again under AI models.'] : []),
    'Everything else is in the backup. Nothing was deleted.'].join('\n');
}

function* automaticBackups(directory) {
  if (!fs.existsSync(directory)) return;
  const names = fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && snapshotName.test(entry.name))
    .map((entry) => entry.name).sort().reverse();
  for (const name of names) {
    try {
      const file = path.join(directory, name, 'manifest.json');
      if (!fs.lstatSync(file).isFile()) continue;
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (manifest?.format !== 1 || !automatic(manifest.reason) || manifest.database !== 'turbo.db'
        || !/^[a-f0-9]{64}$/.test(manifest.databaseSha256) || !Number.isSafeInteger(manifest.schemaVersion)
        || !fs.lstatSync(path.join(directory, name, 'turbo.db')).isFile()) continue;
      yield { name, manifest };
    } catch {
      // Unknown or unreadable contents must never be selected for deletion.
    }
  }
}

// The folder of the newest backup that holds a database, made by hand or not.
function newestBackupFolder(directory) {
  try {
    const name = fs.readdirSync(directory).filter((entry) => snapshotName.test(entry) && fs.existsSync(path.join(directory, entry, 'turbo.db'))).sort().at(-1);
    return name ? path.join(directory, name) : null;
  } catch (_) { return null; }
}

function latestBackup(directory, matches = () => true) {
  for (const { manifest } of automaticBackups(directory)) {
    if (matches(manifest)) return manifest;
  }
  return null;
}

function retainBackups(directory, keep = 3, sourceId) {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new Error('Backup retention must keep at least one backup.');
  if (!fs.existsSync(directory)) return;
  // A start that was killed mid-snapshot leaves a hidden .partial directory.
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const partial = /^\.turbo-([a-f0-9]{64})-(.+)\.partial$/.exec(entry.name);
    if (!entry.isDirectory() || !partial || !snapshotName.test(partial[2]) || (sourceId && partial[1] !== sourceId)) continue;
    const target = path.join(directory, entry.name);
    if (Date.now() - fs.statSync(target).mtimeMs > 24 * 3600000) fs.rmSync(target, { recursive: true, force: true });
  }
  // Kept besides the newest `keep`: the latest snapshot from before a schema
  // upgrade, for UPGRADE_SNAPSHOT_DAYS, and the latest complete one, which may
  // hold uploads that newer snapshots lack. That is at most two more per database.
  const kept = new Map();
  for (const { name, manifest } of automaticBackups(directory)) {
    const id = manifest.sourceId;
    if (!/^[a-f0-9]{64}$/.test(id) || (sourceId && id !== sourceId)) continue;
    const state = kept.get(id) || { count: 0, upgrade: false, complete: false };
    kept.set(id, state);
    state.count += 1;
    const upgrade = !state.upgrade && manifest.reason === 'schema-upgrade';
    const complete = !state.complete && manifest.complete !== false;
    state.upgrade ||= upgrade;
    state.complete ||= complete;
    const recent = Date.now() - Date.parse(manifest.createdAt) < UPGRADE_SNAPSHOT_DAYS * 86400000;
    if (state.count <= keep || complete || (upgrade && recent)) continue;
    // The new backup exists, so an old one that cannot be removed is no reason to stop.
    try { fs.rmSync(path.join(directory, name), { recursive: true }); }
    catch (error) { console.warn(`Could not remove the old backup ${path.join(directory, name)} (${error.code}). Delete it by hand if you need the space.`); }
  }
}

module.exports = { createBackup, describeMissing, latestBackup, newestBackupFolder, retainBackups, backupSourceId };
