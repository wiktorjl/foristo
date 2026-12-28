import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAutoLayout, getNodeDimensions } from '../src/utils/edgeRouter.js';
import { largeMapFixture } from './fixtures/largeMap.mjs';

// A tree given each idea's parent index; spec(i) may add idea fields.
function tree(count, parentOf, spec = () => ({})) {
  const nodes = [], edges = [];
  for (let i = 0; i < count; i++) {
    nodes.push({ id: `n${i}`, label: `Idea ${i}`, x: 0, y: 0, is_root: Number(i === 0), created_at: String(i).padStart(6, '0'), ...spec(i) });
    if (i) edges.push({ id: `e${i}`, source_node_id: `n${parentOf(i)}`, target_node_id: `n${i}`, kind: 'hierarchy', sort_order: i });
  }
  return { nodes, edges };
}
const even = (i) => i <= 8 ? 0 : i <= 56 ? 1 + (i - 9) % 8 : 9 + (i - 57) % 48;
const words = 'Quarterly planning review of the customer research interviews and follow up actions'.split(' ');
const boxes = (nodes) => nodes.map((node) => ({ id: node.id, x: node.x, y: node.y, ...getNodeDimensions(node) }));
function overlaps(nodes) {
  const cards = boxes(nodes), found = [];
  for (const [i, a] of cards.entries()) for (const b of cards.slice(i + 1)) {
    if (Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2) found.push(`${a.id}/${b.id}`);
  }
  return found;
}
function extent(nodes) {
  const cards = boxes(nodes);
  return { width: Math.max(...cards.map((card) => card.x + card.width / 2)) - Math.min(...cards.map((card) => card.x - card.width / 2)),
    height: Math.max(...cards.map((card) => card.y + card.height / 2)) - Math.min(...cards.map((card) => card.y - card.height / 2)) };
}

test('a radial map stays compact as it grows', () => {
  // 1440x1000 pixels show 4500x3125 units at the smallest zoom that "fit" uses.
  for (const [count, width, height] of [[10, 1400, 1000], [50, 2000, 1400], [200, 4000, 2900], [500, 8000, 5700], [1000, 11000, 8000]]) {
    const { nodes, edges } = tree(count, even);
    const size = extent(computeAutoLayout(nodes, edges, 'radial'));
    assert.ok(size.width <= width && size.height <= height, `${count} ideas take ${Math.round(size.width)}x${Math.round(size.height)}`);
  }
});

test('radial cards never overlap, whatever the shape of the tree and the size of the cards', () => {
  const maps = {
    'long labels': tree(200, even, (i) => ({ label: words.slice(0, 1 + i * 7 % words.length).join(' ') })),
    images: tree(120, even, (i) => i % 3 ? {} : { asset_ids: ['a'], images: [{ asset_id: 'a', alt: '' }] }),
    'resized cards': tree(200, even, (i) => i === 70 ? { width: 900, height: 700 } : i === 3 ? { width: 500, height: 400 } : i % 25 ? {} : { width: 360, height: 240 }),
    'one huge branch and one deep one': tree(200, (i) => i <= 6 ? 0 : i < 120 ? 1 : i < 140 ? i - 1 : 2 + i % 4),
    'one long chain': tree(60, (i) => i <= 40 ? i - 1 : 0),
    'all under the root': tree(200, () => 0),
    'only children': tree(301, (i) => i <= 10 ? 0 : i <= 110 ? 1 + (i - 11) % 10 : i - 100),
    'root and one idea': tree(2, () => 0),
    'large fixture': largeMapFixture(1000)
  };
  for (const [name, { nodes, edges }] of Object.entries(maps)) {
    const arranged = computeAutoLayout(nodes, edges, 'radial');
    assert.ok(arranged.every((node) => Number.isInteger(node.x) && Number.isInteger(node.y)), name);
    assert.deepEqual(overlaps(arranged), [], name);
  }
});

test('every radial branch keeps its own sector', () => {
  const { nodes, edges } = tree(200, even);
  const angles = new Map(computeAutoLayout(nodes, edges, 'radial').map((node) => [node.id, Math.atan2(node.y, node.x)]));
  const branchOf = (i) => i <= 8 ? i : branchOf(even(i));
  // Going round the map, each of the eight branches comes up exactly once.
  const order = nodes.slice(1).map((node, i) => ({ angle: angles.get(node.id), branch: branchOf(i + 1) }))
    .sort((a, b) => a.angle - b.angle).map((item) => item.branch);
  assert.equal(order.filter((branch, i) => branch !== order.at(i - 1)).length, 8);
});

test('adding an idea and arranging again hardly moves the others', () => {
  const { nodes, edges } = tree(200, even);
  const before = computeAutoLayout(nodes, edges, 'radial');
  for (const parent of [66, 140, 199]) {
    const after = computeAutoLayout([...nodes, { id: 'new', label: 'New idea', x: 0, y: 0, created_at: 'z' }],
      [...edges, { id: 'new', source_node_id: `n${parent}`, target_node_id: 'new', kind: 'hierarchy', sort_order: 999 }], 'radial');
    const furthest = Math.max(...before.map((node, i) => Math.hypot(node.x - after[i].x, node.y - after[i].y)));
    assert.ok(furthest < 80, `an idea under n${parent} moved another by ${Math.round(furthest)}`);
  }
});
