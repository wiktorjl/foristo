const { immediateTransaction, withTransaction } = require('./transaction');
const { IDEA_CONTENT_FIELDS } = require('../shared/ideaFields.mjs');
const { content, EDGE_FIELDS } = require('./historyFingerprint');

function retentionPolicy(env = process.env) {
  const dailyDays = Number(env.TURBO_HISTORY_RETENTION_DAYS || env.TURBO_HISTORY_DAILY_DAYS || 90);
  const hourlyDays = Math.min(Number(env.TURBO_HISTORY_HOURLY_DAYS || 7), dailyDays);
  const allHours = Math.min(Number(env.TURBO_HISTORY_ALL_HOURS || 24), hourlyDays * 24);
  if (![dailyDays, hourlyDays, allHours].every((value) => Number.isFinite(value) && value >= 0)) {
    throw new Error('History retention windows must be nonnegative numbers.');
  }
  return { dailyDays, hourlyDays, allHours };
}

function readState(db, mapId, target, parents) {
  const map = db.prepare('SELECT version, tour_stops FROM maps WHERE id = ?').get(mapId);
  const state = { nodes: new Map(db.prepare('SELECT * FROM nodes WHERE map_id = ?').all(mapId).map((row) => [row.id, content(row, IDEA_CONTENT_FIELDS)])),
    edges: new Map(db.prepare('SELECT * FROM edges WHERE map_id = ?').all(mapId).map((row) => [row.id, content(row, EDGE_FIELDS)])), tour: map.tour_stops };
  const targetPath = [];
  const seen = new Set();
  for (let cursor = target; cursor != null; cursor = parents.get(cursor)) {
    if (seen.has(cursor) || !parents.has(cursor)) throw new Error('Cannot compact incomplete or cyclic history.');
    seen.add(cursor); targetPath.push(cursor);
  }
  const backward = [];
  let ancestor = map.version;
  while (!seen.has(ancestor)) {
    if (ancestor == null || backward.includes(ancestor)) throw new Error('Cannot compact history without a common ancestor.');
    backward.push(ancestor); ancestor = parents.get(ancestor);
  }
  const apply = (version, direction) => {
    for (const row of db.prepare(`SELECT * FROM version_changes WHERE map_id = ? AND version = ? ORDER BY id ${direction === 'before_data' ? 'DESC' : 'ASC'}`).all(mapId, version)) {
      const collection = row.entity_type === 'node' ? state.nodes : state.edges;
      if (row[direction] === null) collection.delete(row.entity_id);
      else collection.set(row.entity_id, content(JSON.parse(row[direction]), row.entity_type === 'node' ? IDEA_CONTENT_FIELDS : EDGE_FIELDS));
    }
    const tour = db.prepare('SELECT * FROM tour_version_changes WHERE map_id = ? AND version = ?').get(mapId, version);
    if (tour) state.tour = tour[direction];
  };
  backward.forEach((version) => apply(version, 'before_data'));
  targetPath.slice(0, targetPath.indexOf(ancestor)).reverse().forEach((version) => apply(version, 'after_data'));
  return state;
}

// The oldest version is a complete checkpoint (every row has no "before"), so
// the state at a newer ancestor is that checkpoint plus the deltas on the path
// to it. That costs the checkpoint plus the path instead of undoing every change
// made since. Anything unexpected falls back to replaying backwards from now.
function checkpointState(db, mapId, anchor, parents, path, changes, tour) {
  const root = path.length ? path[path.length - 1].parent : anchor;
  const rootRows = changes(root);
  if (!rootRows.length || rootRows.some((row) => row.before_data !== null)) return readState(db, mapId, anchor, parents);
  const state = { nodes: new Map(), edges: new Map(), tour: tour(root)?.after_data ?? '[]' };
  const apply = (rows) => {
    for (const row of rows) {
      const collection = row.entity_type === 'node' ? state.nodes : state.edges;
      if (row.after_data === null) collection.delete(row.entity_id);
      else collection.set(row.entity_id, content(JSON.parse(row.after_data), row.entity_type === 'node' ? IDEA_CONTENT_FIELDS : EDGE_FIELDS));
    }
  };
  apply(rootRows);
  for (const edge of path.slice().reverse()) {
    apply(edge.changes);
    if (edge.tour) state.tour = edge.tour.after_data;
  }
  return state;
}

function replaceChanges(db, mapId, version, changes, tour) {
  db.prepare('DELETE FROM version_changes WHERE map_id = ? AND version = ?').run(mapId, version);
  const insert = db.prepare('INSERT INTO version_changes(map_id, version, entity_type, entity_id, before_data, after_data) VALUES (?, ?, ?, ?, ?, ?)');
  for (const row of changes) {
    if (row.before_data !== row.after_data) insert.run(mapId, version, row.entity_type, row.entity_id, row.before_data, row.after_data);
  }
  db.prepare('DELETE FROM tour_version_changes WHERE map_id = ? AND version = ?').run(mapId, version);
  if (tour && tour.before_data !== tour.after_data) db.prepare('INSERT INTO tour_version_changes VALUES (?, ?, ?, ?)').run(mapId, version, tour.before_data, tour.after_data);
}

const DEFAULT_BATCH = 200;
// A round holds the changes it folds in memory, so it stops adding versions
// after this much text; a round always removes at least one version.
const ROUND_BYTES = 32 * 1024 * 1024;

function versionsWithin(db, mapId, versions) {
  const size = db.prepare(`SELECT ifnull(SUM(ifnull(octet_length(before_data), 0) + ifnull(octet_length(after_data), 0)), 0) AS bytes
    FROM version_changes WHERE map_id = ? AND version = ?`);
  let total = 0;
  const end = versions.findIndex((version, index) => (total += size.get(mapId, version).bytes) > ROUND_BYTES && index > 0);
  return end < 0 ? versions : versions.slice(0, end);
}

function retainedVersions(versions, current, { now, allHours, hourlyDays, dailyDays }) {
  const keep = new Set([current, versions[0].version]);
  const buckets = new Set();
  for (const row of versions) {
    const age = now - Date.parse(row.created_at);
    if (age <= allHours * 3600000) keep.add(row.version);
    else {
      const width = age <= hourlyDays * 86400000 ? 3600000 : age <= dailyDays * 86400000 ? 86400000 : null;
      if (!width) continue;
      const bucket = `${width}:${Math.floor(Date.parse(row.created_at) / width)}`;
      if (!buckets.has(bucket)) { keep.add(row.version); buckets.add(bucket); }
    }
  }
  return keep;
}

// Fold a newer delta into an older one in place: the oldest "before" and the
// newest "after" survive, so cost is proportional to the newer delta only.
function foldRows(older, newer) {
  for (const row of newer) {
    const key = `${row.entity_type}:${row.entity_id}`;
    const before = older.get(key);
    older.set(key, before ? { ...before, after_data: row.after_data } : row);
  }
}
function foldTour(older, newer) {
  return older || newer ? { before_data: older?.before_data ?? newer.before_data, after_data: newer?.after_data ?? older.after_data } : null;
}

function pruneStep(db, mapId, options, batch) {
  const versions = db.prepare('SELECT version, parent_version, created_at FROM map_versions WHERE map_id = ? ORDER BY version DESC').all(mapId);
  if (versions.length < 2) return { removed: 0, retained: versions.length, remaining: 0 };
  const current = db.prepare('SELECT version FROM maps WHERE id = ?').get(mapId).version;
  const keep = retainedVersions(versions, current, options);
  if (keep.size === versions.length) return { removed: 0, retained: keep.size, remaining: 0 };
  const deletable = versions.filter((row) => !keep.has(row.version)).map((row) => row.version).reverse();
  // Everything older than the oldest retained version must go, and it is the
  // only part that needs a new complete checkpoint. Remove that prefix oldest
  // first; once it is gone the old root stays and later rounds rebase nothing.
  const oldestKept = Math.min(...keep);
  const prefix = deletable.filter((version) => version < oldestKept);
  const round = new Set(versionsWithin(db, mapId, (prefix.length ? prefix : deletable).slice(0, batch)));
  const parents = new Map(versions.map((row) => [row.version, row.parent_version]));
  const anchor = Math.min(...versions.map((row) => row.version).filter((version) => !round.has(version)));
  const changes = (version) => db.prepare('SELECT * FROM version_changes WHERE map_id = ? AND version = ? ORDER BY id').all(mapId, version);
  const tour = (version) => db.prepare('SELECT * FROM tour_version_changes WHERE map_id = ? AND version = ?').get(mapId, version);
  const path = [];
  for (let cursor = anchor; parents.get(cursor) != null; cursor = parents.get(cursor)) {
    path.push({ version: cursor, parent: parents.get(cursor), changes: changes(cursor), tour: tour(cursor) });
  }
  if (path.length) {
    const state = checkpointState(db, mapId, anchor, parents, path, changes, tour);
    // Reversing the old ancestor path makes all branches reachable from the
    // new checkpoint without materializing a snapshot for every retained row.
    for (const edge of path) {
      db.prepare('UPDATE map_versions SET parent_version = ? WHERE map_id = ? AND version = ?').run(edge.version, mapId, edge.parent);
      parents.set(edge.parent, edge.version);
      replaceChanges(db, mapId, edge.parent, edge.changes.map((row) => ({ ...row, before_data: row.after_data, after_data: row.before_data })),
        edge.tour && { before_data: edge.tour.after_data, after_data: edge.tour.before_data });
    }
    db.prepare('UPDATE map_versions SET parent_version = NULL WHERE map_id = ? AND version = ?').run(mapId, anchor);
    parents.set(anchor, null);
    replaceChanges(db, mapId, anchor, [['node', state.nodes], ['edge', state.edges]].flatMap(([type, rows]) =>
      [...rows].map(([id, row]) => ({ entity_type: type, entity_id: id, before_data: null, after_data: JSON.stringify(row) }))),
    { before_data: '[]', after_data: state.tour });
  }
  db.prepare('UPDATE map_versions SET edit_group = NULL WHERE map_id = ? AND version = ?').run(mapId, anchor);

  // Remove the round's versions parents first, folding each delta into its
  // children in memory and writing every surviving child once.
  const children = new Map();
  for (const [version, parent] of parents) {
    if (!children.has(parent)) children.set(parent, new Set());
    children.get(parent).add(version);
  }
  const order = [];
  for (const queue = [...(children.get(null) || [])]; queue.length;) {
    const version = queue.shift();
    order.push(version);
    queue.push(...(children.get(version) || []));
  }
  const pending = new Map();
  const load = (version) => pending.get(version) || { rows: new Map(changes(version).map((row) => [`${row.entity_type}:${row.entity_id}`, row])), tour: tour(version) };
  for (const version of order) {
    if (!round.has(version)) continue;
    const parent = parents.get(version);
    const base = load(version);
    const kids = [...(children.get(version) || [])];
    kids.forEach((child, index) => {
      const folded = index === kids.length - 1 ? base : { rows: new Map(base.rows), tour: base.tour };
      const next = load(child);
      foldRows(folded.rows, next.rows.values());
      folded.tour = foldTour(folded.tour, next.tour);
      pending.set(child, folded);
      parents.set(child, parent);
      children.get(parent).add(child);
    });
    children.get(parent).delete(version);
    pending.delete(version);
  }
  for (const [version, data] of pending) {
    replaceChanges(db, mapId, version, data.rows.values(), data.tour);
    db.prepare('UPDATE map_versions SET parent_version = ?, edit_group = NULL WHERE map_id = ? AND version = ?').run(parents.get(version), mapId, version);
  }
  for (const version of round) db.prepare('DELETE FROM map_versions WHERE map_id = ? AND version = ?').run(mapId, version);
  return { removed: round.size, retained: versions.length - round.size, remaining: deletable.length - round.size };
}

function validate({ allHours, hourlyDays, dailyDays }) {
  if (![allHours, hourlyDays, dailyDays].every((n) => Number.isFinite(n) && n >= 0) || hourlyDays < allHours / 24 || dailyDays < hourlyDays) {
    throw new Error('History retention requires nonnegative, increasing all/hourly/daily windows.');
  }
}

// One bounded round of compaction: removes at most `batch` versions under a
// write lock taken up front (BEGIN IMMEDIATE), so it never has to upgrade a
// stale read snapshot and never holds the lock for a whole backlog. Delta rows
// are rebased onto retained parents, preserving the content and identity of
// every retained version, including history forks. The oldest retained version
// becomes a complete checkpoint, so discarded ancestors no longer retain
// attachments forever. Returns `remaining`, the versions still to remove.
function pruneHistoryStep(db, mapId, { now = Date.now(), allHours = 24, hourlyDays = 7, dailyDays = 90, batch = DEFAULT_BATCH } = {}) {
  validate({ allHours, hourlyDays, dailyDays });
  const options = { now, allHours, hourlyDays, dailyDays };
  const step = () => pruneStep(db, mapId, options, batch);
  return db.isTransaction ? withTransaction(db, step) : immediateTransaction(db, step);
}

// Whole-project compaction as a series of bounded rounds, for callers that do
// not need to yield between them (the maintenance worker does).
function pruneHistory(db, mapId, options = {}) {
  const now = options.now ?? Date.now();
  let removed = 0;
  for (;;) {
    const step = pruneHistoryStep(db, mapId, { ...options, now });
    removed += step.removed;
    if (!step.remaining || !step.removed) return { removed, retained: step.retained };
  }
}

module.exports = { retentionPolicy, pruneHistory, pruneHistoryStep };
