function edgeChanges(db, mapId) {
  const changes = db.prepare(`SELECT c.entity_id, c.after_data FROM version_changes c JOIN version_context v
    ON c.map_id = v.map_id AND c.version = v.version WHERE c.map_id = ? AND c.entity_type = 'edge' ORDER BY c.id`).all(mapId);
  const final = new Map(changes.map((change) => [change.entity_id, change.after_data && JSON.parse(change.after_data)]));
  return { changedEdges: [...final.values()].filter(Boolean), deletedEdgeIds: [...final].filter(([, edge]) => !edge).map(([id]) => id) };
}
module.exports = { edgeChanges };
