import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSmartRoutedEdges } from '../src/utils/edgeRouter.js';
import { largeMapFixture } from './fixtures/largeMap.mjs';

// A deterministic generator, so a failure reproduces.
function generator(seed) {
  let state = seed;
  const next = () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
  return { next, pick: (n) => Math.floor(next() * n) };
}

test('incremental routing equals routing everything after drags, resizes, recoloring and edge changes', () => {
  for (const [seed, count, style, selected] of [[1, 60, 'bundled', false], [2, 250, 'bundled', false], [3, 250, 'organic', false], [4, 250, 'metro', true], [5, 600, 'bundled', false]]) {
    const { next, pick } = generator(seed);
    const fixture = largeMapFixture(count);
    let nodes = fixture.nodes.map((node) => ({ ...node }));
    let edges = fixture.edges.map((edge) => ({ ...edge }));
    const cache = {};
    for (let frame = 0; frame < 40; frame++) {
      const edit = pick(10);
      const several = 1 + pick(edit === 0 ? 40 : 3);
      nodes = nodes.map((node) => ({ ...node }));
      for (let i = 0; i < several; i++) {
        const node = nodes[pick(nodes.length)];
        if (edit < 6) { node.x += (next() - 0.5) * 500; node.y += (next() - 0.5) * 400; }          // drag, sometimes a whole branch
        else if (edit === 6) node.label = `${node.label} with a much longer title that widens the card`; // resize
        else if (edit === 7) node.color = ['indigo', 'amber', 'rose'][pick(3)];
      }
      if (edit === 8) {                                                    // reconnect or remove an edge
        const index = pick(edges.length);
        edges = pick(2) ? edges.filter((_, i) => i !== index) : edges.map((edge, i) => i === index ? { ...edge, target_node_id: nodes[pick(nodes.length)].id } : edge);
      }
      if (edit === 9) edges = [...edges, { id: `extra-${frame}`, source_node_id: nodes[pick(nodes.length)].id, target_node_id: nodes[pick(nodes.length)].id, kind: 'cross_link', sort_order: 0 }];
      if (frame === 30) nodes = nodes.filter((_, i) => i % 7);            // nodes disappear (culling)
      const options = { routingStyle: style, selectedNodeId: selected ? nodes[0].id : null };
      assert.deepEqual(computeSmartRoutedEdges(nodes, edges, { ...options, cache }), computeSmartRoutedEdges(nodes, edges, options), `seed ${seed} frame ${frame} edit ${edit}`);
    }
  }
});

test('an unchanged layout reuses every route and a drag reroutes only what the node touches', () => {
  const fixture = largeMapFixture(600);
  const cache = {};
  const first = computeSmartRoutedEdges(fixture.nodes, fixture.edges, { cache });
  const same = computeSmartRoutedEdges(fixture.nodes.map((node) => ({ ...node })), fixture.edges, { cache });
  assert.ok(same.edgePaths.every((edge, index) => edge === first.edgePaths[index]), 'same inputs reuse the same route objects');
  const moved = fixture.nodes.map((node, index) => index === 300 ? { ...node, x: node.x + 40 } : node);
  const dragged = computeSmartRoutedEdges(moved, fixture.edges, { cache });
  const rerouted = dragged.edgePaths.filter((edge, index) => edge !== first.edgePaths[index]).length;
  assert.ok(rerouted > 0 && rerouted < dragged.edgePaths.length / 4, `${rerouted} of ${dragged.edgePaths.length} routes recomputed`);
});
