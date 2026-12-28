import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openProject } from './helpers/projectActions.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);

test('fit, scoped layout, minimap and retry respect collapsed branches on desktop and mobile', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-visible-layout-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server;
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'layout', password: 'test-password' } });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map: other } = await api('POST', '/maps', { title: 'Other project', rootLabel: 'Other root' });
  const { map } = await api('POST', '/maps', { title: 'Visible layouts', rootLabel: 'Root' });
  for (const [id, parentNodeId, x, y] of [
    ['a', map.root_node_id, 600, 220], ['b', map.root_node_id, -500, -220],
    ['hidden', 'a', 30_000, 550], ['deep', 'hidden', 31_000, 600]
  ]) await api('POST', `/maps/${map.id}/nodes`, { id, label: id, parentNodeId, x, y, edgeId: `parent-${id}` });
  await api('POST', `/maps/${map.id}/edges`, { id: 'cross-hidden', source_node_id: 'b', target_node_id: 'hidden', kind: 'cross_link' });
  const graph = () => api('GET', `/maps/${map.id}`);
  const positions = (data) => data.nodes.map(({ id, x, y }) => ({ id, x, y })).sort((a, b) => a.id.localeCompare(b.id));
  const initial = await graph();
  const versionsBefore = await api('GET', `/maps/${map.id}/versions`);
  await context.addInitScript((token) => { localStorage.setItem('turbo_auth_token', token); }, token);
  await page.goto('/');
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  const viewport = page.locator('.mindmap-viewport');
  await card('hidden').waitFor();
  // The far-away child should no longer influence fit once its branch closes.
  await page.getByRole('button', { name: 'Branch visibility', exact: true }).click();
  const branches = page.getByRole('dialog', { name: 'Branch visibility controls', exact: true });
  await branches.getByLabel('Show hierarchy levels').selectOption('2');
  await branches.press('Escape');
  await card('hidden').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
  const zoom = Number((await page.getByRole('button', { name: 'Fit map to overview', exact: true }).innerText()).replace('%', ''));
  assert.ok(zoom > 40, `visible-only fit should zoom in, got ${zoom}%`);
  assert.equal(await page.locator('[data-minimap-node-id="hidden"]').count(), 0);
  assert.match(await page.locator('[data-minimap-node-id="a"]').getAttribute('aria-label'), /2 hidden ideas/);
  assert.equal(await page.locator('[data-minimap-node-id="a"] .minimap-hidden-count').textContent(), '+2');
  for (const style of ['metro', 'organic', 'bundled']) {
    await page.getByLabel('Edge routing mode').selectOption(style);
    assert.equal(await page.locator('[data-edge-id="cross-hidden"]').count(), 0);
    assert.equal(await page.locator('[data-edge-id="parent-hidden"]').count(), 0);
  }
  assert.deepEqual(positions(await graph()), positions(initial));
  assert.deepEqual(await api('GET', `/maps/${map.id}/versions`), versionsBefore);

  const openLayout = async () => {
    await page.getByRole('button', { name: 'Arrange map', exact: true }).filter({ visible: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Map layout', exact: true });
    await dialog.waitFor();
    return dialog;
  };
  const waitPositions = async (expected) => {
    await assert.doesNotReject(async () => {
      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline) {
        const data = await graph();
        if (expected(data)) return;
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      assert.fail('Timed out waiting for positions');
    });
  };
  let dialog = await openLayout();
  assert.equal(await dialog.getByLabel('Layout scope').inputValue(), 'current');
  await dialog.getByRole('button', { name: 'Balanced tree', exact: true }).click();
  await waitPositions((data) => data.nodes.find((node) => node.id === 'a').x !== 600);
  const currentLayout = await graph();
  const at = (data, id) => data.nodes.find((node) => node.id === id);
  for (const id of ['hidden', 'deep']) {
    assert.equal(at(currentLayout, id).x - at(initial, id).x, at(currentLayout, 'a').x - at(initial, 'a').x);
    assert.equal(at(currentLayout, id).y - at(initial, id).y, at(currentLayout, 'a').y - at(initial, 'a').y);
  }
  assert.deepEqual(await api('GET', `/maps/${map.id}/versions`), versionsBefore, 'layout saves positions outside content history');
  await page.getByRole('button', { name: 'Undo action', exact: true }).click();
  await waitPositions((data) => JSON.stringify(positions(data)) === JSON.stringify(positions(initial)));
  await page.getByRole('button', { name: 'Redo action', exact: true }).click();
  await waitPositions((data) => JSON.stringify(positions(data)) === JSON.stringify(positions(currentLayout)));

  // Tidy one branch on demand without moving its root or another branch,
  // even when the selected branch's children are currently collapsed.
  await card('a').locator('.node-label-text').click();
  dialog = await openLayout();
  await dialog.getByLabel('Layout scope').selectOption('branch');
  await dialog.getByRole('button', { name: 'Balanced tree', exact: true }).click();
  await waitPositions((data) => Math.abs(at(data, 'hidden').x) < 2000);
  const branchLayout = await graph();
  for (const id of ['a', 'b', map.root_node_id]) {
    assert.deepEqual([at(branchLayout, id).x, at(branchLayout, id).y], [at(currentLayout, id).x, at(currentLayout, id).y], 'The branch anchor and other branches keep their positions');
  }
  await page.getByRole('button', { name: 'Undo action', exact: true }).click();
  await waitPositions((data) => JSON.stringify(positions(data)) === JSON.stringify(positions(currentLayout)));

  // Failed layout saves survive switching projects. Undo and retry save the
  // latest intended positions rather than replaying the failed layout.
  await page.route('**/nodes-batch', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Unavailable' }) }));
  dialog = await openLayout();
  await dialog.getByLabel('Layout scope').selectOption('whole');
  await dialog.getByRole('button', { name: 'Radial', exact: true }).click();
  await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Undo action', exact: true }).click();
  await openProject(page, 'Other project');
  await card(other.root_node_id).waitFor();
  await openProject(page, 'Visible layouts');
  await card('a').waitFor();
  assert.ok((await card('a').getAttribute('style')).includes(`translate3d(${at(currentLayout, 'a').x}px, ${at(currentLayout, 'a').y}px`), 'pending undo positions survive authoritative refresh');
  await page.unroute('**/nodes-batch');
  await retrySaving(page);
  await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor({ state: 'detached' });
  await waitPositions((data) => JSON.stringify(positions(data)) === JSON.stringify(positions(currentLayout)));

  dialog = await openLayout();
  await dialog.getByLabel('Layout scope').selectOption('whole');
  await dialog.getByRole('button', { name: 'Balanced tree', exact: true }).click();
  await waitPositions((data) => Math.abs(at(data, 'hidden').x) < 2000);

  // A graph response started before a successful position save must not rewind
  // the UI after that save has cleared its pending state.
  let releaseSnapshot;
  let snapshotCaptured;
  const heldSnapshot = new Promise((resolve) => { releaseSnapshot = resolve; });
  const capturedSnapshot = new Promise((resolve) => { snapshotCaptured = resolve; });
  let held = false;
  await page.route(`**/api/maps/${map.id}`, async (route) => {
    if (route.request().method() !== 'GET' || held) return route.continue();
    held = true;
    const response = await route.fetch();
    const body = await response.text();
    snapshotCaptured();
    await heldSnapshot;
    await route.fulfill({ response, body });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await capturedSnapshot;
  dialog = await openLayout();
  await dialog.getByLabel('Layout scope').selectOption('current');
  await dialog.getByRole('button', { name: 'Radial', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Applied Radial Cluster Layout' }).waitFor();
  const latestLayout = await graph();
  const responseReleased = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/maps/${map.id}` && response.request().method() === 'GET');
  releaseSnapshot();
  await responseReleased;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const expectedA = at(latestLayout, 'a');
  assert.ok((await card('a').getAttribute('style')).includes(`translate3d(${expectedA.x}px, ${expectedA.y}px`), 'old graph response cannot rewind a saved layout');
  await page.unroute(`**/api/maps/${map.id}`);

  // Saving another node must not resend a stale cached position for an idea
  // moved in a different tab.
  await api('PUT', `/maps/${map.id}/nodes-batch`, { nodes: [{ id: 'a', x: 4242, y: 2424 }] });
  const bBeforeDrag = at(await graph(), 'b');
  const bLabel = await card('b').locator('.node-label-text').boundingBox();
  const positionRequest = page.waitForRequest((request) => request.url().endsWith('/nodes-batch'));
  await page.keyboard.down('Shift');
  await page.mouse.move(bLabel.x + bLabel.width / 2, bLabel.y + bLabel.height / 2);
  await page.mouse.down();
  await page.mouse.move(bLabel.x + bLabel.width / 2 + 65, bLabel.y + bLabel.height / 2 + 35, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const sentPositions = (await positionRequest).postDataJSON().nodes;
  assert.deepEqual(sentPositions.map((node) => node.id), ['b'], 'position writes contain only locally dirty ideas');
  await waitPositions((data) => at(data, 'b').x !== bBeforeDrag.x);
  assert.equal(at(await graph(), 'a').x, 4242, 'dragging B preserves another tab’s position for A');

  await page.reload();
  await card('a').waitFor();
  await card('hidden').waitFor({ state: 'detached' });

  await page.setViewportSize({ width: 390, height: 844 });
  dialog = await openLayout();
  assert.ok(await dialog.getByLabel('Layout scope').isVisible());
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0, 'mobile layout controls fit the viewport');
  await dialog.getByLabel('Layout scope').selectOption('current');
  await dialog.getByRole('button', { name: 'Radial', exact: true }).click();
  await viewport.focus();
  await page.keyboard.press('f');
  assert.deepEqual(errors, []);
});
