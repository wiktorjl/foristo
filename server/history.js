// Version history stores the before/after content of changed entities. Positions
// and view preferences live separately, so restoration never rewinds them.
const { IDEA_CONTENT_FIELDS: NODE_FIELDS, publicIdea } = require('../shared/ideaFields.mjs');
const fingerprint = require('./historyFingerprint');
const { content, EDGE_FIELDS } = fingerprint;
const { migrateHierarchy, validateHierarchy } = require('../shared/hierarchy.mjs');
const { normalizeNodeColor } = require('../shared/formatting.mjs');
const { createHash } = require('node:crypto');
const { getHeapStatistics } = require('node:v8');
const tasks = require('./tasks');
const { nodeStatements } = require('./nodeRecords');
const { addColumnIfMissing, replaceTriggers } = require('./schema');
const { immediateTransaction, readTransaction, withTransaction } = require('./transaction');
const { badRequest, conflict, httpError, notFound } = require('../shared/errors.mjs');

// What an idea costs in replies and memory beside its title and note, so that
// very many empty ideas count toward the text limits too.
const IDEA_BYTES = 512;
const ideaTextBytes = (idea) => (idea ? Buffer.byteLength(idea.label ?? '') + Buffer.byteLength(idea.description ?? '') + IDEA_BYTES : 0);
const MIB = 1024 * 1024;

function jsonRecord(alias, fields) {
  return `json_object(${fields.map((key) => `'${key}', ${alias}.${key}`).join(', ')})`;
}

// Identity covers saved content only. Layout and view preferences can change
// without producing a version, and must not prevent Undo from revisiting one.
function contentHash(db, mapId) {
  const hash = createHash('sha256');
  for (const [table, fields] of [['nodes', NODE_FIELDS], ['edges', EDGE_FIELDS]]) {
    hash.update(table);
    for (const row of db.prepare(`SELECT * FROM ${table} WHERE map_id = ? ORDER BY id`).iterate(mapId)) {
      const record = content(row, fields);
      // Neutral content keeps the identity of versions saved before these
      // fields existed, so Undo can still reuse those versions after upgrading.
      if (table === 'nodes') {
        if (record.emphasis === 'default') delete record.emphasis;
        if (record.icon === 'none') delete record.icon;
        if (record.task === null) delete record.task;
        if (record.style === '{}') delete record.style;
        if (record.groups === '[]') delete record.groups;
        if (record.width === 0) delete record.width;
        if (record.height === 0) delete record.height;
      } else if (record.label === '') delete record.label;
      hash.update(JSON.stringify(record));
    }
  }
  // Empty tours keep the pre-tour hash, so existing Undo targets still match.
  const stops = db.prepare('SELECT tour_stops FROM maps WHERE id = ?').get(mapId).tour_stops;
  if (stops !== '[]') hash.update(`tour:${stops}`);
  return hash.digest('hex');
}

// Triggers that record before/after content of every history field. They are
// generated from the idea-field registry, so they must be regenerated whenever
// the registry changes (see derivedSchema.js).
function versionTriggers() {
  const triggers = [];
  for (const [table, type, fields] of [['nodes', 'node', NODE_FIELDS], ['edges', 'edge', EDGE_FIELDS]]) {
    for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      const name = `version_${type}_${operation.toLowerCase()}`;
      const alias = operation === 'DELETE' ? 'OLD' : 'NEW';
      const before = operation === 'INSERT' ? 'NULL' : jsonRecord('OLD', fields);
      const after = operation === 'DELETE' ? 'NULL' : jsonRecord('NEW', fields);
      const changed = operation === 'UPDATE' ? `AND (${fields.map((key) => `OLD.${key} IS NOT NEW.${key}`).join(' OR ')})` : '';
      triggers.push({ name, sql: `
        CREATE TRIGGER ${name} AFTER ${operation} ON ${table}
        WHEN EXISTS (SELECT 1 FROM version_context WHERE map_id = ${alias}.map_id) ${changed}
        BEGIN
          INSERT INTO version_changes (map_id, version, entity_type, entity_id, before_data, after_data)
          SELECT ${alias}.map_id, version, '${type}', ${alias}.id, ${before}, ${after}
          FROM version_context WHERE map_id = ${alias}.map_id;
        END;
      ` });
    }
  }
  return triggers;
}

function initialize(db) {
  addColumnIfMissing(db, 'maps', 'tour_stops', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing(db, 'maps', 'version', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS map_versions (
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      restored_from_version INTEGER,
      PRIMARY KEY (map_id, version)
    );
    CREATE TABLE IF NOT EXISTS version_changes (
      id INTEGER PRIMARY KEY,
      map_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('node', 'edge')),
      entity_id TEXT NOT NULL,
      before_data TEXT,
      after_data TEXT,
      FOREIGN KEY (map_id, version) REFERENCES map_versions(map_id, version) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_version_changes_map_version ON version_changes(map_id, version, id);
    CREATE TABLE IF NOT EXISTS tour_version_changes (
      map_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      before_data TEXT NOT NULL,
      after_data TEXT NOT NULL,
      PRIMARY KEY (map_id, version),
      FOREIGN KEY (map_id, version) REFERENCES map_versions(map_id, version) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS version_context (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      map_id TEXT NOT NULL,
      version INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS version_tour_update AFTER UPDATE OF tour_stops ON maps
    WHEN OLD.tour_stops IS NOT NEW.tour_stops
      AND EXISTS (SELECT 1 FROM version_context WHERE map_id = NEW.id)
    BEGIN
      INSERT INTO tour_version_changes (map_id, version, before_data, after_data)
      SELECT NEW.id, version, OLD.tour_stops, NEW.tour_stops FROM version_context WHERE map_id = NEW.id
      ON CONFLICT(map_id, version) DO UPDATE SET after_data = excluded.after_data;
    END;
    CREATE TABLE IF NOT EXISTS node_positions (
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      PRIMARY KEY (map_id, node_id)
    );
    INSERT OR IGNORE INTO node_positions (map_id, node_id, x, y) SELECT map_id, id, x, y FROM nodes;
    CREATE TABLE IF NOT EXISTS node_view_preferences (
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      detail_view_mode TEXT NOT NULL,
      PRIMARY KEY (map_id, node_id)
    );
    INSERT OR IGNORE INTO node_view_preferences SELECT map_id, id, detail_view_mode FROM nodes;
    CREATE TRIGGER IF NOT EXISTS node_view_preference_insert AFTER INSERT ON nodes BEGIN
      INSERT INTO node_view_preferences VALUES (NEW.map_id, NEW.id, NEW.detail_view_mode)
      ON CONFLICT(map_id, node_id) DO UPDATE SET detail_view_mode = excluded.detail_view_mode;
    END;
    CREATE TRIGGER IF NOT EXISTS node_view_preference_update AFTER UPDATE OF detail_view_mode ON nodes BEGIN
      INSERT INTO node_view_preferences VALUES (NEW.map_id, NEW.id, NEW.detail_view_mode)
      ON CONFLICT(map_id, node_id) DO UPDATE SET detail_view_mode = excluded.detail_view_mode;
    END;
    CREATE TRIGGER IF NOT EXISTS node_position_insert AFTER INSERT ON nodes BEGIN
      INSERT INTO node_positions (map_id, node_id, x, y) VALUES (NEW.map_id, NEW.id, NEW.x, NEW.y)
      ON CONFLICT(map_id, node_id) DO UPDATE SET x = excluded.x, y = excluded.y;
    END;
    CREATE TRIGGER IF NOT EXISTS node_position_update AFTER UPDATE OF x, y ON nodes BEGIN
      INSERT INTO node_positions (map_id, node_id, x, y) VALUES (NEW.map_id, NEW.id, NEW.x, NEW.y)
      ON CONFLICT(map_id, node_id) DO UPDATE SET x = excluded.x, y = excluded.y;
    END;
  `);
  withTransaction(db, () => {
    if (addColumnIfMissing(db, 'map_versions', 'parent_version', 'INTEGER')) {
      db.exec('UPDATE map_versions SET parent_version = version - 1 WHERE version > 1');
    }
    addColumnIfMissing(db, 'map_versions', 'content_hash', 'TEXT');
    // A version can move backward; this independent clock orders save replies.
    if (addColumnIfMissing(db, 'maps', 'revision', 'INTEGER NOT NULL DEFAULT 0')) db.exec('UPDATE maps SET revision = version');
    db.exec('CREATE INDEX IF NOT EXISTS idx_map_versions_content ON map_versions(map_id, content_hash);');
  });
  // Refresh trigger fields when persisted content gains new properties.
  replaceTriggers(db, versionTriggers());
  initializeFingerprintSchema(db);
  withTransaction(db, () => {
    for (const map of db.prepare('SELECT id FROM maps WHERE version = 0').all()) ensureBaseline(db, map.id);
    for (const map of db.prepare(`SELECT m.id, m.version FROM maps m JOIN map_versions v
      ON v.map_id = m.id AND v.version = m.version WHERE v.content_hash IS NULL`).all()) {
      db.prepare('UPDATE map_versions SET content_hash = ? WHERE map_id = ? AND version = ?')
        .run(contentHash(db, map.id), map.id, map.version);
    }
  });
}

// Called inside the transaction creating a map, and once for pre-history maps.
function ensureBaseline(db, mapId) {
  if (db.prepare('SELECT 1 FROM map_versions WHERE map_id = ? LIMIT 1').get(mapId)) return;
  const now = new Date().toISOString();
  db.prepare('INSERT INTO map_versions (map_id, version, summary, created_at) VALUES (?, 1, ?, ?)')
    .run(mapId, 'Initial version', now);
  const insert = db.prepare(`INSERT INTO version_changes
    (map_id, version, entity_type, entity_id, before_data, after_data) VALUES (?, 1, ?, ?, NULL, ?)`);
  for (const [table, type, fields] of [['nodes', 'node', NODE_FIELDS], ['edges', 'edge', EDGE_FIELDS]]) {
    for (const row of db.prepare(`SELECT * FROM ${table} WHERE map_id = ?`).all(mapId)) {
      insert.run(mapId, type, row.id, JSON.stringify(content(row, fields)));
    }
  }
  const stops = db.prepare('SELECT tour_stops FROM maps WHERE id = ?').get(mapId).tour_stops;
  if (stops !== '[]') db.prepare('INSERT INTO tour_version_changes VALUES (?, 1, ?, ?)').run(mapId, '[]', stops);
  const hash = fingerprint.recompute(db, mapId);
  db.prepare('UPDATE map_versions SET content_hash = ? WHERE map_id = ? AND version = 1').run(hash, mapId);
  db.prepare('UPDATE maps SET version = 1, revision = 1, content_fingerprint = ? WHERE id = ?').run(hash, mapId);
}

function beginRevision(db, mapId, summary, restoredFrom = null) {
  const { version } = db.prepare('SELECT version FROM maps WHERE id = ?').get(mapId);
  const next = db.prepare('SELECT MAX(version) + 1 AS next FROM map_versions WHERE map_id = ?').get(mapId).next;
  db.prepare('INSERT INTO map_versions (map_id, version, summary, created_at, restored_from_version, parent_version) VALUES (?, ?, ?, ?, ?, ?)')
    .run(mapId, next, summary, new Date().toISOString(), restoredFrom, version);
  db.prepare('INSERT INTO version_context (singleton, map_id, version) VALUES (1, ?, ?)').run(mapId, next);
  return next;
}

// Returns the bytes this write added to the version history (recorded) and by
// how much the text of the project's ideas grew (growth, negative if it shrank).
function finishRevision(db, mapId, { force = false, reuseVersion = false, groupKey = null, now = Date.now() } = {}) {
  const context = db.prepare('SELECT version FROM version_context WHERE map_id = ?').get(mapId);
  if (!context) throw new Error('Missing history transaction context.');
  // A reparent can delete then recreate an edge. Store its net change once.
  // Rows stay in SQLite: a restore or a deleted branch can change every note of
  // a large project.
  const firstRows = new Map();
  const keepLatest = db.prepare('UPDATE version_changes SET after_data = (SELECT after_data FROM version_changes WHERE id = ?) WHERE id = ?');
  const removeRow = db.prepare('DELETE FROM version_changes WHERE id = ?');
  for (const row of db.prepare('SELECT id, entity_type, entity_id FROM version_changes WHERE map_id = ? AND version = ? ORDER BY id').all(mapId, context.version)) {
    const key = `${row.entity_type}:${row.entity_id}`;
    if (!firstRows.has(key)) { firstRows.set(key, row.id); continue; }
    keepLatest.run(row.id, firstRows.get(key));
    removeRow.run(row.id);
  }
  db.prepare('DELETE FROM version_changes WHERE map_id = ? AND version = ? AND before_data IS after_data').run(mapId, context.version);
  const ids = db.prepare('SELECT id FROM version_changes WHERE map_id = ? AND version = ? ORDER BY id').all(mapId, context.version);
  const readChange = db.prepare('SELECT * FROM version_changes WHERE id = ?');
  const written = { recorded: 0, growth: 0 };
  function* changes() {
    for (const { id } of ids) {
      const row = readChange.get(id);
      const change = { entity_type: row.entity_type, before: JSON.parse(row.before_data), after: JSON.parse(row.after_data) };
      written.recorded += Buffer.byteLength(row.before_data ?? '') + Buffer.byteLength(row.after_data ?? '');
      if (row.entity_type === 'node') written.growth += ideaTextBytes(change.after) - ideaTextBytes(change.before);
      yield change;
    }
  }
  let count = ids.length;
  const tour = db.prepare('SELECT * FROM tour_version_changes WHERE map_id = ? AND version = ?').get(mapId, context.version);
  if (tour?.before_data === tour?.after_data) {
    db.prepare('DELETE FROM tour_version_changes WHERE map_id = ? AND version = ?').run(mapId, context.version);
  } else if (tour) {
    written.recorded += Buffer.byteLength(tour.before_data) + Buffer.byteLength(tour.after_data);
    count++;
  }
  db.prepare('DELETE FROM version_context WHERE singleton = 1').run();
  if (count || force) {
    const hash = fingerprint.advance(db, mapId, changes(), tour);
    const findExisting = db.prepare(`SELECT version FROM map_versions WHERE map_id = ? AND content_hash = ? ORDER BY version DESC LIMIT 1`);
    let existing = reuseVersion && !force && findExisting.get(mapId, hash);
    // Keep identities assigned by previous versions. Whole-project hashing is
    // needed only for an explicit Undo/Redo reaching a legacy version.
    if (!existing && reuseVersion && !force && db.prepare("SELECT 1 FROM map_versions WHERE map_id = ? AND content_hash NOT LIKE 'v2:%' LIMIT 1").get(mapId)) {
      existing = findExisting.get(mapId, contentHash(db, mapId));
    }
    if (!existing && !force && !reuseVersion && groupKey) {
      existing = ids.length === 1 && coalesceRevision(db, mapId, context.version, readChange.get(ids[0].id), tour, groupKey, hash, now);
    }
    if (force || reuseVersion) {
      db.prepare('UPDATE map_versions SET edit_group = NULL WHERE map_id = ? AND version IN ((SELECT version FROM maps WHERE id = ?), ?)')
        .run(mapId, mapId, existing?.version || context.version);
    }
    if (existing) {
      // The compensating mutation reached a saved state. Keep its original
      // version and deltas; no new entry is needed for this Undo/Redo step.
      db.prepare('DELETE FROM map_versions WHERE map_id = ? AND version = ?').run(mapId, context.version);
    } else {
      db.prepare('UPDATE map_versions SET content_hash = ? WHERE map_id = ? AND version = ?').run(hash, mapId, context.version);
    }
    db.prepare('UPDATE maps SET version = ?, revision = revision + 1, content_fingerprint = ? WHERE id = ?').run(existing ? existing.version : context.version, hash, mapId);
  } else {
    db.prepare('DELETE FROM map_versions WHERE map_id = ? AND version = ?').run(mapId, context.version);
  }
  return written;
}

function initializeFingerprintSchema(db) {
  addColumnIfMissing(db, 'maps', 'content_fingerprint', 'TEXT');
  for (const name of ['edit_group', 'edited_at']) addColumnIfMissing(db, 'map_versions', name, 'TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_map_versions_parent ON map_versions(map_id, parent_version)');
  for (const map of db.prepare('SELECT id FROM maps WHERE content_fingerprint IS NULL').all()) {
    db.prepare('UPDATE maps SET content_fingerprint = ? WHERE id = ?').run(fingerprint.recompute(db, map.id), map.id);
  }
}

// A text edit joins the previous version of the same editing session when it
// follows within the idle window and the version is not older than the cap. The
// client force-saves at least every 5 s while typing continues (maxWait in
// src/App.jsx), so the idle window must be longer than that or sustained typing
// would never share a version.
const GROUP_IDLE_MS = 15000;
const GROUP_MAX_MS = 60000;

function coalesceRevision(db, mapId, version, row, tour, groupKey, hash, now) {
  if (typeof groupKey !== 'string' || groupKey.length > 200 || tour) return null;
  if (row.entity_type !== 'node' || !row.before_data || !row.after_data) return null;
  const before = JSON.parse(row.before_data);
  const after = JSON.parse(row.after_data);
  if (NODE_FIELDS.some((key) => !['label', 'description'].includes(key) && before[key] !== after[key])) return null;
  const timestamp = new Date(now).toISOString();
  const current = db.prepare('SELECT * FROM map_versions WHERE map_id = ? AND version = ?').get(mapId, version);
  const parent = db.prepare('SELECT * FROM map_versions WHERE map_id = ? AND version = ?').get(mapId, current.parent_version);
  const parentChanges = parent && db.prepare('SELECT * FROM version_changes WHERE map_id = ? AND version = ?').all(mapId, parent.version);
  const eligible = parent?.edit_group === groupKey && !parent.restored_from_version
    && now - Date.parse(parent.edited_at) <= GROUP_IDLE_MS && now - Date.parse(parent.created_at) <= GROUP_MAX_MS
    && parentChanges.length === 1 && parentChanges[0].entity_type === 'node' && parentChanges[0].entity_id === row.entity_id
    && parentChanges[0].after_data === row.before_data
    && !db.prepare('SELECT 1 FROM map_versions WHERE map_id = ? AND restored_from_version = ? LIMIT 1').get(mapId, parent.version)
    && db.prepare('SELECT COUNT(*) AS n FROM map_versions WHERE map_id = ? AND parent_version = ?').get(mapId, parent.version).n === 1;
  if (!eligible) {
    db.prepare('UPDATE map_versions SET edit_group = ?, edited_at = ? WHERE map_id = ? AND version = ?').run(groupKey, timestamp, mapId, version);
    return null;
  }
  db.prepare('UPDATE version_changes SET after_data = ? WHERE id = ?').run(row.after_data, parentChanges[0].id);
  db.prepare('UPDATE map_versions SET content_hash = ?, edited_at = ?, summary = ? WHERE map_id = ? AND version = ?')
    .run(hash, timestamp, current.summary, mapId, parent.version);
  return { version: parent.version };
}

// A restore holds the project as it is and as it was. Running out of memory would
// stop the server for everyone, so a restore that does not fit is refused.
function restoreMemory() {
  // The reported limit includes both semi-spaces for short-lived objects, which
  // kept text cannot use. Their maximum depends on the V8 build (48 or 96 MiB
  // each on current Node releases). The rest of the server needs its part of
  // what is left.
  const available = Math.max(16 * MIB, (getHeapStatistics().heap_size_limit - 256 * MIB) * 0.65);
  let held = 0;
  // JavaScript stores text with any character above U+00FF in two bytes each.
  const size = (text) => (text ? text.length * (Buffer.byteLength(text) === text.length ? 1 : 2) : 0);
  return {
    hold(text) {
      held += size(text);
      if (held > available) {
        throw httpError(503, 'This server does not have enough memory to restore this version of such a large project. Nothing was changed.');
      }
    },
    release(text) { held -= size(text); }
  };
}

// The way from one version to another through their common ancestor: the versions
// to undo, latest first, then those to apply. Numeric order alone stops
// describing ancestry once a new edit is made after Undo.
function versionPath(db, mapId, from, target) {
  const parents = new Map(db.prepare('SELECT version, parent_version FROM map_versions WHERE map_id = ?').all(mapId)
    .map((row) => [row.version, row.parent_version]));
  const targetPath = [];
  for (let version = target; version != null; version = parents.get(version)) targetPath.push(version);
  const targetAncestors = new Set(targetPath);
  const backward = [];
  let ancestor = from;
  while (!targetAncestors.has(ancestor)) {
    if (ancestor == null) throw conflict('Version history is missing a common ancestor.');
    backward.push(ancestor);
    ancestor = parents.get(ancestor);
  }
  return { targetPath, backward, forward: targetPath.slice(0, targetPath.indexOf(ancestor)).reverse() };
}

/**
 * What a version holds that the project now does not, and the other way around:
 * ideas and connections as they were (nodes, edges) wherever they differ from
 * now, and the ids of those that did not exist yet (newNodeIds). partial tells
 * whether single ideas can be taken from it.
 */
function compare(db, mapId, target) {
  if (!Number.isSafeInteger(target) || target < 1) throw badRequest('A valid version is required.');
  return readTransaction(db, () => {
    const map = db.prepare('SELECT * FROM maps WHERE id = ?').get(mapId);
    if (!db.prepare('SELECT 1 FROM map_versions WHERE map_id = ? AND version = ?').get(mapId, target)) throw notFound('Version not found.');
    const { backward, forward } = versionPath(db, mapId, map.version, target);
    const memory = restoreMemory();
    const then = { node: new Map(), edge: new Map() };
    const collect = (versions, field, order) => {
      const read = db.prepare(`SELECT entity_type, entity_id, ${field} AS data FROM version_changes WHERE map_id = ? AND version = ? ORDER BY id ${order}`);
      for (const version of versions) for (const row of read.iterate(mapId, version)) {
        memory.release(then[row.entity_type].get(row.entity_id));
        memory.hold(row.data);
        then[row.entity_type].set(row.entity_id, row.data);
      }
    };
    collect(backward, 'before_data', 'DESC');
    collect(forward, 'after_data', 'ASC');
    const differing = (entries, table, fields) => {
      const read = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND map_id = ?`);
      const rows = [], added = [];
      for (const [id, data] of entries) {
        const now = read.get(id, mapId);
        if (data === null) { if (now) added.push(id); continue; }
        const record = content(JSON.parse(data), fields);
        if (!now || JSON.stringify(content(now, fields)) !== JSON.stringify(record)) rows.push(record);
      }
      return { rows, added };
    };
    const nodes = differing(then.node, 'nodes', NODE_FIELDS);
    const position = db.prepare('SELECT x, y FROM node_positions WHERE map_id = ? AND node_id = ?');
    const legacyThrough = db.prepare('SELECT legacy_through_version FROM edge_hierarchy_migrations WHERE map_id = ?').get(mapId)?.legacy_through_version || 0;
    return { from: target, partial: target > legacyThrough, newNodeIds: nodes.added,
      edges: differing(then.edge, 'edges', EDGE_FIELDS).rows,
      nodes: nodes.rows.map((node) => publicIdea({ ...node, color: normalizeNodeColor(node.color), ...(position.get(mapId, node.id) || { x: 0, y: 0 }) })) };
  });
}

// onRecorded runs once the restore is recorded; throwing there undoes it.
function rollback(db, mapId, target, expectedVersion, expectedRevision, onRecorded = () => {}) {
  if (!Number.isSafeInteger(target) || target < 1 || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw badRequest('A valid version and expectedVersion are required.');
  }
  if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) {
    throw badRequest('A valid expectedRevision is required.');
  }
  return immediateTransaction(db, () => {
    const map = db.prepare('SELECT * FROM maps WHERE id = ?').get(mapId);
    if (map.version !== expectedVersion || (expectedRevision !== undefined && map.revision !== expectedRevision)) {
      throw conflict('This project changed. Refresh version history before restoring.');
    }
    if (!db.prepare('SELECT 1 FROM map_versions WHERE map_id = ? AND version = ?').get(mapId, target)) {
      throw notFound('Version not found.');
    }
    if (target === map.version) throw badRequest('This is already the current version.');
    const memory = restoreMemory();
    const currentNodes = new Map();
    for (const row of db.prepare('SELECT * FROM nodes WHERE map_id = ?').iterate(mapId)) {
      memory.hold(row.description);
      currentNodes.set(row.id, row);
    }
    const currentEdges = new Map(db.prepare('SELECT * FROM edges WHERE map_id = ?').all(mapId).map((row) => [row.id, row]));
    const nodes = new Map([...currentNodes].map(([id, row]) => [id, content(row, NODE_FIELDS)]));
    let edges = new Map([...currentEdges].map(([id, row]) => [id, content(row, EDGE_FIELDS)]));
    let tourStops = map.tour_stops;
    const { targetPath, backward, forward } = versionPath(db, mapId, map.version, target);
    const legacyViewModes = new Map();
    // Prepared once: a restore can walk thousands of versions while holding the
    // write lock, and compiling statements per version dominated that walk.
    const tourChange = db.prepare('SELECT * FROM tour_version_changes WHERE map_id = ? AND version = ?');
    // Read one row at a time: a version can hold every note of the project.
    const changesBackward = db.prepare('SELECT * FROM version_changes WHERE map_id = ? AND version = ? ORDER BY id DESC');
    const changesForward = db.prepare('SELECT * FROM version_changes WHERE map_id = ? AND version = ? ORDER BY id ASC');
    const findViewMode = db.prepare('SELECT detail_view_mode FROM node_view_preferences WHERE map_id = ? AND node_id = ?');
    const setNode = (id, record) => {
      // A note that is unchanged from now shares the text already in memory.
      const current = currentNodes.get(id)?.description;
      const previous = nodes.get(id)?.description;
      if (previous !== current) memory.release(previous);
      if (record?.description === current) { if (record) record.description = current; }
      else memory.hold(record?.description);
      if (record) nodes.set(id, record); else nodes.delete(id);
    };
    const apply = (version, direction) => {
      const tour = tourChange.get(mapId, version);
      if (tour) tourStops = tour[direction];
      for (const row of (direction === 'before_data' ? changesBackward : changesForward).iterate(mapId, version)) {
        if (row[direction] === null) {
          if (row.entity_type === 'node') setNode(row.entity_id, null); else edges.delete(row.entity_id);
        } else {
          const record = JSON.parse(row[direction]);
          if (row.entity_type === 'node' && record.detail_view_mode && !legacyViewModes.has(row.entity_id)) {
            legacyViewModes.set(row.entity_id, record.detail_view_mode);
          }
          if (row.entity_type === 'node') setNode(row.entity_id, content(record, NODE_FIELDS));
          else edges.set(row.entity_id, content(record, EDGE_FIELDS));
        }
      }
    };
    // The oldest version is a complete checkpoint (every row inserts). When the
    // target is closer to it than to the current version, as for a restore far
    // back in a long history, build the target from there instead of undoing
    // every later change. Ideas without a stored view preference rely on legacy
    // snapshots met while undoing, so those restores keep the walk from now.
    const checkpoint = targetPath.at(-1);
    const complete = targetPath.length < backward.length + forward.length
      && db.prepare('SELECT COUNT(*) AS changes, COUNT(before_data) AS edits FROM version_changes WHERE map_id = ? AND version = ?').get(mapId, checkpoint);
    let replayed = false;
    if (complete && complete.changes && !complete.edits) {
      for (const id of [...nodes.keys()]) setNode(id, null);
      edges.clear();
      tourStops = '[]';
      apply(checkpoint, 'after_data');
      targetPath.slice(0, -1).reverse().forEach((version) => apply(version, 'after_data'));
      replayed = [...nodes.keys()].every((id) => findViewMode.get(mapId, id));
      if (!replayed) {
        for (const id of [...nodes.keys()]) setNode(id, null);
        for (const [id, row] of currentNodes) setNode(id, content(row, NODE_FIELDS));
        edges = new Map([...currentEdges].map(([id, row]) => [id, content(row, EDGE_FIELDS)]));
        tourStops = map.tour_stops;
      }
      legacyViewModes.clear();
    }
    if (!replayed) {
      backward.forEach((version) => apply(version, 'before_data'));
      forward.forEach((version) => apply(version, 'after_data'));
    }
    for (const [table, collection] of [['nodes', nodes], ['edges', edges]]) {
      const check = db.prepare(`SELECT map_id FROM ${table} WHERE id = ?`);
      for (const id of collection.keys()) {
        const existing = check.get(id);
        if (existing && existing.map_id !== mapId) throw conflict('An item id from this version is now in use by another project.');
      }
    }
    const root = [...nodes.values()].find((node) => node.is_root);
    if (!root) throw conflict('This version has no root node.');
    // Old deltas remain untouched. Infer metadata from the complete restored
    // graph only when that historical graph predates hierarchy fields.
    const legacyThrough = db.prepare('SELECT legacy_through_version FROM edge_hierarchy_migrations WHERE map_id = ?').get(mapId)?.legacy_through_version || 0;
    const historicalEdges = [...edges.values()].map((edge) => target <= legacyThrough ? { ...edge, kind: null, sort_order: null } : edge);
    edges = new Map(migrateHierarchy([...nodes.values()], historicalEdges, root.id).map((edge) => [edge.id, edge]));
    try { validateHierarchy([...nodes.values()], [...edges.values()], root.id); }
    catch (error) { throw conflict(error.message); }
    const findAsset = db.prepare('SELECT 1 FROM assets WHERE id = ? AND map_id = ?');
    for (const node of nodes.values()) {
      node.color = normalizeNodeColor(node.color);
      try { node.task = tasks.serialize(JSON.parse(node.task ?? 'null')); }
      catch (error) { throw conflict(`This version contains invalid task information. ${error.message}`); }
      for (const id of JSON.parse(node.asset_ids || '[]')) {
        if (!findAsset.get(id, mapId)) throw conflict('A file referenced by this version is missing. Restore the matching database and upload directory backup.');
      }
    }
    for (const edge of edges.values()) {
      if (!nodes.has(edge.source_node_id) || !nodes.has(edge.target_node_id)) throw conflict('This version contains a missing connected node.');
    }
    beginRevision(db, mapId, `Restored version ${target}`, target);
    const equal = (row, desired, fields) => row && JSON.stringify(content(row, fields)) === JSON.stringify(content(desired, fields));
    const deleteEdge = db.prepare('DELETE FROM edges WHERE id = ? AND map_id = ?');
    for (const [id, row] of currentEdges) {
      if (!edges.has(id) || !equal(row, edges.get(id), EDGE_FIELDS)) deleteEdge.run(id, mapId);
    }
    const deleteNode = db.prepare('DELETE FROM nodes WHERE id = ? AND map_id = ?');
    for (const id of currentNodes.keys()) if (!nodes.has(id)) deleteNode.run(id, mapId);
    const now = new Date().toISOString();
    const findPosition = db.prepare('SELECT x, y FROM node_positions WHERE map_id = ? AND node_id = ?');
    const restoreNode = nodeStatements(db).restore;
    for (const [id, node] of nodes) {
      if (equal(currentNodes.get(id), node, NODE_FIELDS)) continue;
      const position = findPosition.get(mapId, id) || { x: 0, y: 0 };
      const mode = findViewMode.get(mapId, id)?.detail_view_mode || legacyViewModes.get(id) || 'markdown';
      restoreNode({ ...node, ...position, detail_view_mode: mode, updated_at: now });
    }
    const insertEdge = db.prepare(`INSERT INTO edges (id, map_id, source_node_id, target_node_id, created_at, kind, sort_order, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [id, edge] of edges) {
      if (!equal(currentEdges.get(id), edge, EDGE_FIELDS)) insertEdge.run(...EDGE_FIELDS.map((field) => edge[field]));
    }
    const lastEdited = nodes.has(map.last_edited_node_id) ? map.last_edited_node_id : root.id;
    db.prepare('UPDATE maps SET root_node_id = ?, last_edited_node_id = ?, tour_stops = ?, updated_at = ? WHERE id = ?')
      .run(root.id, lastEdited, tourStops, now, mapId);
    // Recording the change reads the same text again, so let go of it here.
    currentNodes.clear();
    nodes.clear();
    // A restore records the user's action even when intervening edits net to the same content.
    finishRevision(db, mapId, { force: true });
    onRecorded();
    return db.prepare('SELECT * FROM maps WHERE id = ?').get(mapId);
  });
}

module.exports = { IDEA_BYTES, ideaTextBytes, versionTriggers, initialize, initializeFingerprintSchema, ensureBaseline, beginRevision, finishRevision, compare, rollback, recomputeFingerprint: fingerprint.recompute };
