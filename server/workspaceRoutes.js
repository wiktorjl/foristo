const express = require('express');
const { parentOrder } = require('./parentOrder');
const { ideas, isLarge, sendLargeProject } = require('./projectReply');
const { publicGraph } = require('./projects');
const { ideaPath, mightContain, searchProjects } = require('./projectSearch');
const { IN_NOTE_ONLY, nameRank } = require('../shared/searchRank.mjs');
const { handleErrors, sendError } = require('./routeErrors');

// The ideas and connections under some parents: their children, or with shallow
// off everything below them.
function readBranches(db, mapId, parentIds, shallow) {
  const ids = new Set(parentIds);
  const orderVersions = {};
  for (const parentId of parentIds) {
    const order = parentOrder(db, mapId, parentId);
    orderVersions[parentId] = order.token;
    for (const edge of order.edges) ids.add(edge.target_node_id);
  }
  if (!shallow) {
    const descendants = db.prepare(`WITH RECURSIVE branch(id) AS (
      SELECT value FROM json_each(?) UNION SELECT e.target_node_id FROM edges e JOIN branch b ON e.source_node_id = b.id
      WHERE e.map_id = ? AND e.kind = 'hierarchy') SELECT id FROM branch`).all(JSON.stringify(parentIds), mapId);
    for (const { id } of descendants) ids.add(id);
  }
  const edges = db.prepare('SELECT * FROM edges WHERE map_id = ? AND target_node_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, id').all(mapId, JSON.stringify([...ids]));
  for (const edge of edges) ids.add(edge.source_node_id);
  return { orderVersions, edges,
    ids: db.prepare('SELECT id FROM nodes WHERE map_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY created_at, id').all(mapId, JSON.stringify([...ids])) };
}

function workspaceRoutes({ db, authenticate, getOwnedMap }) {
  const router = express.Router();
  router.get('/api/maps/:mapId/branches', authenticate, (req, res) => {
    const map = getOwnedMap(req.params.mapId, req.user.id);
    if (!map) return res.status(404).json({ error: 'Mind map not found.' });
    let parentIds;
    try { parentIds = JSON.parse(req.query.parentIds); } catch (_) { /* validated below */ }
    if (!Array.isArray(parentIds) || parentIds.length > 256 || parentIds.some((id) => typeof id !== 'string' || id.length > 256)) {
      return res.status(400).json({ error: 'parentIds must be an array of at most 256 idea ids.' });
    }
    // Ideas are read as rows, or one at a time from a snapshot of a large project.
    if (isLarge(db, map.id)) {
      return sendLargeProject(req, res, db, (snapshot) => {
        const { ids, ...branches } = readBranches(snapshot, map.id, parentIds, req.query.shallow === '1');
        return { map: snapshot.prepare('SELECT * FROM maps WHERE id = ?').get(map.id), ...branches, nodes: ideas(snapshot, ids) };
      }).catch((error) => sendError(req, res, error));
    }
    const { ids, edges, orderVersions } = readBranches(db, map.id, parentIds, req.query.shallow === '1');
    res.json({ ...publicGraph({ map, nodes: [...ideas(db, ids)], edges }), orderVersions });
  });
  // Preserve literal substring matching (including %, _ and Unicode) from the
  // finder. Names that match come before notes that do, the closest name first,
  // and within each the open project's ideas. Results and note excerpts are
  // bounded; graphs load on activation.
  router.get('/api/search', authenticate, (req, res) => {
    const query = String(req.query.q || '').trim().toLowerCase();
    if (query.length > 512) return res.status(400).json({ error: 'Search text must be at most 512 characters.' });
    const mapId = typeof req.query.mapId === 'string' ? req.query.mapId : '';
    const limit = query ? 30 : 8;
    const rows = (columns, searched) => {
      const narrowed = mightContain([query], searched);
      return db.prepare(`SELECT ${columns} FROM nodes n JOIN maps m ON m.id = n.map_id
        WHERE m.user_id = ? AND m.import_state = 'ready' AND (? <> '' OR n.is_starred = 1 OR n.map_id = ?) ${narrowed ? `AND ${narrowed.sql}` : ''}
        ORDER BY n.map_id = ? DESC, n.created_at, n.id`).iterate(req.user.id, query, mapId, ...(narrowed?.values || []), mapId);
    };
    // Every matching name is ranked, without reading its note. Notes are read
    // only while there is room for more results.
    const ranked = [];
    if (query) {
      for (const { id, label } of rows('n.id, n.label', ['n.label'])) {
        const rank = nameRank(label, query);
        if (rank < IN_NOTE_ONLY) ranked.push({ id, rank });
      }
    }
    const found = ranked.sort((a, b) => a.rank - b.rank).slice(0, limit).map(({ id }) => id);
    if (found.length < limit) {
      const named = new Set(found);
      for (const { id, description } of rows('n.id, n.description', ['n.description'])) {
        if (named.has(id) || (query && !(description || '').toLowerCase().includes(query))) continue;
        found.push(id);
        if (found.length === limit) break;
      }
    }
    const read = db.prepare(`SELECT n.id, n.map_id, n.label, n.description, n.is_starred,
      n.content_revision, m.title AS map_title FROM nodes n JOIN maps m ON m.id = n.map_id WHERE n.id = ?`);
    const path = ideaPath(db);
    // Beside the ideas, which keep to the fields every idea has.
    res.json({ paths: Object.fromEntries(found.map((id) => [id, path(id)])), nodes: found.map((id) => {
      const node = read.get(id);
      const description = node.description || '';
      const match = description.toLowerCase().indexOf(query);
      const start = query && match > 100 ? match - 100 : 0;
      return { ...node, description: `${start ? '…' : ''}${description.slice(start, start + 500)}${description.length > start + 500 ? '…' : ''}` };
    }) });
  });
  // Search by words and filters in every project of the account, for Lena.
  router.post('/api/search/projects', authenticate, handleErrors('Could not search your projects.', (req, res) => {
    res.json(searchProjects(db, req.user.id, req.body || {}));
  }));
  return router;
}

module.exports = workspaceRoutes;
