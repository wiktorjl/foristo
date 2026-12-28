import assert from 'node:assert/strict';
import test from 'node:test';
import { moveBranch } from '../src/utils/branchMove.mjs';
import { childrenEdges } from '../shared/hierarchy.mjs';

const nodes = ['orphan', 'b', 'leaf', 'root', 'a'].map((id, index) => ({ id, label: id, created_at: String(index) }));
const edges = [
  { id: 'a', source_node_id: 'root', target_node_id: 'a', kind: 'hierarchy', sort_order: 1 },
  { id: 'b', source_node_id: 'root', target_node_id: 'b', kind: 'hierarchy', sort_order: 0 },
  { id: 'leaf', source_node_id: 'a', target_node_id: 'leaf', kind: 'hierarchy', sort_order: 0 },
  { id: 'cross', source_node_id: 'leaf', target_node_id: 'b', kind: 'cross_link', sort_order: null }
];

test('branch moves preserve descendants and cross-links and compact both sibling lists', () => {
  const before = structuredClone(edges);
  const moved = moveBranch(nodes, edges, 'root', 'a', 'b');
  assert.equal(moved.afterEdge.id, 'a');
  assert.equal(moved.afterEdge.source_node_id, 'b');
  assert.deepEqual(moved.edges.find((edge) => edge.id === 'leaf'), edges[2]);
  assert.deepEqual(moved.edges.find((edge) => edge.id === 'cross'), edges[3]);
  assert.deepEqual(childrenEdges(moved.edges, 'root').map((edge) => [edge.target_node_id, edge.sort_order]), [['b', 0]]);
  assert.deepEqual(childrenEdges(moved.edges, 'b').map((edge) => [edge.target_node_id, edge.sort_order]), [['a', 0]]);
  assert.deepEqual(edges, before);
  const detached = moveBranch(nodes, moved.edges, 'root', 'a', null);
  assert.equal(detached.afterEdge, null);
  assert.deepEqual(detached.edges.find((edge) => edge.id === 'cross'), edges[3]);
  const attached = moveBranch(nodes, detached.edges, 'root', 'a', 'root', 0, 'new-parent');
  assert.deepEqual(childrenEdges(attached.edges, 'root').map((edge) => edge.target_node_id), ['a', 'b']);
});

test('branch moves reject root parenting, cycles, missing parents and invalid order', () => {
  assert.throws(() => moveBranch(nodes, edges, 'root', 'root', 'a'), /root/);
  for (const parent of ['a', 'leaf', 'missing']) assert.throws(() => moveBranch(nodes, edges, 'root', 'a', parent), /parent/);
  assert.throws(() => moveBranch(nodes, edges, 'root', 'missing', 'root'), /no longer exists/);
  assert.throws(() => moveBranch(nodes, edges, 'root', 'a', 'root', -1), /order/);
});

test('branch moves can reorder siblings through a new parent', () => {
  const reordered = moveBranch(nodes, edges, 'root', 'a', 'root', 0);
  assert.deepEqual(childrenEdges(reordered.edges, 'root').map((edge) => edge.target_node_id), ['a', 'b']);
});
