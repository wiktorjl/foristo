import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAutoLayout, getNodeDimensions } from '../src/utils/edgeRouter.js';
import { minimapPointFromClient } from '../src/utils/minimap.mjs';

const overlaps = (a, b) => {
  const ad = getNodeDimensions(a);
  const bd = getNodeDimensions(b);
  return Math.abs(a.x - b.x) < (ad.width + bd.width) / 2 && Math.abs(a.y - b.y) < (ad.height + bd.height) / 2;
};

test('radial layout separates tall resized cards from the root and each other', () => {
  const children = ['top', 'bottom'].map((id) => ({ id, label: id, height: 500 }));
  const nodes = [{ id: 'root', label: 'Root', is_root: 1 }, ...children];
  const edges = children.map(({ id }, sort_order) => ({
    id, source_node_id: 'root', target_node_id: id, kind: 'hierarchy', sort_order
  }));
  const arranged = computeAutoLayout(nodes, edges, 'radial');
  for (const [index, node] of arranged.entries()) {
    for (const other of arranged.slice(index + 1)) assert.equal(overlaps(node, other), false);
  }
});

test('radial layout separates text-only siblings without images', () => {
  const children = Array.from({ length: 20 }, (_, i) => ({
    id: `n${i}`, label: `Idea ${i}`, x: 0, y: 0
  }));
  const nodes = [{ id: 'root', label: 'Root', is_root: 1, x: 0, y: 0 }, ...children];
  const edges = children.map((node, i) => ({
    id: `e${i}`, source_node_id: 'root', target_node_id: node.id, kind: 'hierarchy', sort_order: i
  }));

  for (const showThumbnails of [true, false]) {
    const arranged = computeAutoLayout(nodes, edges, 'radial', showThumbnails);
    assert.equal(arranged.length, nodes.length);
    for (const [i, a] of arranged.entries()) {
      for (const b of arranged.slice(i + 1)) {
        assert.equal(overlaps(a, b), false, `${a.id} overlaps ${b.id} with thumbnails ${showThumbnails}`);
      }
    }
  }
});

test('minimap clicks invert letterboxed viewBox transforms', () => {
  const rect = { left: 100, top: 50, width: 400, height: 100 };
  // Wide viewBox in a short element: content is 200px wide and centered.
  const wide = '0 0 400 200';
  assert.deepEqual(minimapPointFromClient({ clientX: 300, clientY: 100, rect, viewBox: wide }), { x: 200, y: 100 });
  assert.deepEqual(minimapPointFromClient({ clientX: 200, clientY: 50, rect, viewBox: wide }), { x: 0, y: 0 });
  assert.deepEqual(minimapPointFromClient({ clientX: 400, clientY: 150, rect, viewBox: wide }), { x: 400, y: 200 });
  // A click inside the horizontal letterbox clamps to the nearest content edge.
  assert.equal(minimapPointFromClient({ clientX: 110, clientY: 100, rect, viewBox: wide }).x, 0);
  assert.equal(minimapPointFromClient({ clientX: 490, clientY: 100, rect, viewBox: wide }).x, 400);

  // Tall viewBox in a wide element: content is 40px wide and centered.
  const tall = '0 0 1000 5000';
  assert.deepEqual(minimapPointFromClient({ clientX: 280, clientY: 50, rect, viewBox: tall }), { x: 0, y: 0 });
  assert.deepEqual(minimapPointFromClient({ clientX: 320, clientY: 150, rect, viewBox: tall }), { x: 1000, y: 5000 });
  assert.deepEqual(minimapPointFromClient({ clientX: 300, clientY: 100, rect, viewBox: tall }), { x: 500, y: 2500 });
  assert.equal(minimapPointFromClient({ clientX: 120, clientY: 100, rect, viewBox: tall }).x, 0);

  // Matching aspect ratios map linearly.
  assert.deepEqual(minimapPointFromClient({
    clientX: 100 + 50, clientY: 50 + 25, rect, viewBox: '0 0 800 200'
  }), { x: 100, y: 50 });
});
