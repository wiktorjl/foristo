import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ZOOM, MIN_ZOOM, branchButtonScale, cameraShowing, cameraWithin, createCameraStore, zoomCameraAt } from '../src/utils/cameraStore.mjs';

test('camera snapshots remain immutable for saved focus views while consumers observe current gestures', () => {
  const camera = createCameraStore({ x: 10, y: 20, zoom: 1 });
  const savedView = camera.getSnapshot();
  let updates = 0;
  const unsubscribe = camera.subscribe(() => updates++);
  camera.set((previous) => ({ ...previous, x: previous.x + 50, zoom: 2 }));
  assert.deepEqual(savedView, { x: 10, y: 20, zoom: 1 });
  assert.deepEqual(camera.getSnapshot(), { x: 60, y: 20, zoom: 2 });
  camera.set(camera.getSnapshot());
  assert.equal(updates, 1);
  camera.set(savedView);
  assert.deepEqual(camera.getSnapshot(), savedView);
  unsubscribe();
  camera.set({ x: 0, y: 0, zoom: 0.5 });
  assert.equal(updates, 2);
});

test('zooming keeps the world point under the pointer in place, within the zoom range', () => {
  const camera = { x: 100, y: 50, zoom: 1 };
  // World point (200, 150) shows at screen point (300, 200) before and after.
  const zoomed = zoomCameraAt(camera, 300, 200, 2);
  assert.deepEqual(zoomed, { zoom: 2, x: -100, y: -100 });
  assert.deepEqual([zoomed.x + 200 * zoomed.zoom, zoomed.y + 150 * zoomed.zoom], [300, 200]);
  assert.equal(zoomCameraAt(camera, 0, 0, 100).zoom, MAX_ZOOM);
  assert.equal(zoomCameraAt(camera, 0, 0, 0.001).zoom, MIN_ZOOM);
  assert.deepEqual(cameraShowing(10, 20, 300, 200, 2), { zoom: 2, x: 280, y: 160 });
});

test('a map too large to read whole opens around one idea without panning into empty canvas', () => {
  const bounds = { minX: -100, maxX: 900, minY: -100, maxY: 100 };
  const area = { width: 400, height: 600 };
  // In the middle of the map the idea is centered; the short side centers the whole map.
  assert.deepEqual(cameraWithin(bounds, { x: 400, y: 90 }, area, 1, 20), { zoom: 1, x: -200, y: 300 });
  // At either end the map's edge stops at the margin.
  assert.equal(cameraWithin(bounds, { x: 0, y: 0 }, area, 1, 20).x, 120);
  assert.equal(cameraWithin(bounds, { x: 850, y: 0 }, area, 1, 20).x, -520);
});

test('the button that collapses a branch stays large enough to press when zoomed out', () => {
  assert.equal(branchButtonScale(1, true), 1);
  assert.equal(branchButtonScale(2, false), 1);
  for (let zoom = 1; zoom > 0.35; zoom -= 0.01) {
    assert.ok(44 * zoom * branchButtonScale(zoom, true) >= 24 - 1e-9, `touch at ${zoom}`);
    assert.ok(28 * zoom * branchButtonScale(zoom, false) >= 20 - 1e-9, `mouse at ${zoom}`);
  }
  assert.ok(44 * branchButtonScale(MIN_ZOOM, true) <= 72, 'but does not cover the grip of the next idea');
  assert.ok(28 * branchButtonScale(MIN_ZOOM, false) <= 72);
});
