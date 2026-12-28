import assert from 'node:assert/strict';
import test from 'node:test';
import { worldViewport, intersectsViewport, containsViewport, bufferedViewport, nodeBounds, pathBounds } from '../src/utils/viewport.mjs';
import { computeSmartRoutedEdges, getNodeDimensions, clearNodeDimensionCache } from '../src/utils/edgeRouter.js';

test('viewport uses screen-space overscan and intersects the complete card bounds', () => {
  const viewport = worldViewport({ x: 100, y: -40, zoom: 2 }, { width: 800, height: 600 }, 100);
  assert.deepEqual(viewport, { minX: -100, minY: -30, maxX: 400, maxY: 370 });
  assert.ok(intersectsViewport(nodeBounds({ x: 450, y: 200 }, { width: 120, height: 60 }), viewport), 'A card can intersect even if its center is outside');
  assert.ok(!intersectsViewport(nodeBounds({ x: 500, y: 200 }, { width: 120, height: 60 }), viewport));
});

test('a buffered scene can be reused only while it contains the complete camera viewport', () => {
  const size = { width: 1000, height: 700 };
  const buffered = worldViewport({ x: 0, y: 0, zoom: 1 }, size);
  assert.ok(containsViewport(buffered, worldViewport({ x: 150, y: -150, zoom: 1 }, size, 0)));
  assert.ok(!containsViewport(buffered, worldViewport({ x: 201, y: 0, zoom: 1 }, size, 0)), 'Refresh before unmounted content reaches the viewport');
  assert.ok(!containsViewport(buffered, worldViewport({ x: 0, y: 0, zoom: 0.5 }, size, 0)), 'Zooming out refreshes the scene');
  assert.ok(!containsViewport(buffered, worldViewport({ x: 0, y: 0, zoom: 1 }, { width: 1400, height: 700 }, 0)), 'Growing the viewport refreshes the scene');
});

test('zooming in replaces an oversized scene even when the old buffer contains the new camera', () => {
  const size = { width: 1000, height: 700 };
  const camera = { x: 0, y: 0, zoom: 1 };
  const initial = bufferedViewport(null, camera, size);
  assert.equal(bufferedViewport(initial, { ...camera, x: 100 }, size), initial, 'Small pans retain the scene');
  const overview = bufferedViewport(null, { ...camera, zoom: 0.32 }, size);
  assert.ok(containsViewport(overview, worldViewport(camera, size, 0)));
  assert.deepEqual(bufferedViewport(overview, camera, size), initial, 'Returning to detail discards excess cards');
  assert.notEqual(bufferedViewport(initial, { ...camera, x: 500 }, size), initial, 'Large pans refresh the scene');
});

test('path culling keeps crossing connections, curved excursions and full bundled hit targets', () => {
  const viewport = { minX: -100, minY: -100, maxX: 100, maxY: 100 };
  assert.ok(intersectsViewport(pathBounds('M -1000 0 L 1000 0'), viewport), 'Both endpoints can be offscreen');
  assert.ok(intersectsViewport(pathBounds('M 200 -400 C -400 -200, -400 200, 200 400'), viewport), 'Control hull intersects without either endpoint intersecting');
  assert.ok(!intersectsViewport(pathBounds('M 800 -400 C 400 -200, 400 200, 800 400'), viewport));
  const nodes = [{ id: 'root', label: 'Root', is_root: 1, x: -500, y: 0 },
    { id: 'a', label: 'A', x: 500, y: -50 }, { id: 'b', label: 'B', x: 500, y: 50 }];
  const edges = ['a', 'b'].map((id, sort_order) => ({ id, source_node_id: 'root', target_node_id: id, kind: 'hierarchy', sort_order }));
  for (const routingStyle of ['bundled', 'metro', 'organic']) {
    const routed = computeSmartRoutedEdges(nodes, edges, { routingStyle });
    assert.equal(routed.edgePaths.length, 2);
    for (const edge of routed.edgePaths) assert.ok(intersectsViewport(edge.bounds, viewport), `${routingStyle} ${edge.id}`);
    for (const trunk of routed.trunks) assert.deepEqual(trunk.nodeIds, ['root', 'a', 'b'], 'Selection metadata includes every connected target');
  }
});

test('dimension cache responds to label, image, attachment and explicit size changes', () => {
  clearNodeDimensionCache();
  const node = { id: 'n', label: 'Short', x: 0, y: 0 };
  const plain = getNodeDimensions(node);
  assert.deepEqual(getNodeDimensions({ ...node, x: 10_000, y: -9000 }), plain);
  assert.ok(getNodeDimensions({ ...node, emphasis: 'strong' }).height > plain.height);
  assert.ok(getNodeDimensions({ ...node, icon: 'goal' }).width > plain.width);
  assert.deepEqual(getNodeDimensions(node), plain, 'Formatting changes do not poison the unformatted cache entry');
  node.images = [{ asset_id: 'image' }];
  assert.equal(getNodeDimensions(node).height, plain.height + 104);
  assert.deepEqual(getNodeDimensions(node, false), plain);
  node.asset_ids = ['image'];
  assert.ok(getNodeDimensions(node, false).width >= plain.width);
  node.label = 'A-very-long-unbroken-label-with-new-geometry';
  assert.ok(getNodeDimensions(node, false).width > plain.width);
  node.width = 900; node.height = 300;
  assert.deepEqual(getNodeDimensions(node, false), { width: 900, height: 300 });
  clearNodeDimensionCache();
  assert.deepEqual(getNodeDimensions(node, false), { width: 900, height: 300 });
});
