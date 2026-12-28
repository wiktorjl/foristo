import { createRequire } from 'node:module';

// Fixed identities, content, and coordinates: no random seed or API write loop.
export function largeMapFixture(count, prefix = `large-${count}`) {
  if (!Number.isInteger(count) || count < 20) throw new RangeError('Use at least 20 nodes');
  const id = (index) => `${prefix}-${String(index).padStart(5, '0')}`;
  const deepCount = Math.min(256, Math.floor(count / 5));
  const disconnectedStart = Math.floor(count * 0.95);
  const nodes = Array.from({ length: count }, (_, index) => ({
    id: id(index), map_id: prefix,
    label: index ? `Idea ${index}` : 'Large map root',
    description: `Repeatable large-map fixture, idea ${index}.`,
    x: (index % 32) * 320, y: Math.floor(index / 32) * 110,
    is_root: Number(index === 0), is_starred: Number(index % 29 === 0),
    color: ['indigo', 'emerald', 'amber', 'sky'][index % 4],
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString()
  }));
  const siblingCounts = new Map();
  const edges = [];
  for (let index = 1; index < disconnectedStart; index++) {
    // A long chain alongside a broad, ordered tree; the last 5% are islands.
    const parent = index <= deepCount ? index - 1
      : index <= deepCount + 4 ? 0 : deepCount + Math.floor((index - deepCount - 1) / 4);
    const sort_order = siblingCounts.get(parent) || 0;
    siblingCounts.set(parent, sort_order + 1);
    edges.push({ id: `${prefix}-tree-${index}`, map_id: prefix,
      source_node_id: id(parent), target_node_id: id(index), kind: 'hierarchy', sort_order });
  }
  for (let index = 7; index < count; index += 17) {
    edges.push({ id: `${prefix}-cross-${index}`, map_id: prefix,
      source_node_id: id(index), target_node_id: id((index + Math.floor(count / 2)) % count),
      kind: 'cross_link', sort_order: null });
  }
  return { id: prefix, nodes, edges, rootId: id(0), deepId: id(deepCount),
    searchId: id(count - 1), deepCount, disconnectedCount: count - disconnectedStart };
}

// Only call against an isolated test database. Production API mutations still
// exercise the app normally once this bulk fixture has been installed.
export function seedLargeMap(db, userId, fixture) {
  const now = fixture.nodes[0].created_at;
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO maps (id, user_id, title, root_node_id, last_edited_node_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(fixture.id, userId, `Large map ${fixture.nodes.length}`, fixture.rootId, fixture.rootId, now, now);
    const insertNode = db.prepare(`INSERT INTO nodes
      (id, map_id, label, description, x, y, is_root, is_starred, color, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const node of fixture.nodes) insertNode.run(node.id, fixture.id, node.label, node.description,
      node.x, node.y, node.is_root, node.is_starred, node.color, node.created_at, node.created_at);
    const insertEdge = db.prepare(`INSERT INTO edges (id, map_id, source_node_id, target_node_id, kind, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const edge of fixture.edges) insertEdge.run(edge.id, fixture.id, edge.source_node_id,
      edge.target_node_id, edge.kind, edge.sort_order, now);
    createRequire(import.meta.url)('../../server/history.js').ensureBaseline(db, fixture.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
