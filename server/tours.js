const { badRequest } = require('../shared/errors.mjs');
const { isRecordId } = require('./ids');

// A stop deliberately has no node foreign key: deleted targets remain repairable
// and reconnect by identity when a node is restored.
function validateStops(db, mapId, stops) {
  const live = db.prepare('SELECT map_id FROM nodes WHERE id = ?');
  const retained = db.prepare('SELECT 1 FROM node_positions WHERE node_id = ? AND map_id = ?');
  return normalizeStops(stops, (id) => {
    const node = live.get(id);
    return node ? node.map_id === mapId : Boolean(retained.get(id, mapId));
  });
}

function normalizeStops(stops, ownsNode) {
  const invalid = (message) => { throw badRequest(message); };
  if (!Array.isArray(stops) || stops.length > 200) invalid('A tour must contain at most 200 stops.');
  const ids = new Set();
  return stops.map((stop) => {
    if (!stop || typeof stop !== 'object' || Array.isArray(stop) ||
        Object.keys(stop).some((key) => !['id', 'node_id', 'kind', 'title', 'notes'].includes(key))) {
      invalid('Stops require an id, node_id, kind, and optional title and notes.');
    }
    if (!isRecordId(stop.id) || ids.has(stop.id)) {
      invalid('Stop ids must be unique and contain at most 128 letters, numbers, underscores or hyphens.');
    }
    ids.add(stop.id);
    if (typeof stop.node_id !== 'string' || !stop.node_id || stop.node_id.length > 256 ||
        !['node', 'branch'].includes(stop.kind)) invalid('Each stop must target a node or branch by node id.');
    if (!ownsNode(stop.node_id)) {
      invalid('A stop must reference an idea belonging to this project.');
    }
    const title = stop.title === undefined ? '' : stop.title;
    const notes = stop.notes === undefined ? '' : stop.notes;
    if (typeof title !== 'string' || title.length > 200 || typeof notes !== 'string' || notes.length > 16000) {
      invalid('Stop titles are limited to 200 characters and speaker notes to 16000 characters.');
    }
    return { id: stop.id, node_id: stop.node_id, kind: stop.kind, title, notes };
  });
}

module.exports = { validateStops, normalizeStops };
