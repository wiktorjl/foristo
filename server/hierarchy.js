const { isHierarchy, migrateHierarchy, placeHierarchyEdges, validateHierarchy, MAX_BRANCH_MOVES } = require('../shared/hierarchy.mjs');
const { relationshipLabel, creationTime } = require('../shared/formatting.mjs');
const { addColumnIfMissing, hasColumn, hasTable } = require('./schema');
const { withTransaction } = require('./transaction');
const { badRequest, conflict, notFound } = require('../shared/errors.mjs');
const { chosenId } = require('./ids');

function readEdges(db, mapId) {
  return db.prepare('SELECT * FROM edges WHERE map_id = ? ORDER BY created_at, id').all(mapId);
}

function initialize(db) {
  const upgrading = !hasTable(db, 'edge_hierarchy_migrations');
  const hasVersions = hasColumn(db, 'maps', 'version');
  withTransaction(db, () => {
    addColumnIfMissing(db, 'edges', 'kind', 'TEXT');
    addColumnIfMissing(db, 'edges', 'sort_order', 'INTEGER');
    // Remember which historical versions predate structural metadata, including
    // maps whose current graph has no edges. Their complete restored graph must
    // be classified even if reversing old additions leaves no untyped records.
    db.exec(`CREATE TABLE IF NOT EXISTS edge_hierarchy_migrations (
      map_id TEXT PRIMARY KEY REFERENCES maps(id) ON DELETE CASCADE,
      legacy_through_version INTEGER NOT NULL
    )`);
    const mark = db.prepare('INSERT OR IGNORE INTO edge_hierarchy_migrations (map_id, legacy_through_version) VALUES (?, ?)');
    for (const map of db.prepare('SELECT * FROM maps').all()) {
      mark.run(map.id, upgrading && hasVersions ? map.version : 0);
      migrateMap(db, map.id, map.root_node_id);
    }
  });
}

function migrateMap(db, mapId, rootId) {
  const edges = readEdges(db, mapId);
  if (edges.every((edge) => edge.kind != null)) return;
  const nodes = db.prepare('SELECT * FROM nodes WHERE map_id = ?').all(mapId);
  const update = db.prepare('UPDATE edges SET kind = ?, sort_order = ? WHERE id = ? AND map_id = ?');
  for (const edge of migrateHierarchy(nodes, edges, rootId)) update.run(edge.kind, edge.sort_order, edge.id, mapId);
}


function compact(db, mapId, parentIds) {
  const parents = parentIds || db.prepare("SELECT DISTINCT source_node_id FROM edges WHERE map_id = ? AND kind = 'hierarchy'").all(mapId).map((row) => row.source_node_id);
  const read = db.prepare("SELECT * FROM edges WHERE map_id = ? AND source_node_id = ? AND kind = 'hierarchy' ORDER BY sort_order, created_at, id");
  const update = db.prepare('UPDATE edges SET sort_order = ? WHERE id = ? AND map_id = ?');
  for (const parentId of new Set(parents)) {
    read.all(mapId, parentId).forEach((edge, index) => { if (edge.sort_order !== index) update.run(index, edge.id, mapId); });
  }
}

function writeChangedEdges(db, mapId, edges, originalOf) {
  const upsert = db.prepare(`INSERT INTO edges (id, map_id, source_node_id, target_node_id, kind, sort_order, created_at, label)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET source_node_id = excluded.source_node_id,
    target_node_id = excluded.target_node_id, kind = excluded.kind, sort_order = excluded.sort_order,
    label = excluded.label WHERE edges.map_id = excluded.map_id`);
  for (const item of edges) {
    const original = originalOf(item);
    if (original && ['source_node_id', 'target_node_id', 'kind', 'sort_order', 'label'].every((key) => original[key] === item[key])) continue;
    upsert.run(item.id, mapId, item.source_node_id, item.target_node_id, item.kind, item.sort_order, item.created_at, item.label || '');
  }
}

// Adds or changes connections, one after another in the order given, and returns
// them as they end up. Each is validated against its ideas, the siblings it joins
// or leaves and the ideas above it; import and restore validate complete graphs.
// A branch is read once and written once however many of its connections change,
// so the work grows with the number of connections and not with its square.
function putEdges(db, map, inputs, now) {
  const findEdge = db.prepare('SELECT * FROM edges WHERE id = ?');
  const findNode = db.prepare('SELECT map_id FROM nodes WHERE id = ?');
  const findParent = db.prepare("SELECT * FROM edges WHERE target_node_id = ? AND kind = 'hierarchy'");
  const findChildren = db.prepare("SELECT * FROM edges WHERE map_id = ? AND source_node_id = ? AND kind = 'hierarchy' ORDER BY sort_order, created_at, id");
  // The connections as they will be, next to how they are stored. Nothing is
  // written until the end, so everything read about a branch or an idea is read
  // before the first change to it here.
  const originals = new Map();
  const edges = new Map();
  const load = (row) => {
    if (!row) return null;
    if (!edges.has(row.id)) { originals.set(row.id, row); edges.set(row.id, { ...row }); }
    return edges.get(row.id);
  };
  const children = new Map();
  const childrenOf = (id) => {
    if (!children.has(id)) children.set(id, findChildren.all(map.id, id).map(load));
    return children.get(id);
  };
  const parents = new Map();
  const parentOf = (id) => {
    if (!parents.has(id)) parents.set(id, load(findParent.get(id)));
    return parents.get(id);
  };
  const takeOut = (edge) => {
    const siblings = childrenOf(edge.source_node_id);
    const index = siblings.indexOf(edge);
    siblings.splice(index, 1);
    parents.set(edge.target_node_id, null);
    return index;
  };

  function put(input) {
    if (typeof input.id !== 'string' || !input.id ||
        typeof input.source_node_id !== 'string' || typeof input.target_node_id !== 'string' ||
        (input.replaceExistingParent !== undefined && typeof input.replaceExistingParent !== 'boolean')) {
      throw badRequest('Connection ids must be strings; replaceExistingParent must be a boolean.');
    }
    creationTime(input.created_at);
    const old = edges.get(input.id) ?? load(findEdge.get(input.id));
    if (old && old.map_id !== map.id) throw conflict('Edge id is already in use.');
    if (!old) chosenId(input.id, 'edge');
    for (const id of [input.source_node_id, input.target_node_id]) {
      if (findNode.get(id)?.map_id !== map.id) throw notFound('An idea this connects to is no longer in the project.');
    }
    const kind = input.kind === undefined ? (input.replaceExistingParent ? 'hierarchy' : old?.kind || 'cross_link') : input.kind;
    if (!['hierarchy', 'cross_link'].includes(kind)) throw badRequest('Connection kind must be hierarchy or cross_link.');
    const label = relationshipLabel(input.label === undefined ? (kind === 'cross_link' ? old?.label || '' : '') : input.label, kind);
    if (input.sort_order !== undefined && (kind !== 'hierarchy' || !Number.isSafeInteger(input.sort_order) || input.sort_order < 0)) {
      if (!(kind === 'cross_link' && input.sort_order === null)) throw badRequest('Only hierarchy connections accept a nonnegative integer sibling order.');
    }
    for (const anchor of [input.afterSiblingId, input.beforeSiblingId]) {
      if (anchor === undefined || anchor === null) continue;
      if (typeof anchor !== 'string' || !anchor || anchor === input.target_node_id) throw badRequest('Sibling anchors must be distinct node ids.');
      const owner = findNode.get(anchor);
      if (owner && owner.map_id !== map.id) throw badRequest('Sibling anchors must belong to this map.');
    }
    if (kind === 'hierarchy' && input.target_node_id === map.root_node_id) throw badRequest('The map root cannot have a hierarchy parent.');

    let order = input.sort_order;
    if (old && isHierarchy(old)) {
      // Stored orders may have gaps until a branch is written again.
      const stored = !children.has(old.source_node_id);
      const index = takeOut(old);
      if (order === undefined && old.source_node_id === input.source_node_id) order = stored ? old.sort_order : index;
    }
    const edge = old ?? { id: input.id, map_id: map.id, created_at: input.created_at || now };
    Object.assign(edge, { source_node_id: input.source_node_id, target_node_id: input.target_node_id, kind, label, sort_order: null });
    edges.set(edge.id, edge);
    if (kind !== 'hierarchy') return edge;

    const formerParent = parentOf(edge.target_node_id);
    if (formerParent) {
      if (!input.replaceExistingParent) throw badRequest('A node can have only one hierarchy parent.');
      takeOut(formerParent);
      Object.assign(formerParent, { kind: 'cross_link', sort_order: null });
    }
    const siblings = childrenOf(edge.source_node_id);
    if (!old && (input.afterSiblingId !== undefined || input.beforeSiblingId !== undefined)) {
      const after = siblings.findIndex((sibling) => sibling.target_node_id === input.afterSiblingId);
      const before = siblings.findIndex((sibling) => sibling.target_node_id === input.beforeSiblingId);
      order = after >= 0 ? after + 1 : before >= 0 ? before : input.afterSiblingId === null ? 0 : order;
    }
    siblings.splice(Math.min(order ?? siblings.length, siblings.length), 0, edge);
    parents.set(edge.target_node_id, edge);
    return edge;
  }

  const placed = inputs.map(put);
  // Every path upwards must end. Ideas already known to be fine are not walked again.
  const checked = new Set();
  for (const edge of placed) {
    if (!isHierarchy(edge)) continue;
    const path = new Set();
    for (let cursor = edge.target_node_id; cursor && !checked.has(cursor); cursor = parentOf(cursor)?.source_node_id) {
      if (path.has(cursor)) throw badRequest('Hierarchy connections cannot create a cycle.');
      path.add(cursor);
    }
    for (const id of path) checked.add(id);
  }

  for (const siblings of children.values()) siblings.forEach((edge, index) => { edge.sort_order = index; });
  // The partial unique index enforces one parent even for future callers, so
  // every idea is released by its former parent before another one takes it.
  const release = db.prepare("UPDATE edges SET kind = 'cross_link', sort_order = NULL WHERE id = ? AND map_id = ?");
  for (const [id, was] of originals) {
    const edge = edges.get(id);
    if (isHierarchy(was) && (!isHierarchy(edge) || edge.target_node_id !== was.target_node_id)) release.run(id, map.id);
  }
  writeChangedEdges(db, map.id, edges.values(), (edge) => originals.get(edge.id));
  return placed;
}

const putEdge = (db, map, input, now) => putEdges(db, map, [input], now)[0];

// Several branches under their new parents, or on their own when source_node_id
// is null, all or none. Each move names the connection above the branch as it
// should end up, so repeating a request changes nothing. An idea deleted on
// another device has nothing left to move and is passed over.
function putBranches(db, map, moves, now) {
  if (!Array.isArray(moves) || !moves.length || moves.length > MAX_BRANCH_MOVES
      || moves.some((move) => !move || typeof move.id !== 'string' || !move.id || typeof move.target_node_id !== 'string'
        || (move.source_node_id !== null && (typeof move.source_node_id !== 'string' || !Number.isSafeInteger(move.sort_order) || move.sort_order < 0)))
      || new Set(moves.map((move) => move.id)).size !== moves.length || new Set(moves.map((move) => move.target_node_id)).size !== moves.length) {
    throw badRequest(`Send 1 to ${MAX_BRANCH_MOVES} moves, each with the connection of a different idea, its parent and its sibling order.`);
  }
  const nodes = db.prepare('SELECT id FROM nodes WHERE map_id = ?').all(map.id);
  const present = new Set(nodes.map((node) => node.id));
  const before = readEdges(db, map.id);
  const originals = new Map(before.map((edge) => [edge.id, edge]));
  const elsewhere = db.prepare('SELECT 1 FROM edges WHERE id = ? AND map_id != ?');
  const current = moves.filter((move) => present.has(move.target_node_id));
  const placed = [];
  const removed = [];
  for (const move of current) {
    const old = originals.get(move.id);
    if (elsewhere.get(move.id, map.id) || (old && old.target_node_id !== move.target_node_id)) throw conflict('Edge id is already in use.');
    if (move.source_node_id === null) { removed.push(move.id); continue; }
    if (!present.has(move.source_node_id)) throw notFound('The idea these move under is no longer in the project.');
    placed.push({ id: old ? old.id : chosenId(move.id, 'edge'), map_id: map.id, source_node_id: move.source_node_id, target_node_id: move.target_node_id,
      kind: 'hierarchy', label: '', sort_order: move.sort_order, created_at: old?.created_at || creationTime(move.created_at ?? undefined, now) });
  }
  const next = placeHierarchyEdges(before, placed, removed);
  try { validateHierarchy(nodes, next, map.root_node_id); } catch (error) { throw badRequest(error.message); }
  const drop = db.prepare('DELETE FROM edges WHERE id = ? AND map_id = ?');
  for (const id of removed) drop.run(id, map.id);
  writeChangedEdges(db, map.id, next, (item) => originals.get(item.id));
  return current;
}

module.exports = { initialize, migrateMap, putEdge, putEdges, putBranches, readEdges, compact };
