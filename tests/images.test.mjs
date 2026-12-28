import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { getNodeDimensions, computeAutoLayout, computeSmartRoutedEdges } from '../src/utils/edgeRouter.js';
import { nodeContentUndo } from '../src/utils/nodeContentUndo.mjs';

const require = createRequire(import.meta.url);

test('authenticated raster thumbnails, retry receipts and image content history under a prefix', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-images-api-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  const { startServer } = require('../server/index');
  const server = await startServer();
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve)); 
    rmSync(temp, { recursive: true, force: true });
  });
  const origin = `http://localhost:${server.address().port}/turbo`;
  async function request(path, { token, method = 'GET', data, bytes, headers = {}, status = 200 } = {}) {
    const response = await fetch(`${origin}/api${path}`, { method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': bytes ? 'application/octet-stream' : 'application/json', ...headers },
      body: bytes || (data ? JSON.stringify(data) : undefined) });
    assert.equal(response.status, status, `${method} ${path}: ${response.status}`);
    return response;
  }
  const { token } = await (await request('/auth/signup', { method: 'POST', data: { username: 'images-api', password: 'test-password' }, status: 201 })).json();
  const { map } = await (await request('/maps', { token, method: 'POST', data: { title: 'Images' }, status: 201 })).json();
  const root = `/maps/${map.id}`;
  const png = await sharp({ create: { width: 1000, height: 800, channels: 4, background: '#ab2288' } }).png().toBuffer();
  const upload = async (name, bytes, uploadId, status = 201) => (await request(`${root}/assets`, { token, method: 'POST', bytes,
    headers: { 'X-File-Name': name, ...(uploadId ? { 'X-Upload-Id': uploadId } : {}) }, status })).json();
  const { asset } = await upload('photo.png', png, 'receipt-original');
  const recovered = await upload('photo.png', png, 'receipt-original', 200);
  assert.equal(recovered.asset.id, asset.id);
  assert.equal((await (await request(`${root}/assets`, { token })).json()).assets.length, 1);
  const mutated = Buffer.from(png);
  mutated[mutated.length - 1] ^= 0xff;
  await upload('photo.png', mutated, 'receipt-original', 409);
  await upload('other.png', png, 'receipt-original', 409);
  await request(`${root}/assets/${asset.id}/thumbnail`, { status: 401 });
  const thumbnail = await request(`${root}/assets/${asset.id}/thumbnail`, { token });
  assert.equal(thumbnail.headers.get('content-type'), 'image/webp');
  assert.equal(thumbnail.headers.get('cache-control'), 'no-store');
  const metadata = await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata();
  assert.ok(metadata.width <= 160 && metadata.height <= 96);
  const burstAssets = await Promise.all(Array.from({ length: 6 }, (_, i) => upload(`burst-${i}.png`, png)));
  const burstResponses = await Promise.all(burstAssets.flatMap(({ asset: item }) => [
    request(`${root}/assets/${item.id}/thumbnail`, { token }),
    request(`${root}/assets/${item.id}/thumbnail`, { token })
  ]));
  assert.equal(burstResponses.length, 12);
  for (const { asset: item } of burstAssets) await request(`${root}/assets/${item.id}`, { token, method: 'DELETE' });
  const { asset: text } = await upload('notes.txt', Buffer.from('notes'));
  await request(`${root}/assets/${text.id}/thumbnail`, { token, status: 415 });
  const { asset: broken } = await upload('broken.png', Buffer.from('89504e470d0a1a0a', 'hex'));
  await request(`${root}/assets/${broken.id}/thumbnail`, { token, status: 422 });
  const otherUser = await (await request('/auth/signup', { method: 'POST', data: { username: 'images-other', password: 'test-password' }, status: 201 })).json();
  await request(`${root}/assets/${asset.id}/thumbnail`, { token: otherUser.token, status: 404 });
  const nodePath = `${root}/nodes/${map.root_node_id}`;
  for (const images of [null, [{ asset_id: asset.id, alt: 123 }], [{ asset_id: asset.id, alt: 'x'.repeat(2001) }],
    [{ asset_id: asset.id, alt: '' }, { asset_id: asset.id, alt: '' }], [{ asset_id: text.id, alt: '' }]]) {
    await request(nodePath, { token, method: 'PUT', data: { asset_ids: [asset.id, text.id], images }, status: 400 });
  }
  await request(nodePath, { token, method: 'PUT', data: { images: [{ asset_id: asset.id, alt: '' }] }, status: 400 });
  const images = [{ asset_id: asset.id, alt: 'A purple illustration' }];
  const saved = await (await request(nodePath, { token, method: 'PUT', data: { asset_ids: [asset.id], images } })).json();
  assert.deepEqual(saved.node.images, images);
  await request(nodePath, { token, method: 'PUT', data: { asset_ids: [] }, status: 400 });
  const removed = await (await request(nodePath, { token, method: 'PUT', data: { asset_ids: [], images: [] } })).json();
  const restored = await (await request(`${root}/rollback`, { token, method: 'POST', data: { version: saved.map.version, expectedVersion: removed.map.version } })).json();
  assert.deepEqual(restored.nodes.find((node) => node.id === map.root_node_id).images, images);
  const legacy = await (await request(`${root}/rollback`, { token, method: 'POST', data: { version: 1, expectedVersion: restored.map.version } })).json();
  assert.deepEqual(legacy.nodes.find((node) => node.id === map.root_node_id).images, []);
  await request(`${root}/assets/${asset.id}`, { token, method: 'DELETE', status: 409 });
  // The server only sends its strict CSP when serving the production build.
  assert.ok(existsSync(new URL('../dist/index.html', import.meta.url)),
    'dist/index.html is missing: run `npm run build` first (`npm test` builds automatically).');
  const index = await fetch(`${origin}/`);
  assert.match(index.headers.get('content-security-policy'), /img-src[^;]*blob:/);
});

test('image dimensions drive routing and both layouts; compact view and nested undo snapshots stay independent', () => {
  const nodes = Array.from({ length: 25 }, (_, i) => ({ id: `n${i}`, label: `Image ${i}`, is_root: i === 0, x: i * 300, y: 0,
    asset_ids: [`asset-${i}`], images: [{ asset_id: `asset-${i}`, alt: 'Before' }] }));
  const edges = nodes.slice(1).map((node, i) => ({ id: `e${i}`, source_node_id: 'n0', target_node_id: node.id, kind: 'hierarchy', sort_order: i }));
  assert.equal(getNodeDimensions(nodes[1]).height - getNodeDimensions(nodes[1], false).height, 104);
  for (const mode of ['bilateral', 'radial']) {
    const arranged = computeAutoLayout(nodes, edges, mode);
    for (const [i, a] of arranged.entries()) for (const b of arranged.slice(i + 1)) {
      const ad = getNodeDimensions(a), bd = getNodeDimensions(b);
      assert.ok(Math.abs(a.x - b.x) >= (ad.width + bd.width) / 2 || Math.abs(a.y - b.y) >= (ad.height + bd.height) / 2, `${mode}: ${a.id} overlaps ${b.id}`);
    }
    const routed = computeSmartRoutedEdges(arranged, edges);
    for (const edge of routed.edgePaths) {
      const node = arranged.find((node) => node.id === edges.find((item) => item.id === edge.id).target_node_id);
      const dim = getNodeDimensions(node);
      assert.ok(Math.abs(Math.abs(edge.pEnd.x - node.x) - dim.width / 2) < 1 || Math.abs(Math.abs(edge.pEnd.y - node.y) - dim.height / 2) < 1);
    }
  }
  const patch = { images: [{ asset_id: 'asset-new', alt: 'After' }], asset_ids: ['asset-new'] };
  const undo = nodeContentUndo(nodes[1], patch);
  patch.images[0].alt = 'mutated'; nodes[1].images[0].alt = 'also mutated';
  assert.equal(undo.beforePatch.images[0].alt, 'Before');
  assert.equal(undo.afterPatch.images[0].alt, 'After');
});
