import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { phones } from './helpers/phones.mjs';
import { gesture, pinch, swipe } from './helpers/touch.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);

// The main tasks on representative phones: iPhones on WebKit, Android on
// Chromium, but every size runs on whichever engine is under test.
test('phones: maps open readable, gestures are safe and every control is reachable', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-phones-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'assets'),
    TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const setup = await browser.newContext({ baseURL });
  const { token } = await (await setup.request.post('/api/auth/signup', { data: { username: 'phones', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await setup.request.fetch(`/api${path}`, { method, headers: { Authorization: `Bearer ${token}` }, data });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Phone map', rootLabel: 'Trip to Japan' });
  const add = async (label, x, y) => (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId: map.root_node_id, x, y })).node;
  const kyoto = await add('Kyoto temples', 330, -80);
  const food = await add('Food to try', 330, 80);
  const left = await add('Before we go', -330, 0);
  const savedNode = async (id) => (await api('GET', `/maps/${map.id}`)).nodes.find((node) => node.id === id);

  const open = async (t, name) => {
    const { defaultBrowserType: _unused, ...device } = phones[name];
    if (browserName === 'firefox') delete device.isMobile;
    const context = await browser.newContext({ baseURL, ...device });
    t.after(() => context.close());
    await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    page.problems = [];
    page.on('pageerror', (error) => page.problems.push(error.message));
    page.on('console', (message) => { if (/preventDefault/.test(message.text())) page.problems.push(message.text()); });
    await page.goto('/');
    await page.locator('.mindmap-node').first().waitFor();
    if (!await page.locator(`[data-node-id="${kyoto.id}"]`).count()) {
      await page.getByRole('button', { name: 'Projects', exact: true }).tap();
      await page.getByRole('button', { name: 'Open project Phone map', exact: true }).tap();
      await page.locator(`[data-node-id="${kyoto.id}"]`).waitFor();
    }
    await page.evaluate(() => document.fonts.ready);
    return page;
  };
  const card = (page, node) => page.locator(`[data-node-id="${node.id}"]`);
  const middle = async (locator) => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width * 0.4, y: box.y + box.height / 2 };
  };
  const dock = (page, name) => page.locator('.mobile-bottom-dock').getByRole('button', { name, exact: true });
  const view = (page) => page.evaluate(() => {
    const { a: zoom, e: x, f: y } = new DOMMatrix(getComputedStyle(document.querySelector('.mindmap-world')).transform);
    return { zoom, x, y };
  });
  // The canvas area a phone shows: below the top bar and above the map controls.
  const visible = (page) => page.evaluate(() => {
    const canvas = document.querySelector('.mindmap-viewport').getBoundingClientRect();
    const bar = document.querySelector('#map-toolbar').getBoundingClientRect();
    return { top: canvas.top, bottom: bar.top, width: innerWidth };
  });

  for (const name of ['iPhone SE', 'iPhone 18 Pro Max', 'iPhone 18 Pro Max landscape', 'iPhone Duo closed', 'iPhone Duo open',
    'iPhone Duo open landscape', 'Galaxy S26', 'Pixel 11 Pro XL landscape']) {
    await t.test(`${name}: opens at a readable size with full-size controls`, async (t) => {
      const page = await open(t, name);
      await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.mindmap-world')).transform).a !== 0.92);
      const selected = page.locator('.mindmap-node.selected');
      const size = await selected.locator('.node-label-text').evaluate((label) => parseFloat(getComputedStyle(label).fontSize));
      const { zoom } = await view(page);
      assert.ok(size * zoom >= 11, `Labels open at ${(size * zoom).toFixed(1)} px`);
      const box = await selected.boundingBox();
      const area = await visible(page);
      assert.ok(box.x >= 0 && box.x + box.width <= area.width && box.y >= area.top && box.y + box.height <= area.bottom,
        'The selected idea is in view, clear of the bars');
      const problems = await page.evaluate(() => {
        const found = document.documentElement.scrollWidth > innerWidth + 1 ? ['The page scrolls sideways'] : [];
        for (const button of document.querySelectorAll('.turbo-header button, #map-toolbar button')) {
          const { left, right, top, bottom, width, height } = button.getBoundingClientRect();
          if (!width) continue;
          if (left < -1 || right > innerWidth + 1 || top < -1 || bottom > innerHeight + 1) found.push(`${button.ariaLabel || button.innerText} is cut off`);
          if (height < 43.5 || width < 39.5) found.push(`${button.ariaLabel || button.innerText} is ${Math.round(width)}x${Math.round(height)}`);
        }
        return found;
      });
      assert.deepEqual(problems, []);
      await page.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
      const covered = await page.evaluate(() => [...document.querySelectorAll('.mindmap-node')].filter((card) => {
        const { left, right, top, height } = card.getBoundingClientRect();
        return [left + 2, right - 2].some((x) => !card.contains(document.elementFromPoint(x, top + height / 2)));
      }).map((card) => card.innerText));
      assert.deepEqual(covered, [], 'The whole map fits clear of the bars and the Lena button');
      assert.deepEqual(page.problems, []);
    });
  }

  await t.test('gestures: pan and pinch leave ideas alone, a drifting tap selects, a drag moves', async (t) => {
    const page = await open(t, 'iPhone SE');
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    const before = await view(page);
    await swipe(page, { x: 60, y: 130 }, { x: 100, y: 170 });
    const panned = await view(page);
    assert.deepEqual([Math.round(panned.x - before.x), Math.round(panned.y - before.y)], [40, 40]);
    await pinch(page, { x: 187, y: 300 }, 80, 160);
    const zoomed = await view(page);
    assert.ok(Math.abs(zoomed.zoom / panned.zoom - 2) < 0.05, 'Fingers twice as far apart zoom to twice the size');
    assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'The page itself does not zoom');

    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    const start = await middle(card(page, food));
    await swipe(page, start, { x: start.x + 5, y: start.y + 7 });
    await page.locator(`.mindmap-node.selected[data-node-id="${food.id}"]`).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Undo action', exact: true }).isDisabled(), true, 'A drifting tap changes nothing');

    await swipe(page, start, { x: start.x, y: start.y + 60 });
    await waitFor(async () => (await savedNode(food.id)).y > 100);
    // Chromium ignores a tap immediately after a drag touch as part of its
    // scroll/drag gesture suppression window.
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Undo action', exact: true }).tap();
    await waitFor(async () => (await savedNode(food.id)).y === 80);

    await page.waitForTimeout(400);
    const tap = await middle(card(page, left));
    await gesture(page, [[tap]]);
    await gesture(page, [[tap]]);
    await page.locator('.detail-drawer').waitFor();
    assert.equal(await page.locator('#detail-node-label').inputValue(), 'Before we go');
    assert.deepEqual(page.problems, []);
  });

  await t.test('the toolbar renames and links ideas, and the keyboard and rotation keep them in view', async (t) => {
    const page = await open(t, 'Galaxy S26');
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    const point = await middle(card(page, kyoto));
    await page.touchscreen.tap(point.x, point.y);
    await dock(page, 'Rename').tap();
    const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.waitFor();
    assert.ok((await view(page)).zoom >= 0.85, 'The label is written at a readable size');
    assert.ok(await input.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)) >= 16, 'iOS would zoom the page');
    // An iOS keyboard: it covers the page without resizing it.
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 260 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.waitForFunction(() => document.querySelector('.node-inline-input').getBoundingClientRect().bottom <= 260);
    await page.evaluate(() => { delete visualViewport.height; });
    await input.fill('Kyoto gardens');
    await input.press('Enter');
    await waitFor(async () => (await savedNode(kyoto.id)).label === 'Kyoto gardens');

    await page.setViewportSize({ width: 680, height: 360 });
    await page.waitForFunction((id) => {
      const box = document.querySelector(`[data-node-id="${id}"]`).getBoundingClientRect();
      return box.top >= 50 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
    }, kyoto.id);
    await page.setViewportSize({ width: 360, height: 680 });

    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    await dock(page, 'Link').tap();
    await page.getByText('Tap the idea that “Kyoto gardens” should link to.', { exact: true }).waitFor();
    const target = await middle(card(page, food));
    await page.touchscreen.tap(target.x, target.y);
    await waitFor(async () => (await api('GET', `/maps/${map.id}`)).edges.some((edge) => edge.kind === 'cross_link'
      && [edge.source_node_id, edge.target_node_id].sort().join() === [kyoto.id, food.id].sort().join()));
    assert.deepEqual(page.problems, []);
  });

  // iOS zooms the page into any field under 16px and leaves it zoomed.
  const smallFields = (page) => page.evaluate(() => [...document.querySelectorAll('input, textarea, select, .cm-content')]
    .filter((field) => field.getClientRects().length && !['checkbox', 'radio', 'range', 'file'].includes(field.type)
      && parseFloat(getComputedStyle(field).fontSize) < 16)
    .map((field) => `${field.ariaLabel || field.className}: ${getComputedStyle(field).fontSize}`));
  const uncovered = (locator) => locator.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });

  await t.test('notices, menus and Lena leave the controls under them usable', async (t) => {
    const page = await open(t, 'Galaxy S26');
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    await dock(page, 'Link').tap();
    await page.getByRole('button', { name: 'Cancel link', exact: true }).waitFor();
    await dock(page, 'Arrange map').tap();
    const radial = page.getByRole('button', { name: /Radial/ });
    await radial.waitFor();
    assert.equal(await uncovered(radial), true, 'The layout menu opens above the banner and the Lena button');

    const { node: extra } = await api('POST', `/maps/${map.id}/nodes`, { label: 'An idea with a fairly long name to delete', parentNodeId: map.root_node_id, x: 330, y: 200 });
    await page.reload();
    await card(page, extra).waitFor();
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    const point = await middle(card(page, extra));
    await page.touchscreen.tap(point.x, point.y);
    await dock(page, 'Details').tap();
    await page.getByRole('tab', { name: /^Files/ }).tap();
    await page.getByLabel('Choose node images').setInputFiles({ name: 'IMG_1.HEIC', mimeType: 'image/heic', buffer: Buffer.from('x') });
    await page.locator('.image-upload-notice').waitFor();
    assert.equal(await uncovered(page.getByRole('tab', { name: /^Notes/ })), true, 'A failed upload leaves the tabs reachable');
    await page.getByRole('button', { name: 'Dismiss upload', exact: true }).tap();
    await page.getByRole('button', { name: 'More idea actions', exact: true }).tap();
    await page.getByRole('button', { name: 'Delete idea', exact: true }).tap();
    await page.locator('.confirm-btn.danger').tap();
    const toast = page.locator('.turbo-toast');
    await toast.waitFor();
    assert.ok((await toast.boundingBox()).height <= 110, 'The message is not squeezed into a tall column');
    assert.equal(await page.locator('.shortcut-hint:visible').count(), 0, 'Keyboard shortcuts are left out');
    assert.deepEqual(page.problems, []);
  });

  await t.test('fields never make iOS zoom, and Lena leaves the landscape toolbar whole', async (t) => {
    const page = await open(t, 'iPhone 18 Pro Max landscape');
    await page.getByRole('button', { name: 'Lena, AI chat', exact: true }).tap();
    await page.locator('.lena-panel textarea').waitFor();
    assert.deepEqual(await smallFields(page), []);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#map-toolbar button')]
      .filter((button) => button.getClientRects().length && button.getBoundingClientRect().width < 39.5).length), 0);
    await page.locator('.lena-panel header button').last().tap();
    await page.getByRole('button', { name: 'Notes view', exact: true }).tap();
    await page.locator('.notes-workspace .cm-content').waitFor();
    await page.getByRole('button', { name: 'AI assistant', exact: true }).tap();
    await page.locator('.notes-ai-panel').waitFor();
    assert.deepEqual(await smallFields(page), []);
    assert.equal(await page.locator('.lena-launcher:visible').count(), 0, 'Lena does not cover the AI panel');
    assert.deepEqual(page.problems, []);
  });

  await t.test('a tablet keeps the desktop layout with controls a finger can hit', async (t) => {
    const page = await open(t, 'iPad mini landscape');
    assert.equal(await page.locator('.mobile-bottom-dock:visible').count(), 0);
    assert.deepEqual(await smallFields(page), []);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.turbo-header button, #map-toolbar button')]
      .filter((button) => button.getClientRects().length && button.getBoundingClientRect().height < 43.5)
      .map((button) => `${button.ariaLabel || button.innerText}: ${button.getBoundingClientRect().height}`)), []);
  });
});
