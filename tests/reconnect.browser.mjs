import { openProjectAction } from './helpers/projectActions.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { touchInput } from './helpers/input.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';
import { childrenEdges } from '../shared/hierarchy.mjs';

const require = createRequire(import.meta.url);

test('canvas branches reconnect and reparent with their hierarchy, retry, undo and mobile controls', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-reconnect-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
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
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { token } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'reconnect', password: 'test-password' }
  })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Reconnect branches', rootLabel: 'Hub' });
  const path = `/maps/${map.id}`;
  for (const [id, parentNodeId, x, y] of [
    ['branch', map.root_node_id, -350, 0], ['leaf', 'branch', -350, 200],
    ['parent', map.root_node_id, 350, 0], ['sibling', 'parent', 650, 0]
  ]) await api('POST', `${path}/nodes`, { id, parentNodeId, edgeId: `edge-${id}`, label: id.toUpperCase(),
    description: `Notes for ${id}`, x, y });
  // A cross-link between the future endpoints must not block reconnection or
  // accidentally become the parent connection.
  await api('POST', `${path}/edges`, { id: 'cross', source_node_id: 'branch', target_node_id: 'parent', kind: 'cross_link' });
  await context.addInitScript((token) => {
    localStorage.setItem('turbo_auth_token', token);
  }, token);
  const graph = () => api('GET', path);
  const waitGraph = async (predicate) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const value = await graph();
      if (predicate(value)) return value;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail('Persisted graph did not reach the expected state');
  };
  const parent = (value, id = 'branch') => value.edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === id)?.source_node_id || null;
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  const reconnect = () => card('branch').getByRole('button', { name: 'Reconnect branch', exact: true });
  const reparent = () => page.locator('[data-reparent-node-id="branch"]');
  const incomingEdge = async () => {
    const edge = (await graph()).edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch');
    return page.locator(`[data-edge-id="${edge.id}"]`);
  };
  const edgePoint = (edge) => edge.locator('.edge-hit-target').evaluate((element) => {
    for (const fraction of [0.65, 0.5, 0.35, 0.8, 0.2]) {
      const point = element.getPointAtLength(element.getTotalLength() * fraction);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(element.getScreenCTM());
      if (document.elementFromPoint(screen.x, screen.y) === element) return { x: screen.x, y: screen.y };
    }
    throw new Error('No unobstructed point on the edge');
  });
  const nodePoint = async (id) => {
    const bounds = await card(id).locator('.node-label-text').boundingBox();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  };
  const assertPreviewAt = async (point, targetPage = page) => {
    await targetPage.waitForFunction(({ x, y }) => {
      const path = document.querySelector('.edge-connecting-preview.hierarchy');
      if (!path) return false;
      const end = path.getPointAtLength(path.getTotalLength());
      const screen = new DOMPoint(end.x, end.y).matrixTransform(path.getScreenCTM());
      // MouseEvent coordinates can round fractional SVG positions to CSS pixels.
      return Math.hypot(screen.x - x, screen.y - y) < 2;
    }, point);
  };
  const viewport = page.locator('.mindmap-viewport');
  const undo = async () => { await viewport.focus(); await page.keyboard.press('Control+z'); };
  const redo = async () => { await viewport.focus(); await page.keyboard.press('Control+Shift+z'); };
  const saved = async () => {
    await page.waitForLoadState('networkidle');
  };
  const screenshot = async (target, name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await target.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `reconnect-${name}.png`) });
  };
  await page.goto('/');
  await card('branch').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
  const original = await graph();
  let detachedVersion;

  await t.test('edge reconnect grips stay hidden until their edge is hovered', async () => {
    await page.mouse.move(1400, 150);
    const grip = reparent();
    await page.waitForFunction(() => {
      const handle = document.querySelector('[data-reparent-node-id="branch"]');
      return handle && getComputedStyle(handle).visibility === 'hidden';
    });
    const point = await edgePoint(await incomingEdge());
    await page.mouse.move(point.x, point.y);
    await grip.waitFor();
    assert.equal(await grip.evaluate((element) => getComputedStyle(element).visibility), 'visible');
    await page.mouse.move(700, 10);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-reparent-node-id="branch"]')).visibility === 'hidden');
  });

  await t.test('selected ideas support keyboard reparenting without edge tab stops or mouse interference', async () => {
    await card(map.root_node_id).locator('.node-label-text').click();
    await page.mouse.move(1400, 150);
    for (const id of ['branch', 'leaf', 'parent', 'sibling']) {
      await card(id).hover();
      assert.equal(await page.locator('.node-reconnect-button').count(), 0, 'hovering attached nodes leaves all node cards free of floating branch buttons');
      assert.equal(await page.getByRole('button', { name: 'Reparent branch', exact: true }).count(), 0);
    }
    await page.mouse.move(1400, 150);
    await screenshot(page, 'no-floating-reparent-buttons');
    assert.equal(await page.locator('[data-reparent-edge-id][tabindex="0"]').count(), 0);
    await card('branch').locator('.node-label-text').click();
    await viewport.press('p');
    await page.locator('.edge-connecting-preview.hierarchy').waitFor({ state: 'attached' });
    const wire = await page.locator('.edge-connecting-preview').getAttribute('d');
    const point = { x: 620, y: 280 };
    await page.mouse.move(point.x, point.y);
    assert.equal(await page.locator('.edge-connecting-preview').getAttribute('d'), wire);
    await viewport.press('ArrowRight');
    await card(map.root_node_id).and(page.locator('.selected')).waitFor();
    await viewport.press('ArrowRight');
    await card('parent').and(page.locator('.selected')).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-node-id="parent"].reconnect-target'));
    assert.notEqual(await page.locator('.edge-connecting-preview').getAttribute('d'), wire);
    assert.match(await card('branch').getAttribute('class'), /reconnect-source/);
    await screenshot(page, 'live-preview');
    await viewport.press('Escape');
    assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
    assert.equal((await graph()).map.version, original.map.version);
  });

  await t.test('clicking an edge preserves selection and open details until a drag starts', async () => {
    await card('parent').getByRole('button', { name: 'Open node detail view', exact: true }).click();
    const point = await edgePoint(await incomingEdge());
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
    assert.match(await card('parent').getAttribute('class'), /selected/);
    assert.match(await card('parent').getAttribute('class'), /detail-open/);
    await page.mouse.up();
    await page.getByRole('group', { name: 'Connection actions', exact: true }).waitFor();
    assert.match(await card('parent').getAttribute('class'), /selected/);
    assert.match(await card('parent').getAttribute('class'), /detail-open/);
    await page.getByRole('button', { name: 'Close connection actions', exact: true }).click();
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  });

  await t.test('disconnect reveals the control; reconnect appends a solid parent and preserves branch content', async () => {
    assert.equal(await reconnect().count(), 0, 'attached nodes reparent through their edges');
    assert.equal(await card(map.root_node_id).getByRole('button', { name: 'Reconnect branch', exact: true }).count(), 0);
    const point = await edgePoint(await incomingEdge());
    await page.mouse.click(point.x, point.y);
    await page.getByRole('group', { name: 'Connection actions', exact: true }).waitFor();
    await page.mouse.click(point.x, point.y);
    await page.getByRole('group', { name: 'Connection actions', exact: true }).waitFor({ state: 'detached' });
    await page.mouse.click(point.x, point.y);
    await page.getByRole('button', { name: 'Disconnect branch', exact: true }).click();
    const detached = await waitGraph((value) => parent(value) === null);
    detachedVersion = detached.map.version;
    await screenshot(page, 'detached');
    await reconnect().click();
    await page.getByRole('button', { name: 'Cancel reconnect', exact: true }).waitFor();
    assert.equal(await page.locator('.edge-connecting-preview.hierarchy').count(), 1);
    await screenshot(page, 'choose-parent');
    await card('parent').locator('.node-label-text').click();
    const value = await waitGraph((value) => parent(value) === 'parent');
    assert.deepEqual(childrenEdges(value.edges, 'parent').map((edge) => edge.target_node_id), ['sibling', 'branch']);
    assert.equal(parent(value, 'leaf'), 'branch');
    assert.deepEqual(value.nodes, original.nodes, 'reconnection leaves all content and coordinates intact');
    assert.deepEqual(value.edges.find((edge) => edge.id === 'cross'), original.edges.find((edge) => edge.id === 'cross'));
    assert.equal(value.map.version, detachedVersion + 1, 'reconnect is one content revision');
    assert.equal(await reconnect().count(), 0);
    assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
    await saved();
    await undo();
    await waitGraph((value) => parent(value) === null);
    await reconnect().waitFor();
    await redo();
    await waitGraph((value) => parent(value) === 'parent');
    await saved();
    await card('branch').waitFor();
    await card('leaf').waitFor();
  });

  await t.test('self and descendants cannot be parents; cancel and keyboard reconnection create no siblings', async () => {
    await undo();
    await waitGraph((value) => parent(value) === null);
    await saved();
    const before = await graph();
    await reconnect().click();
    await card('branch').locator('.node-label-text').click();
    await card('leaf').locator('.node-label-text').click();
    assert.equal(await page.locator('.edge-connecting-preview').count(), 1, 'invalid targets keep parent selection open');
    assert.deepEqual((await graph()).edges, before.edges);
    const cancel = page.getByRole('button', { name: 'Cancel reconnect', exact: true });
    await cancel.focus();
    await cancel.press('Enter');
    assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
    await reconnect().focus();
    await reconnect().press('Enter');
    await viewport.press('Escape');
    assert.equal((await graph()).map.version, before.map.version, 'cancelling does not save content');
    await reconnect().focus();
    await reconnect().press('Enter');
    await viewport.press('ArrowRight');
    await card(map.root_node_id).and(page.locator('.selected')).waitFor();
    await viewport.press('Enter');
    const value = await waitGraph((value) => parent(value) === map.root_node_id);
    assert.equal(value.nodes.length, before.nodes.length);
    assert.equal(value.edges.filter((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch').length, 1);
    await saved();
  });

  await t.test('a failed reconnect keeps the intended branch and retries through the normal saving controls', async () => {
    await undo();
    await waitGraph((value) => parent(value) === null);
    await saved();
    const routePath = `**/api${path}/edges`;
    await page.route(routePath, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Injected failure' }) }));
    await reconnect().click();
    await card('parent').locator('.node-label-text').click();
    await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor();
    assert.equal(parent(await graph()), null);
    assert.equal(await reconnect().count(), 0, 'optimistic reconnection remains visible');
    await page.unroute(routePath);
    await retrySaving(page);
    await waitGraph((value) => parent(value) === 'parent');
    await saved();
  });

  await t.test('touch can reconnect a detached branch and reparent an attached branch', async () => {
    await undo();
    await waitGraph((value) => parent(value) === null);
    await saved();
    const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mobile.addInitScript((token) => {
      localStorage.setItem('turbo_auth_token', token);
    }, token);
    const phone = await mobile.newPage();
    phone.setDefaultTimeout(8_000);
    phone.on('pageerror', (error) => errors.push(error.message));
    const mobileCard = (id) => phone.locator(`[data-node-id="${id}"]`);
    const mobileReconnect = mobileCard('branch').getByRole('button', { name: 'Reconnect branch', exact: true });
    await phone.goto('/');
    await mobileReconnect.waitFor();
    // Phones open at a readable zoom, which leaves the far branch off screen.
    await phone.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    await screenshot(phone, 'mobile');
    await mobileReconnect.tap();
    await screenshot(phone, 'mobile-choose-parent');
    await phone.getByRole('button', { name: 'Cancel reconnect', exact: true }).tap();
    assert.equal(parent(await graph()), null);
    await mobileReconnect.tap();
    await mobileCard(map.root_node_id).locator('.node-label-text').tap();
    const value = await waitGraph((value) => parent(value) === map.root_node_id);
    assert.equal(parent(value, 'leaf'), 'branch');
    assert.deepEqual(value.nodes, original.nodes);
    assert.equal(await phone.locator('.node-reconnect-button').count(), 0, 'attached nodes have no floating branch buttons on touch screens');
    await phone.reload();
    await mobileCard('branch').waitFor();
    await phone.evaluate(() => document.fonts.ready);
    await phone.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
    assert.equal(await mobileReconnect.count(), 0);
    const touch = await touchInput(phone);
    const mobileIncoming = value.edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch');
    const grip = phone.locator(`[data-reparent-edge-id="${mobileIncoming.id}"] .edge-reparent-hit`);
    const gripBounds = await grip.boundingBox();
    const start = { x: gripBounds.x + gripBounds.width / 2, y: gripBounds.y + gripBounds.height / 2 };
    assert.equal(await grip.evaluate((element, point) => document.elementFromPoint(point.x, point.y) === element, start), true,
      'the visible grip is unobstructed');
    const targetBounds = await mobileCard('parent').locator('.node-label-text').boundingBox();
    const target = { x: targetBounds.x + targetBounds.width / 2, y: targetBounds.y + targetBounds.height / 2 };
    const beforeDrag = await graph();
    await touch('touchStart', [start]);
    assert.equal(await phone.locator('.edge-connecting-preview').count(), 0);
    await touch('touchMove', [target]);
    await assertPreviewAt(target, phone);
    await touch('touchCancel');
    // The browser can acknowledge a touch before the page has handled it.
    await phone.locator('.edge-connecting-preview').waitFor({ state: 'detached' });
    assert.equal((await graph()).map.version, beforeDrag.map.version);
    await touch('touchStart', [start]);
    await touch('touchMove', [target]);
    await assertPreviewAt(target, phone);
    await screenshot(phone, 'mobile-edge-drag');
    await touch('touchEnd');
    const touchMoved = await waitGraph((value) => parent(value) === 'parent');
    assert.deepEqual(touchMoved.nodes, beforeDrag.nodes);
    assert.equal(touchMoved.edges.length, beforeDrag.edges.length);
    assert.equal(await phone.locator('.edge-connecting-preview').count(), 0);
    // Both hierarchy and cross-link lines are canvas pan surfaces on touch.
    for (const kind of ['hierarchy', 'cross_link']) {
      await phone.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
      const edge = phone.locator(`[data-edge-kind="${kind}"]`).first();
      const panStart = await edgePoint(edge);
      const camera = await phone.locator('.mindmap-world').getAttribute('style');
      const version = (await graph()).map.version;
      const bounds = await mobileCard('parent').locator('.node-label-text').boundingBox();
      const panEnd = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      await touch('touchStart', [panStart]);
      await touch('touchMove', [panEnd]);
      await touch('touchEnd');
      await phone.waitForFunction((before) => document.querySelector('.mindmap-world').getAttribute('style') !== before, camera);
      assert.equal((await graph()).map.version, version);
      assert.equal(await phone.locator('.edge-connecting-preview').count(), 0);
    }
    await mobile.close();
  });

  await t.test('reload and restoring a detached version retain the reconnection control', async () => {
    await page.reload();
    await card('branch').waitFor();
    assert.equal(await reconnect().count(), 0);
    await openProjectAction(page, 'Version history');
    const dialog = page.getByRole('dialog', { name: 'Version history', exact: true });
    await dialog.getByRole('button', { name: `Select version ${detachedVersion}`, exact: true }).click();
    await dialog.getByRole('button', { name: `Restore version ${detachedVersion}`, exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await reconnect().waitFor();
    assert.equal(parent(await graph()), null);
    await reconnect().click();
    await card('parent').locator('.node-label-text').click();
    assert.equal(parent(await waitGraph((value) => parent(value) === 'parent'), 'leaf'), 'branch');
    await saved();
  });

  await t.test('attached branches reparent in one revision and preserve edge identity, sibling order, undo and reload', async () => {
    const before = await graph();
    const incoming = before.edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch');
    const point = await edgePoint(await incomingEdge());
    await page.mouse.move(point.x, point.y);
    await reparent().waitFor();
    await screenshot(page, 'reparent');
    assert.equal(await page.locator('[data-reparent-node-id="' + map.root_node_id + '"]').count(), 0);
    await reparent().press('Enter');
    await page.getByRole('button', { name: 'Cancel reparent', exact: true }).waitFor();
    await screenshot(page, 'reparent-choose-parent');
    await card(map.root_node_id).locator('.node-label-text').click();
    const value = await waitGraph((value) => parent(value) === map.root_node_id);
    const moved = value.edges.find((edge) => edge.id === incoming.id);
    assert.deepEqual(moved, { ...incoming, source_node_id: map.root_node_id, sort_order: 1 });
    assert.deepEqual(childrenEdges(value.edges, map.root_node_id).map((edge) => edge.target_node_id), ['parent', 'branch']);
    assert.deepEqual(childrenEdges(value.edges, 'parent').map((edge) => edge.target_node_id), ['sibling']);
    assert.deepEqual(value.edges.filter((edge) => edge.id !== incoming.id), before.edges.filter((edge) => edge.id !== incoming.id));
    assert.deepEqual(value.nodes, before.nodes, 'reparenting preserves all content and positions');
    assert.equal(value.map.version, before.map.version + 1);
    assert.equal(value.edges.filter((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch').length, 1);
    await saved();
    await undo();
    const restored = await waitGraph((value) => parent(value) === 'parent');
    assert.deepEqual(restored.edges, before.edges);
    await saved();
    await redo();
    await waitGraph((value) => parent(value) === map.root_node_id);
    await saved();
    await page.reload();
    await card('branch').waitFor();
    await card('leaf').waitFor();
    assert.equal(parent(await graph()), map.root_node_id);
  });

  await t.test('reparent rejects self, descendants and the current parent; keyboard selection and cancellation do not create siblings', async () => {
    const before = await graph();
    await card('branch').locator('.node-label-text').click();
    await reparent().press('Enter');
    for (const id of ['branch', 'leaf', map.root_node_id]) {
      assert.match(await card(id).getAttribute('class'), /reconnect-unavailable/);
      await card(id).locator('.node-label-text').click();
      assert.equal(await page.locator('.edge-connecting-preview.hierarchy').count(), 1);
    }
    assert.deepEqual((await graph()).edges, before.edges);
    const cancel = page.getByRole('button', { name: 'Cancel reparent', exact: true });
    await cancel.focus();
    await cancel.press('Enter');
    assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
    await card('branch').locator('.node-label-text').click();
    await reparent().focus();
    await reparent().press('Space');
    await viewport.press('Escape');
    assert.equal((await graph()).map.version, before.map.version);
    await reparent().focus();
    await reparent().press('Enter');
    await viewport.press('ArrowRight');
    await card(map.root_node_id).and(page.locator('.selected')).waitFor();
    await viewport.press('Enter');
    assert.equal(await page.locator('.edge-connecting-preview.hierarchy').count(), 1, 'current parent is a no-op');
    await viewport.press('ArrowRight');
    await card('parent').and(page.locator('.selected')).waitFor();
    await viewport.press('Enter');
    const value = await waitGraph((value) => parent(value) === 'parent');
    assert.equal(value.nodes.length, before.nodes.length);
    assert.equal(value.edges.filter((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch').length, 1);
    assert.deepEqual(childrenEdges(value.edges, 'parent').map((edge) => edge.target_node_id), ['sibling', 'branch']);
    await saved();
  });

  await t.test('failed reparenting retains the intended hierarchy and retries without duplicating the incoming edge', async () => {
    const before = await graph();
    const incoming = before.edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch');
    const routePath = `**/api${path}/edges`;
    await page.route(routePath, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Injected reparent failure' }) }));
    await card('branch').locator('.node-label-text').click();
    await reparent().press('Enter');
    await card(map.root_node_id).locator('.node-label-text').click();
    await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor();
    assert.deepEqual((await graph()).edges, before.edges);
    assert.equal(await page.locator(`[data-edge-id="${incoming.id}"][data-edge-kind="hierarchy"]`).count(), 1);
    await page.unroute(routePath);
    await retrySaving(page);
    const value = await waitGraph((value) => parent(value) === map.root_node_id);
    assert.equal(value.edges.find((edge) => edge.id === incoming.id).source_node_id, map.root_node_id);
    assert.equal(value.edges.length, before.edges.length);
    assert.deepEqual(value.nodes, before.nodes);
    await saved();
  });

  await t.test('grabbing the edge reparents on drop with a live preview, target highlight and undo', async () => {
    await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
    const before = await graph();
    const incoming = before.edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === 'branch');
    const edge = await incomingEdge();
    const start = await edgePoint(edge);
    await page.mouse.move(start.x, start.y);
    const grip = page.locator(`[data-reparent-edge-id="${incoming.id}"] .edge-reparent-grip`);
    await grip.waitFor();
    assert.equal(await grip.isVisible(), true);
    await page.mouse.down();
    const midpoint = { x: start.x + 70, y: start.y - 70 };
    await page.mouse.move(midpoint.x, midpoint.y, { steps: 4 });
    await assertPreviewAt(midpoint);
    assert.match(await edge.getAttribute('class'), /reparenting/);
    assert.deepEqual((await graph()).edges, before.edges, 'the old hierarchy is retained until drop');
    const target = await nodePoint('parent');
    await page.mouse.move(target.x, target.y, { steps: 5 });
    await assertPreviewAt(target);
    assert.match(await card('parent').getAttribute('class'), /reconnect-target/);
    await screenshot(page, 'edge-drag');
    await page.mouse.up();
    const value = await waitGraph((value) => parent(value) === 'parent');
    assert.equal(value.edges.find((edge) => edge.id === incoming.id).source_node_id, 'parent');
    assert.deepEqual(value.nodes, before.nodes);
    assert.deepEqual(value.edges.filter((edge) => edge.kind === 'cross_link'), before.edges.filter((edge) => edge.kind === 'cross_link'));
    assert.equal(parent(value, 'leaf'), 'branch');
    assert.equal(value.map.version, before.map.version + 1);
    assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
    assert.equal(await page.getByRole('group', { name: 'Connection actions', exact: true }).count(), 0);
    await saved();
    await undo();
    const restored = await waitGraph((value) => parent(value) === map.root_node_id);
    assert.deepEqual(restored.edges, before.edges);
    await saved();
  });

  await t.test('invalid drops and Escape restore the original edge without saves or node movement', async () => {
    await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
    const before = await graph();
    const camera = await page.locator('.mindmap-world').getAttribute('style');
    for (const targetId of ['branch', 'leaf', map.root_node_id, null, 'escape']) {
      const start = await edgePoint(await incomingEdge());
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      const target = targetId && targetId !== 'escape' ? await nodePoint(targetId) : { x: 1000, y: 240 };
      await page.mouse.move(target.x, target.y, { steps: 4 });
      await assertPreviewAt(target);
      if (targetId === 'escape') await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
      assert.equal(await page.locator('.edge-group.reparenting').count(), 0);
      assert.equal(await page.locator('.reconnect-target').count(), 0);
    }
    const after = await graph();
    assert.equal(after.map.version, before.map.version);
    assert.deepEqual(after.nodes, before.nodes);
    assert.deepEqual(after.edges, before.edges);
    assert.equal(await page.locator('.mindmap-world').getAttribute('style'), camera, 'dragging an edge does not pan the map');
  });

  await t.test('edge grips reparent in every routing style', async () => {
    for (const mode of ['metro', 'organic', 'bundled']) {
      await page.getByLabel('Edge routing mode').selectOption(mode);
      await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
      const edge = await incomingEdge();
      const id = await edge.getAttribute('data-edge-id');
      const distance = await page.locator(`[data-reparent-edge-id="${id}"]`).evaluate((handle, edgeId) => {
        const path = document.querySelector(`[data-edge-id="${edgeId}"] .edge-branch-path`);
        const length = path.getTotalLength();
        const expected = path.getPointAtLength(length - Math.min(160, length / 2));
        const actual = handle.transform.baseVal.getItem(0).matrix;
        return Math.hypot(actual.e - expected.x, actual.f - expected.y);
      }, id);
      assert.ok(distance < 1, `${mode} handle stays on its routed path (${distance}px)`);
      const pathPoint = await edgePoint(edge);
      await page.mouse.move(pathPoint.x, pathPoint.y);
      const handle = page.locator(`[data-reparent-edge-id="${id}"] .edge-reparent-hit`);
      await handle.waitFor();
      const bounds = await handle.boundingBox();
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.down();
      const target = await nodePoint('parent');
      await page.mouse.move(target.x, target.y, { steps: 4 });
      await assertPreviewAt(target);
      await page.mouse.up();
      await waitGraph((value) => parent(value) === 'parent');
      await saved();
      await undo();
      await waitGraph((value) => parent(value) === map.root_node_id);
      await saved();
    }
  });
  assert.deepEqual(errors, []);
});
