const { createHash } = require('node:crypto');
const { IDEA_CONTENT_FIELDS, IDEA_DEFAULTS } = require('../shared/ideaFields.mjs');
const EDGE_FIELDS = ['id', 'map_id', 'source_node_id', 'target_node_id', 'created_at', 'kind', 'sort_order', 'label'];
const MODULUS = 1n << 256n;

function content(row, fields) {
  const defaults = { ...IDEA_DEFAULTS, label: '' };
  return Object.fromEntries(fields.map((key) => [key, Object.hasOwn(defaults, key) ? row[key] ?? defaults[key] : row[key]]));
}

// Domain-separated entity fingerprints include identity and all history fields.
// Addition modulo 2^256 makes the aggregate independent of row iteration order;
// it is an internal content identity, never an authentication/security token.
function entityHash(type, row) {
  if (row === null) return 0n;
  const value = type === 'tour' ? row : content(row, type === 'node' ? IDEA_CONTENT_FIELDS : EDGE_FIELDS);
  return BigInt(`0x${createHash('sha256').update(JSON.stringify([type, value])).digest('hex')}`);
}
const encode = (value) => `v2:${((value % MODULUS + MODULUS) % MODULUS).toString(16).padStart(64, '0')}`;

function recompute(db, mapId) {
  let value = 0n;
  for (const [table, type] of [['nodes', 'node'], ['edges', 'edge']]) {
    for (const row of db.prepare(`SELECT * FROM ${table} WHERE map_id = ?`).iterate(mapId)) value += entityHash(type, row);
  }
  value += entityHash('tour', db.prepare('SELECT tour_stops FROM maps WHERE id = ?').get(mapId).tour_stops);
  return encode(value);
}

function advance(db, mapId, changes, tour) {
  const previous = db.prepare('SELECT content_fingerprint FROM maps WHERE id = ?').get(mapId).content_fingerprint;
  if (!previous) return recompute(db, mapId);
  let value = BigInt(`0x${previous.slice(3)}`);
  for (const change of changes) {
    value += entityHash(change.entity_type, change.after) - entityHash(change.entity_type, change.before);
  }
  if (tour) value += entityHash('tour', tour.after_data) - entityHash('tour', tour.before_data);
  return encode(value);
}

module.exports = { content, EDGE_FIELDS, entityHash, encode, recompute, advance };
