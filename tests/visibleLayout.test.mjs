import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutCurrentView } from '../src/utils/visibleLayout.mjs';
import { branchVisibility } from '../src/utils/branchVisibility.mjs';
import { computeSmartRoutedEdges } from '../src/utils/edgeRouter.js';

const node = (id, x, y) => ({ id, label: id, x, y, is_root: id === 'root' });
const edge = (source, target, kind = 'hierarchy') => ({ id: `${source}-${target}`, source_node_id: source, target_node_id: target, kind, sort_order: 0 });
const nodes = [node('root', 500, 60), node('a', 900, 250), node('b', 1300, -60), node('hidden', 1600, 350), node('deep', 1900, 410), node('other', -800, -400)];
const edges = [edge('root', 'a'), { ...edge('root', 'b'), sort_order: 1 }, edge('a', 'hidden'), edge('hidden', 'deep'), edge('other', 'deep', 'cross_link')];
const at = (items, id) => items.find((node) => node.id === id);

test('visible layouts translate nested hidden descendants with their nearest visible ancestor', () => {
  const original = structuredClone(nodes);
  const view = branchVisibility(nodes, edges, new Set(['a', 'hidden']));
  for (const mode of ['bilateral', 'radial']) {
    const arranged = layoutCurrentView(nodes, edges, view.visibleIds, mode);
    const delta = { x: at(arranged, 'a').x - at(nodes, 'a').x, y: at(arranged, 'a').y - at(nodes, 'a').y };
    for (const id of ['hidden', 'deep']) {
      assert.equal(at(arranged, id).x - at(nodes, id).x, delta.x);
      assert.equal(at(arranged, id).y - at(nodes, id).y, delta.y);
    }
    assert.deepEqual(arranged.map(({ x, y, ...content }) => content), nodes.map(({ x, y, ...content }) => content));
  }
  assert.deepEqual(nodes, original, 'layout computation leaves the source graph untouched');
});

test('focused layouts retain their branch anchor and do not move unrelated nodes connected by cross-links', () => {
  const visible = new Set(['a', 'hidden']);
  for (const mode of ['bilateral', 'radial']) {
    const arranged = layoutCurrentView(nodes.slice().reverse(), edges, visible, mode, 'a');
    assert.deepEqual(at(arranged, 'a'), at(nodes, 'a'));
    for (const id of ['root', 'b', 'other']) assert.deepEqual(at(arranged, id), at(nodes, id));
    assert.equal(at(arranged, 'deep').x - at(arranged, 'hidden').x, at(nodes, 'deep').x - at(nodes, 'hidden').x);
    assert.equal(at(arranged, 'deep').y - at(arranged, 'hidden').y, at(nodes, 'deep').y - at(nodes, 'hidden').y);
    assert.notDeepEqual(at(arranged, 'hidden'), at(nodes, 'hidden'));
  }
  assert.equal(layoutCurrentView(nodes, edges, new Set()), nodes);
});

test('every routing style excludes hidden endpoints in the rendered graph', () => {
  const view = branchVisibility(nodes, edges, new Set(['a']));
  for (const routingStyle of ['bundled', 'metro', 'organic']) {
    const routed = computeSmartRoutedEdges(view.nodes, view.edges, { routingStyle });
    assert.deepEqual(new Set(routed.edgePaths.map((edge) => edge.id)), new Set(['root-a', 'root-b']));
    assert.ok(routed.edgePaths.every((edge) => !String(edge.path).includes('NaN')));
  }
});
