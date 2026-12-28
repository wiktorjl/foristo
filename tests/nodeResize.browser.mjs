import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { touchInput } from './helpers/input.mjs';
import { fillDetailNotes } from './helpers/detailTools.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);

test('resizable Markdown excerpts persist with undo, accurate geometry and mouse, keyboard and touch input', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-node-resize-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const signup = await context.request.post('/turbo/api/auth/signup', { data: { username: 'node-resize', password: 'test-password' } });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`); return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Visible notes' });
  const description = '## Launch notes\n\n**Important** and *emphasized* text with `inline code`.\n\n- First item\n- Second item\n\n'
    + '| Owner | Status |\n| --- | --- |\n| Team | Ready |\n\n```js\nconst ready = true;\n```\n\n'
    + '[unsafe](javascript:alert(1)) <script>window.previewExecuted = true</script>\n\n'
    + Array.from({ length: 20 }, (_, i) => `Paragraph ${i}: additional notes that become visible as the node grows.`).join('\n\n');
  const { node: child, edge } = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Launch checklist', description, parentNodeId: map.root_node_id, x: 380, y: 0
  });
  const { node: descendant } = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'No notes yet', description: ' \n ', parentNodeId: child.id, x: 720, y: 80
  });
  const graph = () => api('GET', `/maps/${map.id}`);
  const saved = async () => (await graph()).nodes.find((node) => node.id === child.id);
  const waitSaved = (predicate) => waitFor(async () => predicate(await saved()));
  const geometry = (node) => ({ x: node.x, y: node.y, width: node.width, height: node.height });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = [], writes = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().endsWith(`/nodes/${child.id}`)) writes.push(request.postDataJSON());
  });
  await page.goto('/turbo/');
  const card = page.locator(`[data-node-id="${child.id}"]`);
  const handle = card.getByRole('button', { name: `Resize node: ${child.label}`, exact: true });
  await handle.waitFor(); await page.evaluate(() => document.fonts.ready);
  await handle.hover();
  const size = () => card.evaluate((element) => ({ width: element.offsetWidth, height: element.offsetHeight }));
  const beginDrag = async (dx, dy) => {
    await handle.hover();
    const box = await handle.boundingBox();
    const zoom = (await card.boundingBox()).width / (await size()).width;
    // Whole pixels: Firefox and WebKit drop the fractions Chromium keeps.
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(Math.round(x + dx * zoom), Math.round(y + dy * zoom), { steps: 5 });
  };
  let expanded;
  await t.test('expanding reveals safe, clipped Markdown without moving the canvas or descendants', async () => {
    assert.equal(await card.locator('.node-description-preview').count(), 0);
    assert.equal(await page.locator(`[data-node-id="${descendant.id}"] .node-resize-handle`).count(), 0);
    const initial = await size(), corner = await card.boundingBox();
    const camera = await page.locator('.mindmap-world').getAttribute('style');
    await beginDrag(160, 220); await page.mouse.up();
    await waitSaved((node) => node.width === initial.width + 160 && node.height === initial.height + 220);
    expanded = geometry(await saved());
    assert.equal(writes.length, 1, 'only the completed gesture is saved');
    const after = await card.boundingBox();
    assert.ok(Math.abs(after.x - corner.x) < 1 && Math.abs(after.y - corner.y) < 1, `opposite corner stays anchored: ${JSON.stringify({ corner, after, camera, afterCamera: await page.locator('.mindmap-world').getAttribute('style'), expanded })}`);
    assert.equal(await page.locator('.mindmap-world').getAttribute('style'), camera);
    const descendantAfter = (await graph()).nodes.find((node) => node.id === descendant.id);
    assert.deepEqual([descendantAfter.x, descendantAfter.y], [descendant.x, descendant.y]);
    assert.equal(await card.locator('.node-description-preview h2').textContent(), 'Launch notes');
    assert.equal(await card.locator('.node-description-preview strong').textContent(), 'Important');
    assert.equal(await card.locator('.node-description-preview table').count(), 1);
    assert.equal(await card.locator('.node-description-preview script, .node-description-preview a[href^="javascript:"]').count(), 0);
    assert.equal(await page.evaluate(() => window.previewExecuted), undefined);
    assert.equal(await card.locator('.node-description-preview').evaluate((element) => element.scrollHeight > element.clientHeight), true);
    assert.deepEqual(await size(), { width: expanded.width, height: expanded.height });
    const mini = page.locator(`[data-minimap-node-id="${child.id}"] rect`);
    assert.equal(Number(await mini.getAttribute('width')), expanded.width);
    assert.equal(Number(await mini.getAttribute('height')), expanded.height);
    const port = await page.locator(`[data-edge-id="${edge.id}"] .edge-port-dot`).boundingBox();
    const px = port.x + port.width / 2, py = port.y + port.height / 2;
    assert.ok(Math.min(Math.abs(px - after.x), Math.abs(px - after.x - after.width), Math.abs(py - after.y), Math.abs(py - after.y - after.height)) < 1);
    assert.equal(await page.getByRole('dialog', { name: 'Node Detail View', exact: true }).count(), 0);
    if (process.env.TURBO_NODE_RESIZE_SCREENSHOTS) await page.screenshot({ path: '/tmp/turbo-node-resize-desktop.png' });
  });
  await t.test('one undo restores the compact node; redo and reload recover its size', async () => {
    await page.getByTestId('hud-undo-btn').click();
    await waitSaved((node) => node.width === 0 && node.height === 0);
    assert.equal(await card.locator('.node-description-preview').count(), 0);
    assert.deepEqual(geometry(await saved()), geometry(child));
    await page.getByTestId('hud-redo-btn').click();
    await waitSaved((node) => node.height === expanded.height);
    assert.deepEqual(geometry(await saved()), expanded);
    await page.reload(); await handle.waitFor();
    assert.deepEqual(await size(), { width: expanded.width, height: expanded.height });
  });
  await t.test('Escape and pointer cancellation discard previews; resize keys do not navigate the map', async () => {
    const before = geometry(await saved()), count = writes.length;
    await beginDrag(50, 60); await page.keyboard.press('Escape'); await page.mouse.up();
    assert.deepEqual(await size(), { width: before.width, height: before.height });
    await beginDrag(50, 60); await handle.dispatchEvent('pointercancel'); await page.mouse.up();
    assert.deepEqual(await size(), { width: before.width, height: before.height });
    await handle.focus(); await page.keyboard.press('Shift+ArrowDown');
    await waitSaved((node) => node.height === before.height + 40);
    assert.equal(writes.length, count + 1, 'canceled gestures never reach the save queue');
    assert.equal(await card.evaluate((element) => element.classList.contains('selected')), true);
    await page.getByTestId('hud-undo-btn').click(); await waitSaved((node) => node.height === before.height);
  });
  await t.test('a focus refresh cannot collapse an active resize preview', async () => {
    const before = await size();
    let release, started;
    const held = new Promise((resolve) => { release = resolve; });
    const reached = new Promise((resolve) => { started = resolve; });
    const routePattern = `**/api/maps/${map.id}`;
    await page.route(routePattern, async (route) => { started(); await held; await route.continue(); });
    try {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await reached;
      await beginDrag(30, 35);
      const response = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/api/maps/${map.id}`));
      release(); await response;
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.deepEqual(await size(), { width: before.width + 30, height: before.height + 35 });
      await page.mouse.up();
      await waitSaved((node) => node.width === before.width + 30 && node.height === before.height + 35);
    } finally { release(); await page.unroute(routePattern); }
  });
  await t.test('failed resize saves retain the preview and retry the final dimensions', async () => {
    const before = geometry(await saved());
    const routePattern = `**/api/maps/${map.id}/nodes/${child.id}`;
    await page.route(routePattern, (route) => route.request().method() === 'PUT'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Save unavailable' }) }) : route.continue());
    await beginDrag(20, 25); await page.mouse.up();
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' }); await banner.waitFor();
    assert.deepEqual(geometry(await saved()), before);
    assert.deepEqual(await size(), { width: before.width + 20, height: before.height + 25 });
    await page.unroute(routePattern);
    await retrySaving(banner);
    await banner.waitFor({ state: 'hidden' });
    await waitSaved((node) => node.width === before.width + 20 && node.height === before.height + 25);
  });
  await t.test('zoomed-out dragging uses world dimensions and shrinking clips more content', async () => {
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    const before = await size();
    await beginDrag(45, -80); await page.mouse.up();
    await waitSaved((node) => Math.abs(node.width - before.width - 45) <= 1 && Math.abs(node.height - before.height + 80) <= 1);
    assert.ok((await size()).height < before.height);
    const count = writes.length;
    await handle.dblclick();
    assert.equal(writes.length, count);
    assert.equal(await page.getByRole('dialog', { name: 'Node Detail View', exact: true }).count(), 0);
  });
  await t.test('touch resizes without panning and the detail button remains usable', async () => {
    const touch = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await touch.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
      const mobile = await touch.newPage(); mobile.on('pageerror', (error) => errors.push(error.message));
      await mobile.goto('/turbo/');
      const mobileCard = mobile.locator(`[data-node-id="${child.id}"]`);
      const mobileHandle = mobileCard.locator('.node-resize-handle');
      await mobileHandle.waitFor();
      // Phones open focused on one idea. Fit the map to exercise resizing at
      // overview zoom with the child's corner inside the touchable canvas.
      await mobile.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
      const box = await mobileHandle.boundingBox();
      const before = await mobileCard.evaluate((element) => ({ width: element.offsetWidth, height: element.offsetHeight }));
      const zoom = (await mobileCard.boundingBox()).width / before.width;
      const camera = await mobile.locator('.mindmap-world').getAttribute('style');
      const drag = await touchInput(mobile);
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await drag('touchStart', [point]);
      const moved = { x: Math.round(40 * zoom), y: Math.round(50 * zoom) };
      await drag('touchMove', [{ x: point.x + moved.x, y: point.y + moved.y }]);
      await drag('touchEnd');
      await waitSaved((node) => Math.abs(node.width - before.width - moved.x / zoom) <= 1 && Math.abs(node.height - before.height - moved.y / zoom) <= 1);
      assert.equal(await mobile.locator('.mindmap-world').getAttribute('style'), camera);
      if (process.env.TURBO_NODE_RESIZE_SCREENSHOTS) await mobile.screenshot({ path: '/tmp/turbo-node-resize-mobile.png' });
      const detailButton = mobileCard.getByRole('button', { name: 'Open node detail view', exact: true });
      // At overview zoom this control is only about seven screen
      // pixels wide. Chromium's touch adjustment can choose a nearby target.
      // Keep the low-zoom resize coverage, then pinch around the detail control
      // so it stays on screen at a readable zoom before tapping it.
      const detailBox = await detailButton.boundingBox();
      const anchor = { x: detailBox.x + detailBox.width / 2, y: detailBox.y + detailBox.height / 2 };
      const fingers = (distance) => [{ x: anchor.x - distance, y: anchor.y }, { x: anchor.x + distance, y: anchor.y }];
      await drag('touchStart', fingers(15));
      await drag('touchMove', fingers(45));
      await drag('touchEnd');
      await waitFor(async () => (await detailButton.boundingBox()).width >= 20);
      await detailButton.tap();
      await mobile.getByRole('dialog', { name: 'Node Detail View', exact: true }).waitFor();
      await mobile.getByTestId('view-mode-source').tap();
      await fillDetailNotes(mobile, '   '); await waitSaved((node) => node.description === '   ');
      assert.equal(await mobileHandle.count(), 0);
      assert.equal(await mobileCard.locator('.node-description-preview').count(), 0);
      await fillDetailNotes(mobile, '## Revised notes\n\n**Ready** for launch.');
      await waitSaved((node) => node.description.includes('Revised notes'));
      await mobile.getByRole('button', { name: 'Close detail view', exact: true }).tap();
      await mobileHandle.waitFor();
      assert.equal(await mobileCard.locator('.node-description-preview h2').textContent(), 'Revised notes');
    } finally { await touch.close(); }
  });
  assert.deepEqual(errors, []);
});
