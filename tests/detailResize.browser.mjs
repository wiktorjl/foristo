import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { getDetailNotesSelection, getDetailNotesValue, setDetailNotesSelection } from './helpers/detailTools.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { openDetailTool } from './helpers/detailTools.mjs';

const require = createRequire(import.meta.url);

test('node details resize as a drawer and a modal by pointer and keyboard, and remember their sizes', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-detail-resize-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'detail-resize', password: 'test-password' } });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`); return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Trip plan', rootLabel: 'Kyoto trip' });
  const { node } = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Temples', description: '## Day one\n\n- [ ] Fushimi Inari at dawn\n\nWalking routes and tea houses.',
    parentNodeId: map.root_node_id, x: 380, y: 0
  });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));

  const drawer = page.getByRole('complementary', { name: 'Node Detail View', exact: true });
  const modal = page.getByRole('dialog', { name: 'Node Detail View', exact: true });
  const separator = page.getByRole('separator', { name: 'Resize detail view', exact: true });
  const grip = page.getByRole('button', { name: 'Resize detail view', exact: true });
  const openDetails = async () => {
    await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await drawer.waitFor();
  };
  const width = () => page.locator('.detail-drawer').evaluate((element) => element.getBoundingClientRect().width);
  const savedSize = () => page.evaluate(() => JSON.parse(localStorage.getItem('turbo_detail_panel_size') || '{}'));
  const waitSaved = (expected) => waitFor(async () => {
    try { assert.deepEqual(await savedSize(), expected); return true; } catch { return false; }
  }, { message: `Saved detail size ${JSON.stringify(expected)}` });
  // Drags past a limit stop at the window edge.
  const press = async (x, y, dx, dy) => {
    const viewport = page.viewportSize();
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(Math.min(viewport.width - 1, Math.max(1, x + dx)),
      Math.min(viewport.height - 1, Math.max(1, y + dy)), { steps: 5 });
  };
  const drag = async (handle, dx, dy = 0, { release = true } = {}) => {
    const box = await handle.boundingBox();
    await press(box.x + box.width / 2, box.y + box.height / 2, dx, dy);
    if (release) await page.mouse.up();
  };
  // Every toolbar control stays within the bar, and the bar clears the drawer.
  const toolbarOverflow = () => page.evaluate(() => {
    const hud = document.querySelector('.canvas-bottom-hud').getBoundingClientRect();
    const right = document.querySelector('.detail-drawer').getBoundingClientRect().left;
    const controls = [...document.querySelectorAll('.canvas-toolbar-main button, .canvas-toolbar-main select')]
      .map((element) => element.getBoundingClientRect()).filter((rect) => rect.width);
    return [hud.left < 0 && 'bar off the window', hud.right > right && 'bar under the drawer',
      controls.some((rect) => rect.left < hud.left || rect.right > hud.right) && 'controls outside the bar'].filter(Boolean);
  });

  await page.goto('/');
  await openDetails();

  await t.test('dragging the drawer edge resizes it live, keeps the notes focused and moves the canvas overlays', async () => {
    assert.equal(await width(), 432);
    assert.deepEqual(await separator.evaluate((element) => ['valuenow', 'valuemin', 'valuemax', 'controls']
      .map((name) => element.getAttribute(`aria-${name}`))), ['432', '360', '740', 'node-detail-view']);
    await page.getByTestId('view-mode-source').click();
    const value = await getDetailNotesValue(page);
    await setDetailNotesSelection(page, 3, 7);
    const camera = await page.locator('.mindmap-world').getAttribute('style');
    await drag(separator, -40, 0, { release: false });
    assert.equal(await width(), 472, 'the preview follows the pointer');
    const overlays = await page.evaluate(() => {
      const drawer = document.querySelector('.detail-drawer').getBoundingClientRect();
      // To a hundredth of a pixel: Firefox reports text-sized boxes with float error.
      const gap = (overlay) => drawer.left - document.querySelector(overlay).getBoundingClientRect().right;
      return Object.fromEntries(['.minimap-card', '.lena-launcher']
        .map((overlay) => [overlay, Math.round(gap(overlay) * 100) / 100]));
    });
    assert.deepEqual(overlays, { '.minimap-card': 10, '.lena-launcher': 10 }, 'Neither covers the drawer or its edge');
    await page.mouse.up();
    await waitSaved({ drawerWidth: 472 });
    assert.equal(await separator.getAttribute('aria-valuenow'), '472');
    const selection = await getDetailNotesSelection(page);
    assert.deepEqual([selection.focused, selection.from, selection.to, selection.value],
      [true, 3, 7, value]);
    assert.equal(await page.locator('.mindmap-world').getAttribute('style'), camera);
    await page.getByTestId('view-mode-reading').click();
  });

  await t.test('the drawer stops where the toolbar still fits, and keeps its size', async () => {
    assert.equal(await separator.getAttribute('aria-valuemax'), '740');
    await drag(separator, -2000);
    assert.equal(await width(), 740);
    assert.deepEqual(await toolbarOverflow(), []);
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1100, height: viewport.height });
    assert.equal(await width(), 432, 'a narrower window narrows the drawer');
    assert.deepEqual(await toolbarOverflow(), []);
    await page.setViewportSize(viewport);
    assert.equal(await width(), 740, 'widening it restores the saved width');
    await waitSaved({ drawerWidth: 740 });
    await drag(separator, 2000);
    assert.equal(await width(), 360);
    await waitSaved({ drawerWidth: 360 });
  });

  await t.test('Escape and a canceled pointer abandon a drag without closing details', async () => {
    await drag(separator, -80, 0, { release: false });
    assert.equal(await width(), 440);
    await page.keyboard.press('Escape');
    assert.equal(await width(), 360);
    assert.equal(await drawer.isVisible(), true);
    await page.mouse.up();
    assert.equal(await width(), 360);
    // The map's own Escape shortcut would otherwise close details.
    await page.locator('.mindmap-viewport').focus();
    await drag(separator, -80, 0, { release: false });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await drawer.isVisible(), true);
    assert.equal(await width(), 360);
    await drag(separator, -80, 0, { release: false });
    await separator.dispatchEvent('pointercancel');
    await page.mouse.up();
    assert.equal(await width(), 360);
    assert.deepEqual(await savedSize(), { drawerWidth: 360 });
  });

  await t.test('arrow keys resize from the separator without navigating the map; double-click resets', async () => {
    const selected = await page.locator('.mindmap-node.selected').getAttribute('data-node-id');
    await separator.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
    assert.equal(await width(), 400);
    assert.equal(await separator.getAttribute('aria-valuenow'), '400');
    assert.equal(await page.locator('.mindmap-node.selected').getAttribute('data-node-id'), selected);
    await waitSaved({ drawerWidth: 400 });
    await separator.dblclick();
    assert.equal(await width(), 432);
    await waitSaved({});
  });

  await t.test('resizing leaves tools open, and navigating beside a wide drawer centers the idea in the visible canvas', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openDetailTool(drawer, 'Connections');
    await drag(separator, -2000);
    assert.equal(await width(), 1220);
    assert.equal(await page.locator('#detail-tools').isVisible(), true);
    await drawer.getByRole('button', { name: 'PARENT Kyoto trip', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#detail-node-label')?.value === 'Kyoto trip');
    const root = page.locator(`[data-node-id="${map.root_node_id}"]`);
    // Allow the camera transition to finish.
    let previous;
    await waitFor(async () => {
      const box = JSON.stringify(await root.boundingBox());
      const settled = box === previous; previous = box; return settled;
    }, { interval: 150, message: 'The camera did not settle' });
    const card = await root.boundingBox(), panel = await drawer.boundingBox();
    assert.ok(card.x > 0 && card.x + card.width < panel.x, `the idea is visible beside the drawer: ${JSON.stringify({ card, panel })}`);
    await openDetailTool(drawer, 'Connections');
    await drawer.getByRole('button', { name: 'CHILD Temples', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#detail-node-label')?.value === 'Temples');
    await separator.dblclick();
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  await t.test('the modal resizes from its grip and edges, stays centered and survives releasing over the backdrop', async () => {
    await page.getByTestId('detail-maximize-btn').click();
    await modal.waitFor();
    assert.deepEqual(await modal.boundingBox(), { x: 120, y: 24, width: 1200, height: 952 });
    await drag(grip, -100, -150);
    assert.deepEqual(await modal.boundingBox(), { x: 220, y: 174, width: 1000, height: 652 });
    await waitSaved({ modalWidth: 1000, modalHeight: 652 });
    await press(220 - 4, 500, -60, 0);
    await page.mouse.up();
    assert.deepEqual(await modal.boundingBox(), { x: 160, y: 174, width: 1120, height: 652 });
    await press(720, 174 - 4, 0, 20);
    await page.mouse.up();
    assert.deepEqual(await modal.boundingBox(), { x: 160, y: 194, width: 1120, height: 612 });
    assert.equal(await modal.isVisible(), true);
    await grip.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowLeft');
    assert.deepEqual(await modal.boundingBox(), { x: 180, y: 189, width: 1080, height: 622 });
    await waitSaved({ modalWidth: 1080, modalHeight: 622 });
  });

  await t.test('Escape cancels a modal drag, and a smaller window clamps the modal without forgetting its size', async () => {
    await drag(grip, 30, 30, { release: false });
    assert.equal((await modal.boundingBox()).width, 1140);
    await page.keyboard.press('Escape');
    assert.deepEqual(await modal.boundingBox(), { x: 180, y: 189, width: 1080, height: 622 });
    await page.mouse.up();
    assert.equal(await modal.isVisible(), true, 'Escape cancels the drag instead of restoring the drawer');
    await page.setViewportSize({ width: 960, height: 600 });
    assert.deepEqual(await modal.boundingBox(), { x: 24, y: 24, width: 912, height: 552 });
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.deepEqual(await modal.boundingBox(), { x: 180, y: 189, width: 1080, height: 622 });
  });

  await t.test('each layout keeps its own size across reloads, and phones keep a full screen without handles', async () => {
    await page.getByRole('button', { name: 'Restore detail view', exact: true }).click();
    await drawer.waitFor();
    await drag(separator, -40);
    await waitSaved({ drawerWidth: 472, modalWidth: 1080, modalHeight: 622 });
    await page.reload();
    await openDetails();
    assert.equal(await width(), 472);
    await page.getByTestId('detail-maximize-btn').click();
    assert.deepEqual(await modal.boundingBox(), { x: 180, y: 189, width: 1080, height: 622 });
    await grip.dblclick();
    assert.deepEqual(await modal.boundingBox(), { x: 120, y: 24, width: 1200, height: 952 });
    await waitSaved({ drawerWidth: 472 });
    await drag(grip, -2000, -2000);
    assert.deepEqual(await modal.boundingBox(), { x: 440, y: 340, width: 560, height: 320 });
    assert.equal(await page.locator('.detail-document-toolbar').evaluate((element) => element.scrollWidth <= element.clientWidth),
      true, 'the narrowest modal fits its labeled toolbar');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('.detail-mobile-screen'));
    assert.deepEqual(await modal.boundingBox(), { x: 0, y: 0, width: 390, height: 844 });
    assert.equal(await page.locator('.detail-resize-edge, .detail-resize-grip').count(), 0);
  });
});
