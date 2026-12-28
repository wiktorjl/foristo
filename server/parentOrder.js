const { createHash } = require('node:crypto');
const { compareSiblings } = require('../shared/hierarchy.mjs');

function parentOrder(db, mapId, parentId) {
  const edges = db.prepare("SELECT * FROM edges WHERE map_id = ? AND source_node_id = ? AND kind = 'hierarchy'")
    .all(mapId, parentId).sort(compareSiblings);
  const token = createHash('sha256').update(JSON.stringify(edges.map((edge) => [edge.id, edge.target_node_id, edge.sort_order]))).digest('hex');
  return { edges, token };
}

module.exports = { parentOrder };
