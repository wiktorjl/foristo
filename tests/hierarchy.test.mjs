import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateHierarchy, validateHierarchy, childrenEdges, descendants, forestRoots, insertHierarchyEdge } from '../shared/hierarchy.mjs';
import { computeAutoLayout, findSmartChildPosition, computeSmartRoutedEdges } from '../src/utils/edgeRouter.js';

const node = (id, root = false) => ({ id, label: id, is_root: root ? 1 : 0, x: id.length * 100, y: 75, created_at: '2025-01-01' });
const edge = (id, source, target) => ({ id, source_node_id: source, target_node_id: target, created_at: '2025-01-01' });
const byId = (items) => items.slice().sort((a, b) => a.id.localeCompare(b.id));
const fixture = () => ({
  nodes: ['root', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'isolated'].map((id) => node(id, id === 'root')),
  edges: [edge('01', 'root', 'a'), edge('02', 'root', 'b'), edge('03', 'b', 'c'), edge('04', 'a', 'c'),
    edge('05', 'c', 'root'), edge('06', 'c', 'a'), edge('07', 'd', 'e'), edge('08', 'f', 'g'), edge('09', 'g', 'f')]
});

test('legacy parent claims are deterministic across input order and migration repeats without graph loss', () => {
  const { nodes, edges } = fixture();
  const originals = structuredClone({ nodes, edges });
  const migrated = migrateHierarchy(nodes, edges, 'root');
  assert.deepEqual(byId(migrated), byId(migrateHierarchy(nodes.slice().reverse(), edges.slice().reverse(), 'root')));
  assert.deepEqual(migrateHierarchy(nodes, migrated, 'root'), migrated);
  assert.deepEqual(migrated.map(({ kind, sort_order, ...original }) => original), edges);
  assert.deepEqual({ nodes, edges }, originals, 'inputs and positions are untouched');
  assert.equal(migrated.find((item) => item.id === '04').kind, 'hierarchy', 'root BFS processes a before b');
  assert.deepEqual(migrated.filter((item) => item.kind === 'cross_link').map((item) => item.id), ['03', '05', '06', '09']);
  assert.doesNotThrow(() => validateHierarchy(nodes, migrated, 'root'));
});

test('disconnected branches, isolated nodes, and legacy cyclic components form a reachable forest', () => {
  const { nodes, edges } = fixture();
  const migrated = migrateHierarchy(nodes, edges, 'root');
  const roots = forestRoots(nodes, migrated, 'root');
  assert.deepEqual(roots.map((item) => item.id), ['root', 'd', 'f', 'isolated']);
  assert.deepEqual(new Set(roots.flatMap((root) => descendants(migrated, root.id))), new Set(nodes.map((item) => item.id)));
  assert.deepEqual(descendants(migrated, 'a'), ['a', 'c']);
  assert.deepEqual(descendants(migrated, 'b'), ['b'], 'cross-link b → c cannot move c');
});

test('parent, cycle, root, endpoint and sibling order violations are rejected; cross-link cycles remain valid', () => {
  const nodes = ['root', 'a', 'b'].map((id) => node(id));
  const hierarchy = (id, source, target, order = 0) => ({ ...edge(id, source, target), kind: 'hierarchy', sort_order: order });
  const edges = [hierarchy('r-a', 'root', 'a'), hierarchy('a-b', 'a', 'b')];
  for (const [invalid, pattern] of [
    [hierarchy('r-b', 'root', 'b', 1), /only one/],
    [hierarchy('b-r', 'b', 'root'), /root/],
    [hierarchy('b-a', 'b', 'a'), /only one/],
    [hierarchy('r-x', 'root', 'missing'), /reference/],
    [hierarchy('x', 'root', 'b', -1), /nonnegative/]
  ]) assert.throws(() => validateHierarchy(nodes, [...edges, invalid], 'root'), pattern);
  assert.throws(() => validateHierarchy(nodes, [hierarchy('a-b', 'a', 'b'), hierarchy('b-a', 'b', 'a')], 'root'), /cycle/);
  assert.throws(() => validateHierarchy(nodes, [hierarchy('r-a', 'root', 'a'), hierarchy('r-b', 'root', 'b')], 'root'), /unique/);
  assert.doesNotThrow(() => validateHierarchy(nodes, [...edges, { ...edge('back', 'b', 'root'), kind: 'cross_link', sort_order: null }], 'root'));
  assert.doesNotThrow(() => validateHierarchy(nodes, [...edges, { ...edge('self', 'b', 'b'), kind: 'cross_link', sort_order: null }], 'root'));
});

test('explicit sibling insertion and reordering survive serialization and retry', () => {
  const { nodes, edges } = fixture();
  const migrated = migrateHierarchy(nodes, edges, 'root');
  const reordered = insertHierarchyEdge(migrated, migrated.find((item) => item.id === '02'), 0);
  assert.deepEqual(childrenEdges(reordered, 'root').map((item) => [item.id, item.sort_order]), [['02', 0], ['01', 1]]);
  assert.deepEqual(insertHierarchyEdge(reordered, reordered.find((item) => item.id === '02'), 0), reordered);
  assert.deepEqual(childrenEdges(JSON.parse(JSON.stringify(reordered)), 'root'), childrenEdges(reordered, 'root'));
});

test('tree layout, child placement and branch routing ignore cross-links while keeping disconnected subtrees', () => {
  const { nodes, edges } = fixture();
  const migrated = migrateHierarchy(nodes, edges, 'root');
  const hierarchy = migrated.filter((item) => item.kind === 'hierarchy');
  for (const mode of ['bilateral', 'radial']) {
    const layout = computeAutoLayout(nodes, migrated, mode);
    assert.deepEqual(layout, computeAutoLayout(nodes.slice().reverse(), migrated.slice().reverse(), mode).reverse());
    assert.deepEqual(layout, computeAutoLayout(nodes, hierarchy, mode));
    assert.equal(new Set(layout.map((item) => `${item.x},${item.y}`)).size, nodes.length);
    const d = layout.find((item) => item.id === 'd');
    const e = layout.find((item) => item.id === 'e');
    assert.ok(Math.hypot(e.x, e.y) > Math.hypot(d.x, d.y), 'disconnected child stays below its own root');
  }
  assert.deepEqual(findSmartChildPosition(nodes[1], nodes, migrated), findSmartChildPosition(nodes[1], nodes, hierarchy));
  const routed = computeSmartRoutedEdges(nodes, migrated, { routingStyle: 'bundled' });
  assert.equal(routed.edgePaths.length, edges.length);
  assert.equal(routed.edgePaths.filter((item) => item.kind === 'cross_link').every((item) => !item.bundled), true);
});
