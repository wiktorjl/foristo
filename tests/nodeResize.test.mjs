import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getNodeDimensions, computeAutoLayout, computeSmartRoutedEdges } from '../src/utils/edgeRouter.js';
import { nodeGeometry, resizeNode } from '../src/utils/nodeResize.mjs';
import { MAX_NODE_SIZE } from '../shared/nodeSize.mjs';
import { startApi } from './helpers/apiServer.mjs';

test('resizing fixes the upper left corner, respects label/image bounds, and updates layout and routing', () => {
  const original = { id: 'root', is_root: 1, label: 'A detailed idea with several words', description: '**Notes**', x: -140, y: 80 };
  for (const images of [[], [{ asset_id: 'image' }]]) for (const showThumbnails of [false, true]) {
    const node = { ...original, images };
    const initial = getNodeDimensions(node, showThumbnails);
    const patch = resizeNode(node, 160, 210, showThumbnails);
    const size = getNodeDimensions({ ...node, ...patch }, showThumbnails);
    assert.equal(patch.x - size.width / 2, node.x - initial.width / 2);
    assert.equal(patch.y - size.height / 2, node.y - initial.height / 2);
    assert.equal(size.width, initial.width + 160);
    assert.equal(size.height, initial.height + 210);
    assert.deepEqual(resizeNode(node, 0, 0, showThumbnails), nodeGeometry(node));
    const shrunk = resizeNode({ ...node, ...patch }, -10000, -10000, showThumbnails);
    assert.deepEqual(getNodeDimensions({ ...node, ...shrunk }, showThumbnails), initial);
    const huge = resizeNode(node, 10000, 10000, showThumbnails);
    assert.equal(huge.width, MAX_NODE_SIZE); assert.equal(huge.height, MAX_NODE_SIZE);
  }
  const nodes = [original, ...Array.from({ length: 8 }, (_, i) => ({
    ...original, id: `child${i}`, is_root: 0, width: 360, height: 220
  }))];
  const edges = nodes.slice(1).map((node, i) => ({ id: `edge${i}`, source_node_id: 'root', target_node_id: node.id, kind: 'hierarchy', sort_order: i }));
  for (const mode of ['bilateral', 'radial']) {
    const arranged = computeAutoLayout(nodes, edges, mode);
    for (const [index, a] of arranged.entries()) for (const b of arranged.slice(index + 1)) {
      const ad = getNodeDimensions(a), bd = getNodeDimensions(b);
      assert.ok(Math.abs(a.x - b.x) >= (ad.width + bd.width) / 2 || Math.abs(a.y - b.y) >= (ad.height + bd.height) / 2, `${mode}: ${a.id} overlaps ${b.id}`);
    }
    for (const edge of computeSmartRoutedEdges(arranged, edges).edgePaths) {
      const target = arranged.find((node) => node.id === edges.find((item) => item.id === edge.id).target_node_id);
      const size = getNodeDimensions(target);
      assert.ok(Math.abs(edge.pEnd.x - target.x) === size.width / 2 || Math.abs(edge.pEnd.y - target.y) === size.height / 2);
      assert.ok(!edge.path.includes('NaN'));
    }
  }
});

test('node sizes validate and survive edits, recreation, history and legacy versions', { timeout: 30000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-node-sizes-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'), TURBO_SEED_DEMO: '0' });
  const server = await startApi();
  const { db } = server;
  t.after(async () => { await server.close(); rmSync(temp, { recursive: true, force: true }); });
  let token;
  const request = async (method, path, data, status = 200) => {
    const response = await fetch(`${server.origin}/api${path}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const body = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  };
  token = (await request('POST', '/auth/signup', { username: 'node-sizes', password: 'test-password' }, 201)).token;
  const { map } = await request('POST', '/maps', { title: 'Notes on the map' }, 201);
  const path = `/maps/${map.id}`;
  const { node, map: compact } = await request('POST', `${path}/nodes`, { label: 'Notes', description: '**Bold notes**', parentNodeId: map.root_node_id }, 201);
  assert.equal(node.width, 0); assert.equal(node.height, 0);
  const nodePath = `${path}/nodes/${node.id}`;
  const resized = await request('PUT', nodePath, { width: 360, height: 240, x: 300, y: 100 });
  assert.equal(resized.node.width, 360); assert.equal(resized.node.height, 240);
  await request('PUT', nodePath, { label: 'Renamed notes' });
  const saved = (await request('GET', path)).nodes.find((item) => item.id === node.id);
  assert.equal(saved.width, 360); assert.equal(saved.height, 240);
  const listing = await request('GET', '/maps');
  for (const listed of [listing.allNodes, listing.graphsByMapId[map.id].nodes]) {
    assert.equal(listed.find((item) => item.id === node.id).width, 360);
    assert.equal(listed.find((item) => item.id === node.id).height, 240);
  }
  for (const patch of [{ width: -1 }, { width: '350' }, { height: null }, { height: {} }, { width: MAX_NODE_SIZE + 1 }]) {
    await request('PUT', nodePath, patch, 400);
    await request('POST', `${path}/nodes`, { label: 'Invalid size', ...patch }, 400);
  }
  await request('DELETE', nodePath);
  const recreated = await request('POST', `${path}/nodes`, saved, 201);
  assert.equal(recreated.node.width, 360); assert.equal(recreated.node.height, 240);
  let head = recreated.map.version;
  const restored = await request('POST', `${path}/rollback`, { version: resized.map.version, expectedVersion: head });
  assert.equal(restored.nodes.find((item) => item.id === node.id).width, 360);
  // Actual pre-feature deltas have neither size field. Restore their compact defaults.
  db.prepare(`UPDATE version_changes SET before_data = json_remove(before_data, '$.width', '$.height')
    WHERE map_id = ? AND version = ? AND entity_type = 'node'`).run(map.id, resized.map.version);
  const legacy = await request('POST', `${path}/rollback`, { version: compact.version, expectedVersion: restored.map.version });
  assert.equal(legacy.nodes.find((item) => item.id === node.id).width, 0);
  assert.equal(legacy.nodes.find((item) => item.id === node.id).height, 0);
  const expanded = await request('PUT', nodePath, { width: 320, height: 200 });
  const undone = await request('PUT', nodePath, { width: 0, height: 0, reuseVersion: true });
  assert.equal(undone.map.version, legacy.map.version);
  const redone = await request('PUT', nodePath, { width: 320, height: 200, reuseVersion: true });
  assert.equal(redone.map.version, expanded.map.version);
});
