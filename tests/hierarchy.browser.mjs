import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { childrenEdges } from '../shared/hierarchy.mjs';

const require = createRequire(import.meta.url);

test('ordered hierarchy, cross-links, branch movement and keyboard/mobile editing', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-hierarchy-browser-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  const { startServer } = require('../server/index.js');
  let server;
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await startServer();
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'hierarchy-browser', password: 'test-password' } });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Hierarchy project', rootLabel: 'Hub' });
  const root = map.root_node_id;
  for (const [id, parentNodeId, x, y] of [
    ['a', root, 320, -110], ['b', root, 320, 120], ['c', 'a', 640, -110],
    ['d', null, -320, -110], ['e', 'd', -640, -110]
  ]) await api('POST', `/maps/${map.id}/nodes`, { id, label: id.toUpperCase(), parentNodeId, edgeId: `parent-${id}`, x, y });
  await api('POST', `/maps/${map.id}/edges`, { id: 'cross-c-b', source_node_id: 'c', target_node_id: 'b', kind: 'cross_link' });
  await api('POST', `/maps/${map.id}/edges`, { id: 'cross-b-c', source_node_id: 'b', target_node_id: 'c', kind: 'cross_link' });
  const graph = () => api('GET', `/maps/${map.id}`);
  const waitGraph = async (predicate) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const current = await graph();
      if (predicate(current)) return current;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    assert.fail('Timed out waiting for the persisted graph');
  };
  await context.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
  await page.goto('/');
  const viewport = page.locator('.mindmap-viewport');
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  const select = async (id) => { await card(id).locator('.node-label-text').click(); await viewport.focus(); };
  const finishLabel = async (label) => {
    const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.fill(label);
    await input.press('Enter');
    const saved = await waitGraph((current) => current.nodes.some((node) => node.label === label));
    return saved.nodes.find((node) => node.label === label);
  };
  await card('a').waitFor();
  let sibling;

  await t.test('Tab creates a hierarchy child; Enter inserts a sibling after the selected branch with undo/redo', async () => {
    await select('a');
    await page.keyboard.press('Tab');
    const child = await finishLabel('Keyboard child');
    let current = await graph();
    assert.equal(current.edges.find((edge) => edge.target_node_id === child.id).kind, 'hierarchy');
    assert.deepEqual(childrenEdges(current.edges, 'a').map((edge) => edge.target_node_id), ['c', child.id]);
    await select('a');
    await page.keyboard.press('Enter');
    sibling = await finishLabel('Keyboard sibling');
    current = await graph();
    assert.deepEqual(childrenEdges(current.edges, root).map((edge) => edge.target_node_id), ['a', sibling.id, 'b']);
    await viewport.focus();
    await page.keyboard.press('Control+z');
    current = await waitGraph((current) => !current.nodes.some((node) => node.id === sibling.id));
    assert.deepEqual(childrenEdges(current.edges, root).map((edge) => edge.target_node_id), ['a', 'b']);
    await page.keyboard.press('Control+Shift+z');
    current = await waitGraph((current) => current.nodes.some((node) => node.id === sibling.id));
    assert.deepEqual(childrenEdges(current.edges, root).map((edge) => edge.target_node_id), ['a', sibling.id, 'b']);
    await page.reload();
    await card(sibling.id).waitFor();
    // Card mounting can precede the automatic load fit. Set the final camera
    // before the next check captures coordinates for raw mouse dragging.
    await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
    assert.deepEqual(childrenEdges((await graph()).edges, root).map((edge) => edge.target_node_id), ['a', sibling.id, 'b']);
  });

  await t.test('drag moves hierarchy descendants only, Shift moves one node, and undo restores positions', async () => {
    const before = await graph();
    const aBefore = before.nodes.find((node) => node.id === 'a');
    const drag = async (id, shift = false) => {
      const bounds = await card(id).locator('.node-label-text').boundingBox();
      if (shift) await page.keyboard.down('Shift');
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width / 2 + 45, bounds.y + bounds.height / 2 + 60, { steps: 5 });
      await page.mouse.up();
      if (shift) await page.keyboard.up('Shift');
    };
    await drag('a');
    let moved = await waitGraph((current) => current.nodes.find((node) => node.id === 'a').x !== aBefore.x);
    const aMoved = moved.nodes.find((node) => node.id === 'a');
    const dx = aMoved.x - aBefore.x;
    const dy = aMoved.y - aBefore.y;
    for (const id of ['c', ...before.nodes.filter((node) => node.label === 'Keyboard child').map((node) => node.id)]) {
      const old = before.nodes.find((node) => node.id === id);
      const next = moved.nodes.find((node) => node.id === id);
      assert.ok(Math.abs(next.x - old.x - dx) < 0.01 && Math.abs(next.y - old.y - dy) < 0.01);
    }
    for (const id of ['b', 'd', 'e']) {
      const old = before.nodes.find((node) => node.id === id);
      const next = moved.nodes.find((node) => node.id === id);
      assert.deepEqual([next.x, next.y], [old.x, old.y]);
    }
    await viewport.focus();
    await page.keyboard.press('Control+z');
    await waitGraph((current) => current.nodes.find((node) => node.id === 'a').x === aBefore.x);
    await drag('a', true);
    moved = await waitGraph((current) => current.nodes.find((node) => node.id === 'a').x !== aBefore.x);
    assert.deepEqual(moved.nodes.filter((node) => node.id === 'c').map((node) => [node.x, node.y]), before.nodes.filter((node) => node.id === 'c').map((node) => [node.x, node.y]));
  });

  await t.test('cross-links are visibly distinct and details label hierarchy and cross-links separately', async () => {
    assert.equal(await page.locator('[data-edge-kind="cross_link"] .cross-link:not(.edge-arrow)').count(), 2);
    await card('c').getByRole('button', { name: 'Open node detail view', exact: true }).click();
    const details = page.getByRole('complementary', { name: 'Node Detail View', exact: true });
    await details.getByRole('tab', { name: /^Links/ }).click();
    assert.equal(await details.locator('#detail-connections-panel').isVisible(), true);
    assert.equal(await details.locator('.connected-node-chip.parent').count(), 1);
    assert.equal(await details.getByText(/^CROSS-LINK (TO|FROM)$/).count(), 2);
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  });

  await t.test('connection handles create cross-links and undo/redo preserve their kind', async () => {
    await card('d').hover();
    await card('d').getByRole('button', { name: 'Cross-link', exact: true }).click();
    await card('b').locator('.node-label-text').click();
    let current = await waitGraph((current) => current.edges.some((edge) => edge.source_node_id === 'd' && edge.target_node_id === 'b'));
    const cross = current.edges.find((edge) => edge.source_node_id === 'd' && edge.target_node_id === 'b');
    assert.equal(cross.kind, 'cross_link');
    assert.equal(current.edges.find((edge) => edge.id === 'parent-b').kind, 'hierarchy');
    await viewport.focus();
    await page.keyboard.press('Control+z');
    await waitGraph((current) => !current.edges.some((edge) => edge.id === cross.id));
    await page.keyboard.press('Control+Shift+z');
    current = await waitGraph((current) => current.edges.some((edge) => edge.id === cross.id));
    assert.deepEqual(current.edges.find((edge) => edge.id === cross.id), cross);
  });

  await t.test('removing and undoing a hierarchy edge preserves its sibling index and cross-links', async () => {
    const before = await graph();
    const edge = before.edges.find((edge) => edge.target_node_id === sibling.id && edge.kind === 'hierarchy');
    await page.locator(`[data-edge-id="${edge.id}"] .edge-hit-target`).dispatchEvent('click');
    await page.getByRole('button', { name: 'Disconnect branch', exact: true }).click();
    await waitGraph((current) => !current.edges.some((item) => item.id === edge.id));
    await viewport.focus();
    await page.keyboard.press('Control+z');
    const restored = await waitGraph((current) => current.edges.some((item) => item.id === edge.id));
    assert.deepEqual(restored.edges, before.edges);
    assert.deepEqual(childrenEdges(restored.edges, root).map((edge) => edge.target_node_id), ['a', sibling.id, 'b']);
  });

  await t.test('keyboard connection selection and cancellation preserve hierarchy parents', async () => {
    await select('d');
    await page.keyboard.press('ArrowLeft');
    await card('e').and(page.locator('.selected')).waitFor();
    await page.keyboard.press('ArrowRight');
    await card('d').and(page.locator('.selected')).waitFor();
    const handle = card('d').getByRole('button', { name: 'Cross-link', exact: true });
    await handle.focus();
    await handle.press('Enter');
    await page.locator('.edge-connecting-preview').waitFor({ state: 'attached' });
    await page.keyboard.press('ArrowRight');
    await card(root).and(page.locator('.selected')).waitFor();
    assert.equal(await viewport.evaluate((element) => element === document.activeElement), true);
    assert.equal(await page.locator('.edge-connecting-preview').count(), 1, 'connection mode survives arrow navigation');
    await page.keyboard.press('Enter');
    const current = await waitGraph((current) => current.edges.some((edge) => edge.source_node_id === 'd' && edge.target_node_id === root));
    assert.equal(current.edges.find((edge) => edge.source_node_id === 'd' && edge.target_node_id === root).kind, 'cross_link');
    assert.equal(current.edges.some((edge) => edge.kind === 'hierarchy' && edge.target_node_id === root), false);
    await card('d').hover();
    await handle.focus();
    await handle.press('Enter');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.edge-connecting-preview').count(), 0);
    assert.equal((await graph()).nodes.length, current.nodes.length);
  });

  await t.test('disconnected ideas stay discoverable and mobile sibling/child actions retain the forest', async () => {
    const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mobile.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
    const mobilePage = await mobile.newPage();
    mobilePage.setDefaultTimeout(10_000);
    await mobilePage.goto('/');
    await mobilePage.locator('[data-node-id="d"]').waitFor();
    await mobilePage.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    const finder = mobilePage.getByRole('dialog');
    await finder.getByRole('searchbox').fill('D');
    await finder.getByRole('button', { name: 'Open idea D in Hierarchy project', exact: true }).click();
    await mobilePage.locator('[data-node-id="d"].selected').waitFor();
    await mobilePage.getByRole('button', { name: 'Sibling', exact: true }).last().tap();
    const input = mobilePage.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.fill('Disconnected sibling');
    await input.press('Enter');
    let current = await waitGraph((current) => current.nodes.some((node) => node.label === 'Disconnected sibling'));
    const isolated = current.nodes.find((node) => node.label === 'Disconnected sibling');
    assert.equal(current.edges.some((edge) => edge.kind === 'hierarchy' && edge.target_node_id === isolated.id), false);
    await mobilePage.getByRole('button', { name: 'Add child', exact: true }).tap();
    await input.fill('Mobile child');
    await input.press('Enter');
    current = await waitGraph((current) => current.nodes.some((node) => node.label === 'Mobile child'));
    const child = current.nodes.find((node) => node.label === 'Mobile child');
    assert.equal(current.edges.find((edge) => edge.target_node_id === child.id).source_node_id, isolated.id);
    assert.equal(current.edges.find((edge) => edge.target_node_id === child.id).kind, 'hierarchy');
    await mobilePage.reload();
    await mobilePage.locator(`[data-node-id="${child.id}"]`).waitFor();
    await mobile.close();
  });
  assert.deepEqual(errors, []);
});
