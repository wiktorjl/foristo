// A project is a map row with its ideas (nodes) and connections (edges). These
// reads and the project-creation write are shared by the HTTP routes, imports,
// version restores and the notes migration.
const history = require('./history');
const { readEdges } = require('./hierarchy');
const { nodeStatements } = require('./nodeRecords');
const { publicIdea } = require('../shared/ideaFields.mjs');

// Ideas are stored with JSON text columns; API replies carry parsed values.
function publicGraph(graph) {
  return { ...graph, nodes: graph.nodes.map(publicIdea) };
}

function readMap(db, mapId) {
  return db.prepare('SELECT * FROM maps WHERE id = ?').get(mapId);
}

function readNodes(db, mapId) {
  return db.prepare('SELECT * FROM nodes WHERE map_id = ? ORDER BY created_at, id').all(mapId);
}

function readGraph(db, map) {
  return publicGraph({ map, nodes: readNodes(db, map.id), edges: readEdges(db, map.id) });
}

// An import replies with its project only once the project is published.
function readPublishedGraph(db, mapId) {
  const map = db.prepare("SELECT * FROM maps WHERE id = ? AND import_state = 'ready'").get(mapId);
  return publicGraph({ map, nodes: readNodes(db, mapId), edges: readEdges(db, mapId) });
}

// A new project: its map row, its ideas and the first history version. It
// starts with one root idea, or with the given rows, the root among them.
// Call inside a write transaction.
function insertProject(db, { id, userId, title, description, rootNodeId, rootLabel, rootDescription, now,
  nodes = [{ id: rootNodeId, map_id: id, label: rootLabel, description: rootDescription, is_root: 1, color: 'indigo', created_at: now, updated_at: now }],
  edges = [] }) {
  db.prepare(`INSERT INTO maps (id, user_id, title, description, root_node_id, last_edited_node_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, userId, title, description, rootNodeId, rootNodeId, now, now);
  for (const node of nodes) nodeStatements(db).insert(node);
  const insertEdge = db.prepare(`INSERT INTO edges (id, map_id, source_node_id, target_node_id, kind, sort_order, label, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const edge of edges) {
    insertEdge.run(edge.id, id, edge.source_node_id, edge.target_node_id, edge.kind, edge.sort_order, edge.label, edge.created_at);
  }
  history.ensureBaseline(db, id);
}

module.exports = { publicGraph, readMap, readNodes, readEdges, readGraph, readPublishedGraph, insertProject };
