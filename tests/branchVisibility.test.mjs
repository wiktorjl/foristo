import assert from 'node:assert/strict';
import test from 'node:test';
import { branchVisibility, nearestVisibleAncestor, revealAncestors, collapseAtLevel, branchPreferenceKey, readBranchPreference, focusBreadcrumbs } from '../src/utils/branchVisibility.mjs';

const nodes = ['root', 'a', 'b', 'c', 'leaf', 'other', 'other-child'].map((id, x) => ({ id, x: x * 200, y: 37 }));
const edge = (source, target, kind = 'hierarchy') => ({ id: `${source}-${target}`, source_node_id: source, target_node_id: target, kind });
const edges = [edge('root', 'a'), edge('root', 'b'), edge('a', 'c'), edge('c', 'leaf'), edge('other', 'other-child'),
  edge('b', 'leaf', 'cross_link'), edge('leaf', 'other', 'cross_link'), edge('other', 'a', 'cross_link')];

test('collapse hides hierarchy descendants and all their connections while retaining unrelated forest branches', () => {
  const before = structuredClone({ nodes, edges });
  const view = branchVisibility(nodes, edges, new Set(['a', 'c']));
  assert.deepEqual(view.nodes.map((node) => node.id), ['root', 'a', 'b', 'other', 'other-child']);
  assert.deepEqual(view.edges.map((edge) => edge.id), ['root-a', 'root-b', 'other-other-child', 'other-a']);
  assert.equal(view.descendantCounts.get('a'), 2);
  assert.equal(nearestVisibleAncestor('leaf', view.parents, view.visibleIds), 'a');
  assert.equal(nearestVisibleAncestor('other-child', view.parents, view.visibleIds), 'other-child');
  const expanded = branchVisibility(nodes, edges, new Set(['c']));
  assert.equal(expanded.visibleIds.has('c'), true);
  assert.equal(expanded.visibleIds.has('leaf'), false, 'nested collapse survives expansion of a');
  assert.deepEqual({ nodes, edges }, before, 'view changes preserve all positions and content');
});

test('level controls count each forest root as level one and can reveal any requested depth', () => {
  const all = branchVisibility(nodes, edges, new Set());
  assert.equal(all.levelCount, 4);
  for (let levels = 1; levels <= all.levelCount; levels++) {
    const view = branchVisibility(nodes, edges, collapseAtLevel(all.depths, all.branchIds, levels));
    assert.deepEqual(view.nodes.map((node) => node.id), nodes.filter((node) => all.depths.get(node.id) < levels).map((node) => node.id));
  }
  const collapsed = new Set(all.branchIds);
  assert.deepEqual(branchVisibility(nodes, edges, collapsed).nodes.map((node) => node.id), ['root', 'other']);
  const revealed = revealAncestors(collapsed, 'c', all.parents);
  assert.equal(branchVisibility(nodes, edges, revealed).visibleIds.has('leaf'), true, 'a child added beneath c would be visible');
  assert.equal(revealed.has('other'), true, 'unrelated collapse preferences are retained');
  assert.deepEqual(collapsed, all.branchIds, 'revealing does not mutate previous preferences');
});

test('preferences are scoped to account and map and malformed or unavailable storage is tolerated', () => {
  const keys = [branchPreferenceKey('one', 'a'), branchPreferenceKey('one', 'b'), branchPreferenceKey('two', 'a')];
  assert.equal(new Set(keys).size, 3);
  assert.notEqual(branchPreferenceKey('a:b', 'c'), branchPreferenceKey('a', 'b:c'));
  const storage = new Map([[keys[0], JSON.stringify(['a', 'c', 123])], [keys[1], 'broken']]);
  const adapter = { getItem: (key) => storage.get(key) };
  assert.deepEqual([...readBranchPreference(adapter, keys[0])], ['a', 'c']);
  assert.deepEqual([...readBranchPreference(adapter, keys[1])], []);
  assert.deepEqual([...readBranchPreference(adapter, keys[2])], []);
  assert.deepEqual([...readBranchPreference({ getItem() { throw new Error('Unavailable'); } }, keys[0])], []);
});

test('deep maps use iterative visibility and descendant counting', () => {
  const nodes = Array.from({ length: 15_000 }, (_, i) => ({ id: String(i) }));
  const edges = nodes.slice(1).map((node, i) => edge(String(i), node.id));
  const view = branchVisibility(nodes, edges, new Set(['1']));
  assert.equal(view.nodes.length, 2);
  assert.equal(view.descendantCounts.get('1'), nodes.length - 2);
  assert.equal(view.levelCount, nodes.length);
});

test('focus scopes by hierarchy, ignores collapsed ancestors and retains nested collapse and external references', () => {
  const collapsed = new Set(['root', 'c']);
  const before = structuredClone({ nodes, edges });
  const view = branchVisibility(nodes, edges, collapsed, 'a');
  assert.equal(view.focusRootId, 'a');
  assert.deepEqual([...view.scopeIds], ['a', 'c', 'leaf']);
  assert.deepEqual(view.nodes.map((node) => node.id), ['a', 'c']);
  assert.deepEqual(view.edges.map((edge) => edge.id), ['a-c']);
  assert.deepEqual(view.externalEdges.map((edge) => edge.id), ['root-a', 'b-leaf', 'leaf-other', 'other-a']);
  assert.deepEqual(focusBreadcrumbs(nodes, view.parents, 'leaf').map((node) => node.id), ['root', 'a', 'c', 'leaf']);
  assert.equal(view.parents.get('a'), 'root');
  assert.equal(view.depths.get('leaf'), 3, 'full-map depth metadata remains available');
  assert.equal(view.descendantCounts.get('root'), 4);
  assert.deepEqual({ nodes, edges }, before);
  assert.deepEqual([...collapsed], ['root', 'c']);
});

test('deleted focus roots fall back to the full map and disconnected or leaf roots remain focusable', () => {
  const missing = branchVisibility(nodes, edges, new Set(), 'missing');
  assert.equal(missing.focusRootId, null);
  assert.deepEqual(missing.nodes, nodes);
  assert.equal(missing.externalEdges.length, 0);
  const disconnected = branchVisibility(nodes, edges, new Set(), 'other');
  assert.deepEqual(disconnected.nodes.map((node) => node.id), ['other', 'other-child']);
  const leaf = branchVisibility(nodes, edges, new Set(), 'leaf');
  assert.deepEqual(leaf.nodes.map((node) => node.id), ['leaf']);
  assert.equal(leaf.edges.length, 0);
});

test('focused level controls count from the focused root while preserving full hierarchy metadata', () => {
  const view = branchVisibility(nodes, edges, new Set(), 'a');
  assert.equal(view.levelCount, 3);
  assert.deepEqual([...view.scopeBranchIds], ['a', 'c']);
  assert.equal(view.viewDepths.get('a'), 0);
  assert.equal(view.viewDepths.get('leaf'), 2);
  assert.equal(view.depths.get('leaf'), 3);
  for (let level = 1; level <= view.levelCount; level++) {
    const collapsed = collapseAtLevel(view.viewDepths, view.scopeBranchIds, level);
    const focused = branchVisibility(nodes, edges, collapsed, 'a');
    assert.deepEqual(focused.nodes.map((node) => node.id), ['a', 'c', 'leaf'].slice(0, level));
  }
});
