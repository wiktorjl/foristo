import assert from 'node:assert/strict';
import test from 'node:test';
import { createRoutingSelector } from '../src/utils/routingInputs.js';
import { computeSmartRoutedEdges } from '../src/utils/edgeRouter.js';
import { createObstacleIndex } from '../src/utils/obstacleIndex.mjs';
import { largeMapFixture } from './fixtures/largeMap.mjs';

test('notes and stars preserve routing while geometry, decoration and topology invalidate it', () => {
  const { nodes, edges } = largeMapFixture(100);
  const select = createRoutingSelector();
  const first = select(nodes, edges);
  const edited = nodes.map((node) => ({ ...node, description: 'New note', is_starred: 1 }));
  assert.equal(select(edited, edges.map((edge) => ({ ...edge }))), first);
  for (const patch of [{ x: 999 }, { width: 999 }, { height: 999 }, { color: 'rose' },
    { label: 'A much longer label that changes wrapping and the size of this card' },
    { images: [{ asset_id: 'image' }] }, { asset_ids: ['file'] }, { emphasis: 'strong' }, { icon: 'idea' }]) {
    const baseline = select(nodes, edges);
    assert.notEqual(select(nodes.map((node, i) => i ? node : { ...node, ...patch }), edges), baseline, JSON.stringify(patch));
  }
  const baseline = select(nodes, edges);
  assert.notEqual(select(nodes, edges.map((edge, i) => i ? edge : { ...edge, kind: 'cross_link', label: 'Related' })), baseline);
  assert.notEqual(select(nodes, edges, 1), select(nodes, edges, 2));
});

test('spatial obstacle queries produce identical paths to a full scan', () => {
  const { nodes, edges } = largeMapFixture(400);
  const variants = [nodes, nodes.map((node, index) => ({ ...node, x: node.x - 4500, y: node.y - 1000,
    width: index % 17 ? 0 : 1800, height: index % 29 ? 0 : 2000 })),
  nodes.map((node, index) => ({ ...node, x: index % 2 ? node.x : node.x * 10000 }))];
  for (const input of variants) for (const routingStyle of ['bundled', 'organic', 'metro']) {
    assert.deepEqual(computeSmartRoutedEdges(input, edges, { routingStyle }),
      computeSmartRoutedEdges(input, edges, { routingStyle, spatialIndex: false }));
  }
});

test('segment cell traversal includes every affecting obstacle across corners and extreme coordinates', () => {
  let seed = 13;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const nodes = Array.from({ length: 200 }, (_, id) => ({ id,
    x: Math.floor(random() * 32 - 16) * 256, y: Math.floor(random() * 32 - 16) * 256 }));
  nodes.push({ id: 200, x: 1e20, y: -1e20 });
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const dimensions = new Map(nodes.map((node) => [node.id,
    { width: node.id % 31 ? 142 + random() * 400 : 20_000, height: 60 + random() * 300 }]));
  const query = createObstacleIndex(nodeMap, dimensions);
  const origin = { x: 0, y: 0 };
  const segments = [
    [origin, { x: 4096, y: 4096 }], [origin, { x: -4096, y: -4096 }],
    [{ x: -256, y: -4096 }, { x: -256, y: 4096 }],
    [{ x: -4096, y: 256 }, { x: 4096, y: 256 }],
    [origin, { x: 4096, y: 4096 + 1e-9 }], [origin, origin],
    [{ x: 1e20, y: -1e20 }, { x: 1e20 + 16384, y: -1e20 }],
    ...Array.from({ length: 200 }, () => [
      { x: random() * 8000 - 4000, y: random() * 8000 - 4000 },
      { x: random() * 8000 - 4000, y: random() * 8000 - 4000 }
    ])
  ];
  for (const [start, end] of segments.flatMap(([a, b]) => [[a, b], [b, a]])) {
    const ids = [...query(start, end)].map(([id]) => id);
    assert.deepEqual(ids, [...new Set(ids)].sort((a, b) => a - b), 'stable, deduplicated summation order');
    const candidates = new Set(ids);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length < 80) continue;
    for (const node of nodes) {
      const vx = node.x - start.x;
      const vy = node.y - start.y;
      const t = (vx * dx / length + vy * dy / length) / length;
      const perpendicular = (-vx * dy + vy * dx) / length;
      const dim = dimensions.get(node.id);
      if (t > 0.12 && t < 0.88 && Math.abs(perpendicular) < Math.max(dim.width, dim.height) * 0.52 + 18) {
        assert.ok(candidates.has(node.id), `missing obstacle ${node.id} on ${JSON.stringify([start, end])}`);
      }
    }
  }
});
