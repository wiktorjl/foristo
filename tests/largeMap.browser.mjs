import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { dragOutside, releaseOutside, sendTouch } from './helpers/input.mjs';
import { largeMapFixture, seedLargeMap } from './fixtures/largeMap.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);

test('large maps retain editors, focus, navigation, complete branch drags and crossing connections while culling', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-culling-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server, browser, db;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    db?.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const { createDatabase, databasePath } = require('../server/db.js');
  db = createDatabase(databasePath());
  server = await require('../server/index.js').startServer({ db });
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'culling', password: 'test-password' } });
  const { token, user } = await signup.json();
  db.prepare('DELETE FROM maps WHERE user_id = ?').run(user.id);
  const fixture = largeMapFixture(1000);
  const left = fixture.nodes.at(-3), right = fixture.nodes.at(-2);
  Object.assign(left, { x: -6000, y: 120 });
  Object.assign(right, { x: 6000, y: 120 });
  fixture.edges.push({ id: 'viewport-crossing', map_id: fixture.id, source_node_id: left.id, target_node_id: right.id, kind: 'cross_link', sort_order: null });
  seedLargeMap(db, user.id, fixture);
  await context.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  const viewport = page.getByRole('region', { name: 'Mind map canvas', exact: true });
  const painted = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const center = async () => {
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.hud-zoom-readout')?.textContent === '100%');
    await painted();
  };
  const getNode = (id) => db.prepare('SELECT * FROM nodes WHERE id = ?').get(id);
  const child = fixture.nodes[1];
  await page.goto('/');
  await card(fixture.rootId).waitFor();
  await painted();
  // Deliberately populate an overview-sized buffer before zooming into root.
  await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
  await painted();
  await center();
  assert.ok(await page.locator('[data-node-id]').count() < 100, 'Only nearby cards are mounted');
  assert.equal(await page.locator('[data-minimap-node-id]').count(), 1000, 'The overview still contains the entire visible graph');
  assert.deepEqual(await page.locator('.minimap-camera-layer').boundingBox(), await page.locator('.minimap-svg').boundingBox(),
    'The camera overlay and graph use identical SVG geometry, including letterboxing');
  const originalVersion = db.prepare('SELECT version FROM maps WHERE id = ?').get(fixture.id).version;

  await t.test('all routing styles retain wires crossing the viewport with both endpoints culled', async () => {
    for (const mode of ['metro', 'organic', 'bundled']) {
      await page.getByLabel('Edge routing mode').selectOption(mode);
      assert.equal(await card(left.id).count(), 0);
      assert.equal(await card(right.id).count(), 0);
      await page.locator('[data-edge-id="viewport-crossing"]').waitFor();
    }
    const branch = page.locator(`[data-edge-id="${fixture.id}-tree-1"] .edge-branch-path`);
    const geometry = await branch.getAttribute('d');
    await card(child.id).locator('.node-label-text').click();
    assert.match(await branch.getAttribute('class'), /highlighted/);
    assert.equal(await branch.getAttribute('d'), geometry, 'Selection highlights reuse the existing geometry');
    await center();
  });

  await t.test('focused controls and an inline editor survive wheel zoom outside the viewport', async () => {
    const star = card(child.id).getByRole('button', { name: 'Star node', exact: true });
    await star.focus();
    await star.evaluate((element) => { element.dataset.retained = 'focused'; });
    const zoomAway = async () => {
      await page.mouse.move(350, 160);
      await page.mouse.wheel(0, -1800);
      await page.waitForFunction(() => document.querySelector('.hud-zoom-readout')?.textContent === '240%');
      await painted();
    };
    await zoomAway();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.retained), 'focused');
    assert.ok((await card(child.id).boundingBox()).x > 1440, 'Focused card is beyond the right edge');
    await center();
    await card(child.id).locator('.node-label-text').click();
    await viewport.focus();
    await page.keyboard.press('e');
    const input = page.locator('.node-inline-input');
    await input.fill('Pinned editor');
    await input.evaluate((element) => { element.dataset.retained = 'editor'; });
    await zoomAway();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.retained), 'editor');
    assert.equal(await input.inputValue(), 'Pinned editor');
    await input.press('Enter');
    await waitFor(() => getNode(child.id).label === 'Pinned editor');
    await center();
  });

  await t.test('branch dragging moves offscreen descendants, saves, undoes and redoes', async () => {
    const before = getNode(child.id), deepBefore = getNode(fixture.deepId), otherBefore = getNode(left.id);
    assert.equal(await card(fixture.deepId).count(), 0, 'Deep descendant starts unmounted');
    const label = await card(child.id).locator('.node-label-text').boundingBox();
    // Whole pixels: Firefox and WebKit drop the fractions Chromium keeps.
    const x = Math.round(label.x + label.width / 2), y = Math.round(label.y + label.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 60, { steps: 4 });
    await page.mouse.up();
    await waitFor(() => getNode(child.id).x === before.x + 80 && getNode(fixture.deepId).x === deepBefore.x + 80);
    assert.equal(getNode(fixture.deepId).y, deepBefore.y + 60);
    assert.deepEqual(getNode(left.id), otherBefore, 'A cross-link never moves a different branch');
    await page.getByRole('button', { name: 'Undo action', exact: true }).click();
    await waitFor(() => getNode(child.id).x === before.x && getNode(fixture.deepId).x === deepBefore.x);
    await page.getByRole('button', { name: 'Redo action', exact: true }).click();
    await waitFor(() => getNode(child.id).x === before.x + 80 && getNode(fixture.deepId).x === deepBefore.x + 80);

    // Shift moves only the grabbed idea, even though its descendants are culled.
    const moved = getNode(child.id), deepMoved = getNode(fixture.deepId);
    const nextLabel = await card(child.id).locator('.node-label-text').boundingBox();
    await page.keyboard.down('Shift');
    await page.mouse.move(nextLabel.x + 30, nextLabel.y + 8);
    await page.mouse.down();
    await page.mouse.move(nextLabel.x + 70, nextLabel.y + 38, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await waitFor(() => getNode(child.id).x === moved.x + 40);
    assert.equal(getNode(fixture.deepId).x, deepMoved.x);
    assert.equal(getNode(fixture.deepId).y, deepMoved.y);

    const beforeOutside = getNode(child.id);
    const outsideLabel = await card(child.id).locator('.node-label-text').boundingBox();
    await page.keyboard.down('Shift');
    await page.mouse.move(outsideLabel.x + 30, outsideLabel.y + 8);
    await page.mouse.down();
    await dragOutside(page, outsideLabel.x + 1830, outsideLabel.y + 8);
    assert.equal(await card(child.id).count(), 1, 'The grabbed card remains mounted outside the viewport');
    await releaseOutside(page, outsideLabel.x + 1830, outsideLabel.y + 8);
    await page.keyboard.up('Shift');
    await waitFor(() => getNode(child.id).x === beforeOutside.x + 1800);
    await page.getByRole('button', { name: 'Undo action', exact: true }).click();
    await waitFor(() => getNode(child.id).x === beforeOutside.x);
  });

  await t.test('keyboard navigation and search reveal culled and collapsed targets', async () => {
    await center();
    await viewport.focus();
    // The next hierarchy sibling is far beyond this viewport in the fixture.
    await page.keyboard.press('ArrowRight');
    const selected = page.locator('.mindmap-node.selected');
    await selected.waitFor();
    assert.notEqual(await selected.getAttribute('data-node-id'), fixture.rootId);
    assert.ok(await selected.isVisible());
    await center();
    await card(fixture.rootId).locator('.node-branch-toggle').click();
    await card(fixture.deepId).waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill(`Idea ${fixture.deepCount}`);
    await page.getByRole('button', { name: `Open idea Idea ${fixture.deepCount} in Large map 1000`, exact: true }).click();
    await card(fixture.deepId).waitFor();
    assert.ok((await card(fixture.deepId).getAttribute('class')).includes('selected'));
    const bounds = await card(fixture.deepId).boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x < 1440 && bounds.y >= 0 && bounds.y < 1000);
    assert.equal(await viewport.locator('[role="status"]').textContent(), `Idea ${fixture.deepCount}`);
    assert.ok(await page.locator('[data-node-id]').count() < 1000);
  });

  await t.test('resize and mobile touch pan/pinch update culling without content writes', async () => {
    const versionBefore = db.prepare('SELECT version FROM maps WHERE id = ?').get(fixture.id).version;
    await page.setViewportSize({ width: 390, height: 844 });
    await center();
    assert.equal(await page.locator('[data-minimap-node-id]').count(), 0, 'Hidden mobile minimap is not mounted');
    const transformBefore = await page.locator('.mindmap-world').getAttribute('style');
    const drag = async (from, to) => {
      await sendTouch(viewport, 'touchstart', from);
      await sendTouch(viewport, 'touchmove', to);
      await sendTouch(viewport, 'touchend', []);
    };
    await drag([{ x: 100, y: 250 }], [{ x: -700, y: 250 }]);
    await painted();
    assert.notEqual(await page.locator('.mindmap-world').getAttribute('style'), transformBefore);
    await card(fixture.nodes[2].id).waitFor();
    await drag([{ x: 100, y: 350 }, { x: 200, y: 350 }], [{ x: 50, y: 350 }, { x: 250, y: 350 }]);
    await page.waitForFunction(() => document.querySelector('.hud-zoom-readout')?.textContent === '200%');
    assert.equal(db.prepare('SELECT version FROM maps WHERE id = ?').get(fixture.id).version, versionBefore);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-minimap-node-id]').first().waitFor();
  });
  assert.ok(db.prepare('SELECT version FROM maps WHERE id = ?').get(fixture.id).version > originalVersion, 'Editor changes participate in normal saving');
  assert.deepEqual(errors, []);
});
