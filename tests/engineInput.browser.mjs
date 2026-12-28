import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openProjectExport } from './helpers/projectActions.mjs';

const require = createRequire(import.meta.url);

// Input that arrives differently in Safari and Firefox than in Chrome. Playwright
// cannot produce it, so the page gets the events those browsers send.
test('pinches, input methods and clicks work the way each browser reports them', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-engine-input-'));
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
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'engine-input', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const { map } = await (await context.request.post('/api/maps', { headers, data: { title: 'Input' } })).json();
  await context.request.post(`/api/maps/${map.id}/nodes`, { headers, data: { label: 'Idea', parentNodeId: map.root_node_id, x: 320, y: 0 } });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const viewport = page.getByRole('region', { name: 'Mind map canvas', exact: true });
  const root = page.locator(`[data-node-id="${map.root_node_id}"]`);
  await root.waitFor();
  const camera = () => page.locator('.mindmap-world').evaluate((element) => {
    const { a: zoom, e: x, f: y } = new DOMMatrix(element.style.transform);
    return { zoom, x, y };
  });
  // Sends events at a point of the canvas and returns the zoom factor. That point must stay in place.
  const zoomBy = async (events) => {
    const before = await camera();
    const canceled = await viewport.evaluate((element, events) => events.map(([type, values]) => {
      const { left, top } = element.getBoundingClientRect();
      const at = { clientX: left + 500, clientY: top + 300 };
      const event = type === 'wheel' ? new WheelEvent(type, { bubbles: true, cancelable: true, ...at, ...values })
        : Object.defineProperties(new Event(type, { bubbles: true, cancelable: true }),
          Object.fromEntries(Object.entries({ ...at, ...values }).map(([key, value]) => [key, { value }])));
      element.dispatchEvent(event);
      return event.defaultPrevented;
    }), events);
    assert.ok(canceled.every(Boolean), 'the page itself must not zoom');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const after = await camera();
    assert.ok(Math.abs((500 - before.x) / before.zoom - (500 - after.x) / after.zoom) < 1);
    assert.ok(Math.abs((300 - before.y) / before.zoom - (300 - after.y) / after.zoom) < 1);
    return after.zoom / before.zoom;
  };

  await t.test('a trackpad pinch zooms the map, not the page', async () => {
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.hud-zoom-readout').textContent === '100%');
    // Safari on a Mac: gesture events with the scale since the pinch began.
    const safari = await zoomBy([['gesturestart', { scale: 1 }], ['gesturechange', { scale: 1.2 }], ['gesturechange', { scale: 1.5 }], ['gestureend', { scale: 1.5 }]]);
    assert.ok(Math.abs(safari - 1.5) < 0.01, `Safari pinch zoomed by ${safari}`);
    const back = await zoomBy([['gesturestart', { scale: 1 }], ['gesturechange', { scale: 0.5 }], ['gestureend', { scale: 0.5 }]]);
    assert.ok(Math.abs(back - 0.5) < 0.01, `a second pinch starts from its own scale, not ${back}`);
    // Chrome and Firefox: Ctrl with wheel steps that add up to 100 x ln(scale).
    const wheel = await zoomBy(Array.from({ length: 20 }, () => ['wheel', { ctrlKey: true, deltaY: -5 * Math.log(1.5) }]));
    assert.ok(wheel > 1.4 && wheel < 1.6, `Chrome pinch zoomed by ${wheel}`);
    // One notch of a real wheel with Ctrl held is no wild jump.
    const notch = await zoomBy([['wheel', { ctrlKey: true, deltaY: 120 }]]);
    assert.ok(Math.abs(notch - await zoomBy([['wheel', { deltaY: 120 }]])) < 0.01, `Ctrl with a wheel zoomed by ${notch}`);
  });

  await t.test('an Enter that picks a word in an input method does not finish the title', async () => {
    await root.locator('.node-label-text').click();
    await viewport.focus();
    await page.keyboard.press('e');
    const editor = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await editor.fill('東京');
    // Safari ends the composition first, then sends its Enter with key code 229.
    const enter = (keyCode) => editor.evaluate((element, keyCode) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(event, 'keyCode', { value: keyCode });
      element.dispatchEvent(event);
    }, keyCode);
    await enter(229);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await editor.inputValue(), '東京');
    await enter(13);
    await editor.waitFor({ state: 'detached' });
    assert.equal(await root.locator('.node-label-text').textContent(), '東京');
  });

  await t.test('focusing something off screen moves the camera and nothing else', async () => {
    await context.request.post(`/api/maps/${map.id}/nodes`, { headers, data: { label: 'Far away', parentNodeId: map.root_node_id, x: 3000, y: 900 } });
    await page.reload();
    await root.waitFor();
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    const home = await root.boundingBox();
    await page.getByRole('button', { name: 'Zoom out', exact: true }).focus();
    const { x } = await camera();
    await page.keyboard.press('Shift+Tab'); // Back into the map, onto the last idea's controls.
    await page.waitForFunction((x) => new DOMMatrix(document.querySelector('.mindmap-world').style.transform).e < x - 500, x);
    assert.deepEqual(await viewport.evaluate((element) => [element.scrollLeft, element.scrollTop]), [0, 0]);
    const focused = await page.evaluate(() => document.activeElement.getBoundingClientRect().toJSON());
    assert.ok(focused.left >= 0 && focused.right <= 1440 && focused.top >= 0 && focused.bottom <= 1000, 'the focused control is on screen');
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    assert.deepEqual(await root.boundingBox(), home);
  });

  await t.test('menus survive clicks that Safari gives no focus', async () => {
    // Safari on a Mac never focuses a clicked button; the nearest focusable
    // element around it gets the focus, or none does.
    await page.evaluate(() => {
      window.addEventListener('mousedown', (event) => {
        if (!event.target.closest('button')) return;
        event.preventDefault();
        const around = event.target.closest('button').parentElement.closest('[tabindex]');
        if (around) around.focus({ preventScroll: true }); else document.activeElement.blur();
      });
    });
    for (const [trigger, dialog, action] of [['Branch visibility', 'Branch visibility controls', 'Collapse all'], ['Arrange map', 'Map layout', 'Balanced tree']]) {
      const button = page.getByRole('button', { name: trigger, exact: true });
      const popover = page.getByRole('dialog', { name: dialog, exact: true });
      await button.click();
      await popover.waitFor();
      await popover.locator('strong').click();
      assert.equal(await popover.isVisible(), true, 'a click on the heading keeps it open');
      await button.click();
      await popover.waitFor({ state: 'detached' });
      await button.click();
      await popover.getByRole('button', { name: action, exact: true }).click();
      await page.keyboard.press('Escape');
      await popover.waitFor({ state: 'detached' });
    }
    // The first popover's button did its work.
    await root.getByRole('button', { name: /^Expand / }).waitFor();

    await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    const finder = page.getByRole('dialog', { name: 'Find projects, ideas and notes', exact: true });
    const actions = finder.getByRole('button', { name: 'Project actions for Input', exact: true });
    const remove = finder.getByRole('button', { name: 'Delete project Input', exact: true });
    await actions.click();
    await remove.waitFor();
    await actions.click();
    await remove.waitFor({ state: 'detached' });
    await actions.click();
    await remove.click();
    const confirmation = page.getByRole('dialog', { name: 'Delete “Input”?', exact: true });
    await confirmation.getByRole('button', { name: 'Keep project', exact: true }).click();
    await confirmation.waitFor({ state: 'detached' });
  });

  await t.test('an exported file stays readable while Safari asks whether to allow downloads', async () => {
    await page.evaluate(() => {
      const revoke = URL.revokeObjectURL.bind(URL);
      window.revokedUrls = [];
      URL.revokeObjectURL = (url) => { window.revokedUrls.push(url); revoke(url); };
    });
    await openProjectExport(page);
    const download = page.waitForEvent('download');
    await page.getByRole('dialog', { name: 'Export project', exact: true }).getByRole('button', { name: 'Download OPML', exact: true }).click();
    await download;
    await page.waitForTimeout(2_000);
    assert.deepEqual(await page.evaluate(() => window.revokedUrls), []);
  });
  assert.deepEqual(errors, []);
});
