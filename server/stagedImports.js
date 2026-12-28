const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const assets = require('./assets');
const images = require('./images');
const tours = require('./tours');
const opml = require('./opml');
const fingerprint = require('./historyFingerprint');
const { filePath, writeDurableFile } = require('./assetFiles');
const { DURABLE_COMMITS } = require('./durableFiles');
const { processIdentity, databaseFile, dead } = require('./backupLock');
const { generateId } = require('./ids');
const { assertProjectBudget } = require('./requestBudget');
const { assertRoomForProject } = require('./textLimits');
const { spoolFile, openSpool, readChunks, remove } = require('./transferFiles');
const { addColumnIfMissing } = require('./schema');
const { immediateTransaction } = require('./transaction');
const { normalizeIdeaFields, storedIdea, IDEA_INSERT_FIELDS, IDEA_CONTENT_FIELDS } = require('../shared/ideaFields.mjs');
const { assetLinks, formatAssetLink, replaceAssetLinks } = require('../shared/assetLinks.mjs');
const { quote, missingFromImport, adjustedText } = require('./transferNotices');
const { creationTime, relationshipLabel } = require('../shared/formatting.mjs');
const { validateHierarchy } = require('../shared/hierarchy.mjs');
const { ideaGroups, remapGroups } = require('../shared/ideaGroups.mjs');
const { invalid, object, text, withFullTitle } = opml;
const newId = (prefix) => generateId(prefix, 32);
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
// "Last edited" survives an import. Creation times don't: they order ideas, so
// an import assigns new ones in outline order. A time that is not one the app
// writes, or lies in the future, becomes the import time.
function editedAt(value, now) {
  try { return value !== undefined && creationTime(value) <= now ? value : now; } catch { return now; }
}
const BATCH_ROWS = 100;
const BATCH_MS = 8;

function initialize(db) {
  addColumnIfMissing(db, 'maps', 'import_state', "TEXT NOT NULL DEFAULT 'ready' CHECK(import_state IN ('staging', 'ready'))");
  db.exec(`CREATE TABLE IF NOT EXISTS staged_imports (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    import_id TEXT NOT NULL, content_hash TEXT NOT NULL,
    map_id TEXT NOT NULL UNIQUE REFERENCES maps(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE, owner_pid INTEGER NOT NULL, owner_identity TEXT, owner_database TEXT NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY(user_id, import_id)
  );
  CREATE TABLE IF NOT EXISTS staged_import_files (
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL UNIQUE, PRIMARY KEY(map_id, asset_id)
  );
  CREATE TRIGGER IF NOT EXISTS staged_file_delete_queue BEFORE DELETE ON staged_import_files
    WHEN NOT EXISTS (SELECT 1 FROM assets WHERE id=OLD.asset_id)
    BEGIN INSERT OR IGNORE INTO asset_deletions(id) VALUES(OLD.asset_id); END;`);
}

// Everything proportional to document size, including validation and hashing,
// happens before acquiring a SQLite writer lock. Embedded files stay outside
// memory (options.keep), except while each is checked.
function prepareImport(store, chunks, userId, options) {
  const document = opml.decode(chunks, store.config, options);
  const metadata = document.metadata || {};
  let rootId = metadata.root_node_id;
  const roots = document.nodes.filter((node) => node.parent === null);
  if (document.metadata) {
    if (!roots.some((node) => node.id === rootId)) invalid('The project root must reference a top-level outline.');
  } else if (roots.length === 1) rootId = roots[0].id;
  else {
    if (document.nodes.length >= opml.MAX_NODES) invalid(opml.TOO_MANY_IDEAS, 413);
    rootId = newId('outline');
    for (const node of roots) node.parent = rootId;
    for (const node of document.nodes) node.depth++;
    document.nodes.unshift({ id: rootId, label: document.title, description: '', parent: null, depth: 0, data: {} });
  }
  if (document.longTitle) {
    const root = document.nodes.find((node) => node.id === rootId);
    root.description = withFullTitle(document.longTitle, root.description);
  }
  const mapId = newId('map');
  const ids = new Map(document.nodes.map((node) => [node.id, newId('node')]));
  const timestamp = Date.now();
  const now = new Date(timestamp).toISOString();
  const lastEdited = metadata.last_edited_node_id == null ? rootId : metadata.last_edited_node_id;
  if (!ids.has(lastEdited)) invalid('The last edited idea is missing from the outline.');
  const map = { id: mapId, user_id: userId, title: document.title, description: text(metadata.description ?? '', 2000, 'Project description'),
    root_node_id: ids.get(rootId), last_edited_node_id: ids.get(lastEdited), created_at: now, updated_at: now };
  const files = document.files.map((file) => {
    const name = assets.filename(file.name);
    const bytes = file.read();
    if (!bytes.length) invalid(`The embedded file ${quote(name)} is empty.`);
    if (bytes.length > store.config.maxBytes) invalid(`The embedded file ${quote(name)} is larger than this server allows (${store.config.maxBytes} bytes).`, 413);
    const media_type = assets.detectType(bytes);
    if (!store.config.allowedTypes.includes(media_type)) invalid(`The embedded file ${quote(name)} is of a type this server does not allow. Allowed types: ${store.config.allowedTypes.join(', ')}.`, 415);
    return { source: file.id, id: assets.generatedId(), map_id: mapId, name, read: file.read, media_type, size: bytes.length, created_at: now };
  });
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const fileIds = new Map(files.map((file) => [file.source, file.id]));
  const mediaTypes = new Map(files.map((file) => [file.id, file.media_type]));
  const remapFile = (id) => {
    if (!fileIds.has(id)) invalid('An attachment is missing from this OPML file. Re-export it with embedded attachments.');
    return fileIds.get(id);
  };
  // Links in notes follow their files to the new ids. A link without a file in
  // the document (version 1.1.26 and older left them out) stays and is reported.
  const missingImages = [];
  const relink = (value, idea) => {
    for (const [id, alt] of assetLinks(value)) if (!fileIds.has(id)) missingImages.push({ idea, name: alt });
    return replaceAssetLinks(value, (id) => (fileIds.has(id) ? formatAssetLink(fileIds.get(id)) : undefined));
  };
  let hash = 0n;
  const nodes = document.nodes.map((node, index) => {
    const data = node.data;
    const refs = data.asset_ids ?? [];
    if (!Array.isArray(refs)) invalid('Idea attachments must be an array.');
    const assetIds = refs.map(remapFile);
    store.validateReferenceIds(assetIds);
    const imageRefs = data.images ?? [];
    if (!Array.isArray(imageRefs)) invalid('Idea images must be an array.');
    const nodeImages = imageRefs.map((image) => ({ asset_id: remapFile(object(image, 'Image').asset_id), alt: image.alt }));
    const labels = Object.fromEntries(Object.entries(object(data.attachment_labels ?? {}, 'Attachment labels')).map(([id, label]) => [remapFile(id), label]));
    text(data.color ?? 'default', 100, 'Idea color');
    const groups = remapGroups(ideaGroups(data.groups ?? []), (id) => ids.get(id));
    const fields = normalizeIdeaFields({ ...data, groups, label: node.label, description: relink(node.description, node.label),
      x: data.x ?? node.depth * 320, y: data.y ?? index * 100, is_root: node.id === rootId ? 1 : 0,
      created_at: new Date(timestamp - document.nodes.length + index).toISOString(), updated_at: editedAt(data.updated_at, now) }, {}, { legacyColors: true });
    const row = storedIdea({ ...fields, id: ids.get(node.id), map_id: mapId, asset_ids: assetIds,
      images: images.validateReferences(nodeImages, assetIds, (id) => mediaTypes.get(id)), attachment_labels: assets.attachmentLabels(assetIds, labels) });
    hash += fingerprint.entityHash('node', row);
    return row;
  });
  const orders = new Map();
  const edges = document.nodes.filter((node) => node.parent !== null).map((node) => {
    const order = orders.get(node.parent) || 0;
    orders.set(node.parent, order + 1);
    return { id: newId('edge'), map_id: mapId, source_node_id: ids.get(node.parent), target_node_id: ids.get(node.id),
      kind: 'hierarchy', sort_order: order, label: '', created_at: now };
  });
  const links = metadata.cross_links ?? [];
  if (!Array.isArray(links) || links.length > opml.MAX_CROSS_LINKS) invalid(`A project can import at most ${opml.MAX_CROSS_LINKS.toLocaleString('en-US')} cross-links.`);
  for (const link of links) {
    object(link, 'Cross-link');
    if (!ids.has(link.source_node_id) || !ids.has(link.target_node_id) || link.source_node_id === link.target_node_id) invalid('Cross-links must connect two ideas in this outline.');
    edges.push({ id: newId('edge'), map_id: mapId, source_node_id: ids.get(link.source_node_id), target_node_id: ids.get(link.target_node_id),
      kind: 'cross_link', sort_order: null, label: relationshipLabel(link.label ?? '', 'cross_link'), created_at: now });
  }
  validateHierarchy([...ids.values()].map((id) => ({ id })), edges, ids.get(rootId));
  for (const row of edges) hash += fingerprint.entityHash('edge', row);
  const stops = metadata.tour_stops ?? [];
  if (!Array.isArray(stops) || stops.length > 200) invalid('A tour must contain at most 200 stops.');
  const missing = new Map();
  const remappedStops = stops.map((stop) => {
    object(stop, 'Tour stop');
    if (typeof stop.node_id !== 'string' || !stop.node_id || stop.node_id.length > 256) invalid('Invalid tour target.');
    let nodeId = ids.get(stop.node_id) || missing.get(stop.node_id);
    if (!nodeId) { nodeId = newId('node'); missing.set(stop.node_id, nodeId); }
    return { ...stop, node_id: nodeId, ...(typeof stop.notes === 'string' ? { notes: relink(stop.notes, stop.title || 'Presentation tour') } : {}) };
  });
  const owned = new Set([...ids.values(), ...missing.values()]);
  const tour = JSON.stringify(tours.normalizeStops(remappedStops, (id) => owned.has(id)));
  hash += fingerprint.entityHash('tour', tour);
  return { map, files, totalBytes, nodes, edges, missing: [...missing.values()], tour, fingerprint: fingerprint.encode(hash),
    notices: [...missingFromImport(missingImages), ...adjustedText(document)] };
}

function stageExists(db, mapId, token) {
  return Boolean(db.prepare("SELECT 1 FROM staged_imports s JOIN maps m ON m.id=s.map_id WHERE s.map_id=? AND s.token=? AND m.import_state='staging'").get(mapId, token));
}

function databaseIdentity(db) {
  const filename = databaseFile(db);
  if (!filename) return ':memory:';
  const stat = fs.statSync(filename);
  return `${fs.realpathSync(filename)}:${stat.dev}:${stat.ino}`;
}

function abandoned(db, stage) {
  // A backup can be restored while its source server is still alive. The copied
  // reservation belongs to a different physical database, never to that server.
  return stage.owner_pid === 0 || stage.owner_database !== databaseIdentity(db) ||
    dead({ pid: stage.owner_pid, processIdentity: stage.owner_identity });
}

// Deleting a failed stage is also bounded. Removing edges first keeps foreign-key
// cascades small; queued physical cleanup uses the normal backup/checkpoint lock.
function cleanupBatch(db, mapId, token, { keepFiles = false } = {}) {
  return immediateTransaction(db, () => {
    if (!stageExists(db, mapId, token)) return false;
    for (const table of ['edges', 'nodes', 'version_changes', 'node_positions', 'node_view_preferences', 'node_revision_clock', 'assets', 'staged_import_files']) {
      const rows = db.prepare(`SELECT rowid AS rowid${{ staged_import_files: ', asset_id', assets: ', id AS asset_id' }[table] ?? ''} FROM ${table} WHERE map_id=? LIMIT ?`).all(mapId, BATCH_ROWS);
      if (!rows.length) continue;
      const remove = db.prepare(`DELETE FROM ${table} WHERE rowid=?`);
      // Deleting an asset row queues its file for deletion.
      const unqueue = keepFiles && table === 'assets' && db.prepare('DELETE FROM asset_deletions WHERE id=?');
      const queue = !keepFiles && table === 'staged_import_files' && db.prepare('INSERT OR IGNORE INTO asset_deletions(id) VALUES (?)');
      const started = performance.now();
      for (const row of rows) {
        if (queue) queue.run(row.asset_id);
        remove.run(row.rowid);
        if (unqueue) unqueue.run(row.asset_id);
        if (performance.now() - started >= BATCH_MS) break;
      }
      return true;
    }
    db.prepare("DELETE FROM maps WHERE id=? AND import_state='staging'").run(mapId);
    return false;
  });
}

async function discardImport(db, store, token) {
  remove(spoolFile(store.config.directory, token));
  const stage = db.prepare('SELECT * FROM staged_imports WHERE token=?').get(token);
  if (!stage) return;
  // A cleanup worker can itself be interrupted. Persist that the writer has
  // stopped so another authenticated retry may finish reclaiming its stage.
  immediateTransaction(db, () => db.prepare('UPDATE staged_imports SET owner_pid=0 WHERE token=?').run(token));
  while (cleanupBatch(db, stage.map_id, token)) await pause();
  store.drain();
}

// At startup this database may be a backup taken while an import was running that
// a newer copy has since completed. So its files are not deleted here, but left
// for the uploads folder's maintenance to set aside.
function cleanupAbandonedImports(db) {
  for (const stage of db.prepare('SELECT * FROM staged_imports').all()) {
    if (!abandoned(db, stage)) continue;
    while (cleanupBatch(db, stage.map_id, stage.token, { keepFiles: true })) { /* No listener exists yet. */ }
  }
}

// Imports the document in `file`, or in `bytes`, and resolves to the project's
// id with notices about anything that was left out or adjusted.
async function importStaged(db, store, { file, bytes, userId, importId, token = randomUUID(),
  contentHash = createHash('sha256').update(bytes).digest('hex') }, options = {}) {
  const spoolName = spoolFile(store.config.directory, token);
  const spool = openSpool(spoolName);
  try {
    const prepare = () => prepareImport(store, file ? readChunks(file) : [Buffer.from(bytes)], userId, { keep: spool.keep, progress: () => options.progress?.() });
    return await importPlan(db, store, { prepare, userId, importId, token, contentHash }, options);
  } finally {
    spool.close();
    remove(spoolName);
  }
}

async function importPlan(db, store, { prepare, userId, importId, token, contentHash }, { cancelled = () => false, progress = () => {} }) {
  const receiptFor = () => {
    const receipt = db.prepare('SELECT * FROM project_imports WHERE user_id=? AND import_id=?').get(userId, importId);
    if (receipt && receipt.content_hash !== contentHash) invalid('This import identifier was already used for a different file.', 409);
    return receipt;
  };
  const previous = receiptFor();
  if (previous) return { mapId: previous.map_id, notices: prepare().notices };
  const existing = db.prepare('SELECT * FROM staged_imports WHERE user_id=? AND import_id=?').get(userId, importId);
  if (existing) {
    if (existing.content_hash !== contentHash) invalid('This import identifier was already used for a different file.', 409);
    if (abandoned(db, existing)) await discardImport(db, store, existing.token);
    else invalid('This import is still running. Retry shortly with the same import identifier.', 409);
  }
  const plan = prepare();
  const checkCancelled = () => { if (cancelled()) invalid('Project import was cancelled. Retry with the same import identifier.', 499); };
  // Process a queued disconnect after synchronous parsing, before reserving work.
  await pause(); checkCancelled();
  const ownerDatabase = databaseIdentity(db);
  const ownerIdentity = processIdentity(process.pid);
  const replay = immediateTransaction(db, () => {
    const receipt = receiptFor();
    if (receipt) return receipt;
    if (db.prepare('SELECT 1 FROM staged_imports WHERE user_id=? AND import_id=?').get(userId, importId)) invalid('This import is still running. Retry shortly.', 409);
    assertProjectBudget(db, userId);
    assertRoomForProject(db, userId, plan.nodes, plan);
    const map = plan.map;
    db.prepare(`INSERT INTO maps(id,user_id,title,description,root_node_id,last_edited_node_id,created_at,updated_at,import_state)
      VALUES(?,?,?,?,?,?,?,?,'staging')`).run(map.id, userId, map.title, map.description, map.root_node_id, map.last_edited_node_id, map.created_at, map.updated_at);
    if (plan.totalBytes > 0) store.assertUploadQuota(map.id, plan.totalBytes);
    db.prepare('INSERT INTO staged_imports VALUES(?,?,?,?,?,?,?,?,?)').run(userId, importId, contentHash, map.id, token, process.pid, ownerIdentity, ownerDatabase, map.created_at);
    db.prepare("INSERT INTO map_versions(map_id,version,summary,created_at) VALUES(?,1,'Initial version',?)").run(map.id, map.created_at);
  });
  if (replay) return { mapId: replay.map_id, notices: plan.notices };
  const requireStage = () => { if (!stageExists(db, plan.map.id, token)) invalid('Project import was cancelled or the account was removed.', 409); };
  let largestBatch = 0;
  const batch = async (rows, write, kind) => {
    let index = 0;
    while (index < rows.length) {
      checkCancelled();
      immediateTransaction(db, () => {
        requireStage();
        const started = performance.now();
        let count = 0;
        do { write(rows[index++]); count++; } while (index < rows.length && count < BATCH_ROWS && performance.now() - started < BATCH_MS);
        largestBatch = Math.max(largestBatch, performance.now() - started);
      });
      progress({ kind, completed: index, total: rows.length, mapId: plan.map.id, largestBatch });
      await pause();
    }
  };
  const writtenFiles = [];
  try {
    progress({ kind: 'reserved', mapId: plan.map.id });
    for (const file of plan.files) {
      checkCancelled();
      // Reserve the filename before writing it so even a killed worker's bytes
      // are removed by a retry, without waiting for the orphan grace period.
      immediateTransaction(db, () => { requireStage(); db.prepare('INSERT INTO staged_import_files VALUES(?,?)').run(plan.map.id, file.id); });
      writtenFiles.push(file.id);
      writeDurableFile(store.config.directory, filePath(store.config.directory, file.id), file.read());
      immediateTransaction(db, () => {
        requireStage(); store.assertUploadQuota(plan.map.id, file.size);
        db.prepare('INSERT INTO assets(id,map_id,name,media_type,size,created_at) VALUES(?,?,?,?,?,?)').run(file.id, plan.map.id, file.name, file.media_type, file.size, file.created_at);
      });
      progress({ kind: 'file', mapId: plan.map.id });
      await pause();
    }
    const insertNode = db.prepare(`INSERT INTO nodes(${IDEA_INSERT_FIELDS.join(',')}) VALUES(${IDEA_INSERT_FIELDS.map(() => '?').join(',')})`);
    const insertChange = db.prepare('INSERT INTO version_changes(map_id,version,entity_type,entity_id,before_data,after_data) VALUES(?,1,?,?,NULL,?)');
    await batch(plan.nodes, (row) => {
      insertNode.run(...IDEA_INSERT_FIELDS.map((key) => row[key]));
      insertChange.run(plan.map.id, 'node', row.id, JSON.stringify(fingerprint.content(row, IDEA_CONTENT_FIELDS)));
    }, 'nodes');
    const insertEdge = db.prepare(`INSERT INTO edges(${fingerprint.EDGE_FIELDS.join(',')}) VALUES(${fingerprint.EDGE_FIELDS.map(() => '?').join(',')})`);
    await batch(plan.edges, (row) => {
      insertEdge.run(...fingerprint.EDGE_FIELDS.map((key) => row[key]));
      insertChange.run(plan.map.id, 'edge', row.id, JSON.stringify(fingerprint.content(row, fingerprint.EDGE_FIELDS)));
    }, 'edges');
    const insertMissing = db.prepare('INSERT INTO node_positions VALUES(?,?,0,0)');
    await batch(plan.missing, (id) => insertMissing.run(plan.map.id, id), 'missing');
    // File reservations are no longer needed once their asset rows are durable.
    await batch(plan.files, (file) => db.prepare('DELETE FROM staged_import_files WHERE map_id=? AND asset_id=?').run(plan.map.id, file.id), 'files');
    checkCancelled();
    // Syncing the write-ahead log on this commit also makes the batches durable.
    db.exec(DURABLE_COMMITS);
    immediateTransaction(db, () => {
      requireStage();
      if (plan.tour !== '[]') db.prepare('INSERT INTO tour_version_changes VALUES(?,1,?,?)').run(plan.map.id, '[]', plan.tour);
      db.prepare('UPDATE map_versions SET content_hash=? WHERE map_id=? AND version=1').run(plan.fingerprint, plan.map.id);
      db.prepare("UPDATE maps SET tour_stops=?,version=1,revision=1,content_fingerprint=?,import_state='ready' WHERE id=?").run(plan.tour, plan.fingerprint, plan.map.id);
      db.prepare('INSERT INTO project_imports VALUES(?,?,?,?)').run(userId, importId, contentHash, plan.map.id);
      db.prepare('DELETE FROM staged_imports WHERE token=?').run(token);
    });
    progress({ kind: 'published', mapId: plan.map.id, largestBatch });
    return { mapId: plan.map.id, notices: plan.notices };
  } catch (error) {
    await discardImport(db, store, token);
    // Account deletion may have cascaded away the reservation while bytes were
    // being written. Requeue only unreferenced ids from this job; published
    // assets remain untouched if a response failed after the final commit.
    for (let offset = 0; offset < writtenFiles.length; offset += BATCH_ROWS) {
      immediateTransaction(db, () => {
        const queue = db.prepare('INSERT OR IGNORE INTO asset_deletions(id) SELECT ? WHERE NOT EXISTS(SELECT 1 FROM assets WHERE id=?)');
        for (const id of writtenFiles.slice(offset, offset + BATCH_ROWS)) queue.run(id, id);
      });
      await pause();
    }
    store.drain();
    throw error;
  }
}

module.exports = { initialize, prepareImport, importStaged, discardImport, cleanupAbandonedImports };
