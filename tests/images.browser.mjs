import { openProject, openProjectAction } from './helpers/projectActions.mjs';
import { openDetailTool } from './helpers/detailTools.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { pasteFiles } from './helpers/input.mjs';
import sharp from 'sharp';
import { holdNodeSave } from './helpers/heldNodeSave.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);

test('node image picker, paste/drop, recovery, compact geometry and history on desktop and touch', { timeout: 120000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-images-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  let server, browser, db;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    db?.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const { createDatabase, databasePath } = require('../server/db');
  db = createDatabase(databasePath());
  server = await require('../server/index').startServer({ db });
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const signup = await context.request.post('/turbo/api/auth/signup', { data: { username: 'images-browser', password: 'test-password' } });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`); return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Illustrated map' });
  const { node: child } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Illustrated idea', parentNodeId: map.root_node_id, x: 320, y: 0 });
  const graph = () => api('GET', `/maps/${map.id}`);
  const savedNode = async () => (await graph()).nodes.find((node) => node.id === child.id);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; const requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (request.url().includes('/assets')) requests.push(request); });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  await page.goto('/turbo/');
  const card = page.locator(`[data-node-id="${child.id}"]`);
  const images = page.getByRole('region', { name: 'Node images', exact: true });
  const open = async () => {
    await card.getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await openDetailTool(page, 'Images & files');
  };
  const choose = async (file) => {
    await openDetailTool(page, 'Images & files');
    const waiting = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add images', exact: true }).click();
    await (await waiting).setFiles(file);
  };
  const png = await sharp({ create: { width: 900, height: 600, channels: 4, background: '#2299aa' } }).png().toBuffer();
  const file = { name: 'diagram.png', mimeType: 'image/png', buffer: png };
  const waitSaved = async (predicate) => {
    const deadline = Date.now() + 10000;
    while (!predicate(await savedNode())) {
      assert.ok(Date.now() < deadline, 'Image content did not reach the server');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const waitImages = (count) => waitSaved((node) => node?.images.length === count);
  const imageLoaded = async (locator) => {
    await locator.waitFor();
    await page.waitForFunction((img) => img.complete && img.naturalWidth > 0, await locator.elementHandle());
  };
  await open();
  let firstAsset, targetVersion;
  await t.test('a lost upload response retries the same receipt and exposes a full preview plus bounded thumbnail', async () => {
    const uploadRoute = `**/api/maps/${map.id}/assets`;
    await page.route(uploadRoute, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      // Bytes committed, response lost on the way back. WebKit does not show
      // the interceptor the bytes of an uploaded file, so give them again.
      await route.fetch({ postData: png });
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated lost upload response' }) });
    });
    await choose(file);
    await images.getByRole('button', { name: 'Retry upload', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await page.getByRole('button', { name: 'Open image uploads', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Node images');
    assert.equal((await api('GET', `/maps/${map.id}/assets`)).assets.length, 1);
    await page.unroute(uploadRoute);
    await images.getByRole('button', { name: 'Retry upload', exact: true }).click();
    await waitImages(1);
    assert.equal((await api('GET', `/maps/${map.id}/assets`)).assets.length, 1);
    await imageLoaded(images.locator('.detail-image-preview img'));
    await imageLoaded(card.locator('.node-thumbnail img'));
    assert.equal(await images.locator('.detail-image-preview img').evaluate((img) => img.naturalWidth), 900);
    const dim = await card.locator('.node-thumbnail').evaluate((el) => ({ width: el.offsetWidth, height: el.offsetHeight, natural: el.querySelector('img').naturalWidth }));
    assert.ok(dim.width <= 160 && dim.height <= 96 && dim.natural <= 160);
    firstAsset = (await savedNode()).images[0].asset_id;
    assert.ok(requests.every((request) => !request.url().includes(token)), 'no session in image URLs');
    await images.getByLabel('Alternative text', { exact: true }).fill('A blue architecture diagram');
    await waitSaved((node) => node.images[0]?.alt === 'A blue architecture diagram');
    targetVersion = (await graph()).map.version;
    assert.equal(await card.locator('img').getAttribute('alt'), 'A blue architecture diagram');
    if (process.env.TURBO_IMAGE_SCREENSHOTS) await page.screenshot({ path: '/tmp/turbo-tur10-desktop.png', timeout: 5000 });
  });
  await t.test('save failure, retry, replacement, remove and undo/redo preserve images and alternative text', async (t) => {
    const saveRoute = `**/api/maps/${map.id}/nodes/${child.id}`;
    await page.route(saveRoute, (route) => route.request().method() === 'PUT'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Save unavailable' }) }) : route.continue());
    await images.getByLabel('Alternative text', { exact: true }).fill('Pending alt');
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' }); await banner.waitFor();
    assert.equal((await savedNode()).images[0].alt, 'A blue architecture diagram');
    await page.unroute(saveRoute);
    const retry = await holdNodeSave(t, page, saveRoute);
    const indicator = page.locator('.detail-drawer .save-indicator');
    await retrySaving(banner); await banner.waitFor({ state: 'hidden' });
    await indicator.filter({ hasText: 'Saving…' }).waitFor();
    assert.equal((await savedNode()).images[0].alt, 'A blue architecture diagram', 'retry has started but its request is still held');
    retry.send();
    const committed = await retry.committed;
    assert.equal(committed.status, 200);
    assert.equal(committed.body.node.images[0].alt, 'Pending alt');
    assert.equal(await indicator.innerText(), 'Saving…', 'server commitment alone does not acknowledge the save to the client');
    retry.acknowledge();
    await indicator.filter({ hasText: 'Changes saved' }).waitFor();
    assert.equal((await savedNode()).images[0].alt, 'Pending alt');
    await retry.cleanup();
    await openDetailTool(page, 'Images & files');
    const picker = page.waitForEvent('filechooser');
    await images.getByRole('button', { name: 'Replace image', exact: true }).click();
    await (await picker).setFiles({ ...file, name: 'replacement.png' });
    await waitSaved((node) => node.images[0]?.asset_id !== firstAsset);
    assert.equal((await savedNode()).images[0].alt, 'Pending alt');
    const replacement = (await savedNode()).images[0].asset_id;
    await images.getByRole('button', { name: 'Remove image', exact: true }).click(); await waitImages(0);
    await page.getByTestId('hud-undo-btn').click(); await waitImages(1);
    assert.equal((await savedNode()).images[0].asset_id, replacement);
    await page.getByTestId('hud-redo-btn').click(); await waitImages(0);
    await page.getByTestId('hud-undo-btn').click(); await waitImages(1);
  });
  await t.test('broken previews have retry; hiding thumbnails updates bounds and minimap without a content revision', async () => {
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    const before = (await graph()).map.version;
    const shownHeight = await card.evaluate((el) => el.offsetHeight);
    await page.getByRole('button', { name: 'Show image thumbnails', exact: true }).click();
    assert.equal(await card.locator('.node-thumbnail').count(), 0);
    assert.ok(await card.evaluate((el) => el.offsetHeight) <= shownHeight - 100);
    const mini = page.locator(`[data-minimap-node-id="${child.id}"] rect`);
    assert.ok(Number(await mini.getAttribute('height')) < 100);
    assert.equal((await graph()).map.version, before);
    await page.reload();
    assert.equal(await page.getByRole('button', { name: 'Show image thumbnails', exact: true }).getAttribute('aria-pressed'), 'false');
    await page.getByRole('button', { name: 'Show image thumbnails', exact: true }).click();
    const thumbRoute = '**/assets/*/thumbnail';
    await page.route(thumbRoute, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporarily missing image' }) }));
    await page.reload();
    await card.getByRole('button', { name: 'Retry image', exact: true }).waitFor();
    await page.unroute(thumbRoute);
    await card.getByRole('button', { name: 'Retry image', exact: true }).click();
    await imageLoaded(card.locator('.node-thumbnail img'));
    assert.ok(Number(await mini.getAttribute('height')) > 100);
  });
  await t.test('clipboard and drop attach images; restoring and reloading recover original source and alt text', async () => {
    await open();
    await pasteFiles(images, [{ name: 'pasted.png', type: 'image/png', bytes: png }]);
    await waitImages(2);
    await images.evaluate((section, bytes) => {
      const transfer = new DataTransfer(); transfer.items.add(new File([Uint8Array.from(bytes)], 'dropped.png', { type: 'image/png' }));
      section.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, [...png]);
    await waitImages(3);
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await openProjectAction(page, 'Version history');
    const dialog = page.getByRole('dialog', { name: 'Version history', exact: true });
    await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).click();
    await dialog.getByRole('button', { name: `Restore version ${targetVersion}`, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await waitImages(1); await page.reload(); await open();
    assert.deepEqual((await savedNode()).images, [{ asset_id: firstAsset, alt: 'A blue architecture diagram' }]);
    await imageLoaded(images.locator('.detail-image-preview img'));
  });
  await t.test('deleting a node and undo/redo recreate image content and keep authenticated previews', async () => {
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await card.click();
    await page.getByRole('region', { name: 'Mind map canvas', exact: true }).focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('confirm-delete-node-btn').click();
    await waitSaved((node) => !node);
    await page.getByTestId('hud-undo-btn').click(); await waitImages(1);
    assert.deepEqual((await savedNode()).images, [{ asset_id: firstAsset, alt: 'A blue architecture diagram' }]);
    await page.getByTestId('hud-redo-btn').click(); await waitSaved((node) => !node);
    await page.getByTestId('hud-undo-btn').click(); await waitImages(1); await open();
    await imageLoaded(images.locator('.detail-image-preview img'));
  });
  await t.test('touch users upload and edit through the picker without overflow', async () => {
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    const touch = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await touch.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
      const mobile = await touch.newPage(); mobile.on('pageerror', (error) => errors.push(error.message));
      await mobile.goto('/turbo/');
      await mobile.locator(`[data-node-id="${child.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).tap();
      await openDetailTool(mobile, 'Images & files');
      const choosing = mobile.waitForEvent('filechooser');
      await mobile.getByRole('button', { name: 'Add images', exact: true }).tap();
      await (await choosing).setFiles({ ...file, name: 'mobile.png' }); await waitImages(2);
      const dialog = mobile.getByRole('dialog', { name: 'Node Detail View', exact: true });
      await dialog.getByLabel('Alternative text (2)', { exact: true }).fill('Mobile photo');
      await waitSaved((node) => node.images[1]?.alt === 'Mobile photo');
      assert.equal(await dialog.evaluate((el) => el.scrollWidth > el.clientWidth), false);
      if (process.env.TURBO_IMAGE_SCREENSHOTS) await mobile.screenshot({ path: '/tmp/turbo-tur10-mobile.png', timeout: 5000 });
    } finally { await touch.close(); }
    await page.reload();
    await page.locator(`[data-node-id="${child.id}"]`).waitFor();
  });
  await t.test('a thousand-node image fixture deduplicates thumbnails and loads no offscreen originals', async () => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { map: large } = await api('POST', '/maps', { title: 'Thousand image ideas' });
    const timestamp = new Date().toISOString();
    const insert = db.prepare(`INSERT INTO nodes (id, map_id, label, x, y, asset_ids, images, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const upload = await context.request.post(`/turbo/api/maps/${large.id}/assets`, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'shared.png' }, data: png
    });
    const { asset } = await upload.json();
    db.exec('BEGIN IMMEDIATE');
    for (let i = 0; i < 1000; i++) insert.run(`fixture-${i}`, large.id, `Image idea ${i}`, i < 4 ? 320 : 20000 + i * 250, i < 4 ? i * 190 - 200 : i * 180,
      JSON.stringify([asset.id]), JSON.stringify([{ asset_id: asset.id, alt: `Diagram ${i}` }]), timestamp, timestamp);
    db.exec('COMMIT');
    // Start compact so the initial fit cannot trigger every thumbnail observer.
    await page.evaluate(() => {
      const userKey = Object.keys(localStorage).find((key) => key.startsWith('turbo_thumbnails:'));
      localStorage.setItem(userKey, 'false');
    });
    requests.length = 0;
    await page.reload();
    // Reload restores the last viewed project, so open the fixture explicitly.
    await openProject(page, 'Thousand image ideas');
    await page.locator(`[data-node-id="${large.root_node_id}"]`).waitFor();
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    await page.getByRole('button', { name: 'Show image thumbnails', exact: true }).click();
    await imageLoaded(page.locator('[data-node-id="fixture-0"] .node-thumbnail img'));
    // The project open before may still have been loading its own thumbnails.
    const urls = requests.map((request) => request.url()).filter((url) => url.includes(`/maps/${large.id}/`));
    assert.equal(urls.filter((url) => url.endsWith('/thumbnail')).length, 1, 'visible cards share one authenticated derivative request');
    assert.equal(urls.filter((url) => /\/assets\/asset_[a-f0-9]+$/.test(url)).length, 0, 'canvas never downloads originals');
    assert.equal(await page.locator('[data-node-id="fixture-999"] img').count(), 0, 'offscreen cards do not mount thumbnails');
    const urlsBefore = await page.locator('[data-node-id="fixture-0"] img').getAttribute('src');
    await page.getByRole('button', { name: 'Show image thumbnails', exact: true }).click();
    assert.equal(await page.evaluate(async (url) => { try { await fetch(url); return true; } catch (_) { return false; } }, urlsBefore), false, 'hidden thumbnails release their blob URLs');
  });
  assert.deepEqual(errors, []);
});
