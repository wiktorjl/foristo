// Which database an uploads folder belongs to, and what happens to files in it
// that the open database does not know. Such a file may be left over from an
// interrupted upload. It may also belong to another database, or to a newer copy
// of this one, when a backup or test copy is started beside the same folder. So
// it is set aside in quarantine/, moves back by itself once a database that
// knows it is opened, and is deleted only after KEEP_DAYS.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ASSET_ID, filePath, quarantinePath } = require('./assetFiles');
const { rename, syncFile } = require('./durableFiles');
const { hasTable } = require('./schema');

const KEEP_DAYS = 30;
const KEEP_MS = KEEP_DAYS * 86400000;
const DAY_MS = 86400000;
const ID_KEY = 'uploads_database_id';

function createUploadsFolder(db, directory, io = fs) {
  const markerFile = path.join(directory, '.turbo-database.json');
  const quarantine = path.join(directory, 'quarantine');

  function filesIn(folder) {
    let entries;
    try { entries = io.readdirSync(folder, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    // Never follow symlinks or touch unrelated directory entries.
    return entries.filter((entry) => entry.isFile() && entry.name.endsWith('.blob') && ASSET_ID.test(entry.name.slice(0, -5)))
      .map((entry) => entry.name.slice(0, -5));
  }
  // Uploads, files of templates, and files reserved by an import that is still
  // being written.
  function knownFile() {
    const statements = [db.prepare('SELECT 1 FROM assets WHERE id = ?')];
    if (hasTable(db, 'staged_import_files')) statements.push(db.prepare('SELECT 1 FROM staged_import_files WHERE asset_id = ?'));
    if (hasTable(db, 'template_assets')) statements.push(db.prepare('SELECT 1 FROM template_assets WHERE id = ?'));
    return (id) => statements.some((statement) => statement.get(id));
  }

  // The marker names the database that may clean up this folder, and when that
  // database last used it. databaseId is null while no database has a claim.
  function readMarker() {
    try {
      const marker = JSON.parse(io.readFileSync(markerFile, 'utf8'));
      return Number.isFinite(Date.parse(marker?.usedAt)) ? marker : null;
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }
  function writeMarker(databaseId) {
    const partial = `${markerFile}.${randomUUID()}`;
    try {
      io.writeFileSync(partial, `${JSON.stringify({ databaseId, usedAt: new Date().toISOString() })}\n`, { mode: 0o600 });
      syncFile(partial);
      rename(partial, markerFile);
    } finally { io.rmSync(partial, { force: true }); }
  }

  const storedId = () => hasTable(db, 'schema_state')
    ? db.prepare('SELECT value FROM schema_state WHERE key = ?').get(ID_KEY)?.value ?? null : null;
  function storeId(id) {
    db.exec('CREATE TABLE IF NOT EXISTS schema_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.prepare('INSERT OR IGNORE INTO schema_state(key, value) VALUES (?, ?)').run(ID_KEY, id);
    return storedId();
  }

  function isOwner() {
    const id = storedId();
    return id !== null && readMarker()?.databaseId === id;
  }

  // Ties the folder to this database if that is safe, and tells whether this
  // database may clean it up. Folders from 1.1.26 and earlier have no marker: they
  // go to the first database that knows one of their files. A database that knows
  // none has to wait until the folder's own database has not used it for KEEP_DAYS.
  function claim() {
    const marker = readMarker();
    const id = storedId();
    if (id !== null && marker?.databaseId === id) {
      if (Math.abs(Date.now() - Date.parse(marker.usedAt)) > DAY_MS) writeMarker(id);
      return true;
    }
    const files = [...filesIn(directory), ...filesIn(quarantine)];
    const knowsFiles = files.some(knownFile());
    let mine;
    if (!marker) mine = knowsFiles || !files.length;
    // A copy from before databases had an id shares the id of the original.
    else if (id === null && knowsFiles) mine = true;
    else mine = Date.now() - Date.parse(marker.usedAt) > KEEP_MS;
    if (mine) writeMarker(storeId((id === null && knowsFiles && marker?.databaseId) || randomUUID()));
    else {
      storeId(randomUUID());
      if (!marker) writeMarker(null);
    }
    return mine;
  }

  // Set-aside files this database knows, unknown files unchanged since `before`,
  // and unknown files set aside more than KEEP_DAYS ago.
  function survey(before) {
    const known = knownFile();
    const older = (file, time) => io.statSync(file).mtimeMs <= time;
    const aside = filesIn(quarantine);
    return {
      wanted: aside.filter((id) => known(id) && !io.existsSync(filePath(directory, id))),
      unknown: filesIn(directory).filter((id) => !known(id) && older(filePath(directory, id), before)),
      expired: aside.filter((id) => !known(id) && older(quarantinePath(directory, id), Date.now() - KEEP_MS))
    };
  }
  function putBack(id) { rename(quarantinePath(directory, id), filePath(directory, id)); }
  function setAside(id) {
    io.mkdirSync(quarantine, { recursive: true, mode: 0o700 });
    // The time of the move, from which KEEP_DAYS count. Set first, so that a
    // crash in between cannot leave an old file that looks due for deletion.
    const now = new Date();
    io.utimesSync(filePath(directory, id), now, now);
    rename(filePath(directory, id), quarantinePath(directory, id));
  }

  return { quarantine, isOwner, claim, survey, putBack, setAside };
}

module.exports = { KEEP_DAYS, createUploadsFolder };
