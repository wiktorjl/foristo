import { openProject, openProjectAction } from './helpers/projectActions.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { branchPreferenceKey } from '../src/utils/branchVisibility.mjs';

const require = createRequire(import.meta.url);

test('branch visibility controls preserve hierarchy, account preferences, editing and touch access', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-branches-'));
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
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'branches', password: 'test-password' } });
  const { token, user } = await signup.json();
  const api = async (method, path, data, auth = token) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${auth}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map: secondMap } = await api('POST', '/maps', { title: 'Second project', rootLabel: 'Second root' });
  await api('POST', `/maps/${secondMap.id}/nodes`, { id: 'second-child', label: 'Second child', parentNodeId: secondMap.root_node_id, x: 300, y: 0 });
  const { map } = await api('POST', '/maps', { title: 'Branches', rootLabel: 'Hub' });
  const root = map.root_node_id;
  for (const [id, parentNodeId, x, y] of [
    ['a', root, 260, -110], ['b', root, 260, 130], ['c', 'a', 520, -110],
    ['leaf', 'c', 780, -110], ['other', null, -260, 0], ['other-child', 'other', -520, 0]
  ]) await api('POST', `/maps/${map.id}/nodes`, { id, label: id.toUpperCase(), parentNodeId, x, y, edgeId: `parent-${id}` });
  await api('POST', `/maps/${map.id}/edges`, { id: 'cross-b-leaf', source_node_id: 'b', target_node_id: 'leaf', kind: 'cross_link' });
  await api('POST', `/maps/${map.id}/edges`, { id: 'cross-leaf-other', source_node_id: 'leaf', target_node_id: 'other', kind: 'cross_link' });
  const graph = () => api('GET', `/maps/${map.id}`);
  const before = await graph();
  const versionsBefore = await api('GET', `/maps/${map.id}/versions`);
  const mutations = [];
  page.on('request', (request) => { if (request.url().includes('/api/') && request.method() !== 'GET') mutations.push(request.url()); });
  await context.addInitScript((token) => {
    if (!localStorage.getItem('turbo_auth_token')) localStorage.setItem('turbo_auth_token', token);
  }, token);
  await page.goto('/');
  const viewport = page.locator('.mindmap-viewport');
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  const select = async (id) => { await card(id).locator('.node-label-text').click(); await viewport.focus(); };
  const toggle = (id) => card(id).locator('.node-branch-toggle');
  const selected = async (id) => card(id).and(page.locator('.selected')).waitFor();
  const hidden = async (id) => card(id).waitFor({ state: 'detached' });
  const controls = page.getByRole('dialog', { name: 'Branch visibility controls', exact: true });
  const openControls = async () => {
    await page.getByRole('button', { name: 'Branch visibility', exact: true }).click();
    await controls.waitFor();
  };
  const closeControls = async () => { await controls.press('Escape'); await controls.waitFor({ state: 'detached' }); };
  const waitGraph = async (predicate) => {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const current = await graph();
      if (predicate(current)) return current;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    assert.fail('Timed out waiting for saved graph');
  };
  await card('leaf').waitFor();

  await t.test('mouse and keyboard collapse preserve nested state and move selection to the nearest visible ancestor', async () => {
    await select('leaf');
    await toggle('c').click();
    await hidden('leaf');
    await selected('c');
    assert.equal(await toggle('c').getAttribute('aria-expanded'), 'false');
    assert.match(await toggle('c').getAttribute('aria-label'), /1 hidden/);
    assert.equal(await page.locator('[data-edge-id="cross-b-leaf"]').count(), 0);
    await toggle('a').click();
    await hidden('c');
    await selected('a');
    assert.equal(await toggle('a').innerText(), '2');
    await card('b').waitFor();
    await card('other-child').waitFor();
    await viewport.focus();
    await page.keyboard.press('c');
    await card('c').waitFor();
    await hidden('leaf');
    await select('a');
    for (const direction of ['ArrowRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft']) {
      await page.keyboard.press(direction);
      assert.notEqual(await page.locator('.mindmap-node.selected').getAttribute('data-node-id'), 'leaf');
    }
    await toggle('a').focus();
    await toggle('a').press('Enter');
    await hidden('c');
    await toggle('a').press('Space');
    await card('c').waitFor();
    await hidden('leaf');
  });

  await t.test('all and depth controls apply across the forest without changing content, versions or undo', async () => {
    await openControls();
    const levels = controls.getByLabel('Show hierarchy levels');
    assert.equal(await levels.evaluate((element) => element === document.activeElement), true);
    await levels.selectOption('2');
    await hidden('c');
    await card('a').waitFor();
    await card('other-child').waitFor();
    await levels.selectOption('1');
    await hidden('a');
    await hidden('other-child');
    assert.equal(await page.locator('.mindmap-node').count(), 2);
    await levels.selectOption('3');
    await card('c').waitFor();
    await hidden('leaf');
    await controls.getByRole('button', { name: 'Expand all', exact: true }).click();
    await card('leaf').waitFor();
    await controls.getByRole('button', { name: 'Collapse all', exact: true }).click();
    await hidden('a');
    await hidden('other-child');
    await controls.getByRole('button', { name: 'Expand all', exact: true }).click();
    await card('leaf').waitFor();
    await closeControls();
    assert.equal(await page.getByRole('button', { name: 'Branch visibility', exact: true }).evaluate((element) => element === document.activeElement), true);
    await openControls();
    await controls.getByRole('button', { name: 'Expand all', exact: true }).focus();
    await page.keyboard.press('Tab');
    await controls.waitFor({ state: 'detached' });
    assert.deepEqual((await graph()).nodes, before.nodes);
    assert.deepEqual((await graph()).edges, before.edges);
    assert.equal((await graph()).map.version, before.map.version);
    assert.deepEqual(await api('GET', `/maps/${map.id}/versions`), versionsBefore);
    assert.deepEqual(mutations, [], 'view controls never send content mutations');
    assert.equal(await page.getByRole('button', { name: 'Undo action', exact: true }).isDisabled(), true);
  });

  await t.test('preferences survive reload and map and account switches', async () => {
    await toggle('c').click();
    await toggle('a').click();
    await hidden('c');
    await page.reload();
    await card('a').waitFor();
    await hidden('c');
    assert.equal(await toggle('a').innerText(), '2');
    await openProject(page, 'Second project');
    await card('second-child').waitFor();
    await toggle(secondMap.root_node_id).click();
    await hidden('second-child');
    await openProject(page, 'Branches');
    await card('a').waitFor();
    await hidden('c');
    await toggle('a').click();
    await card('c').waitFor();
    await hidden('leaf');
    await openProject(page, 'Second project');
    await card(secondMap.root_node_id).waitFor();
    await hidden('second-child');
    await openProject(page, 'Branches');
    await card('c').waitFor();
    const secondSignup = await context.request.post('/api/auth/signup', { data: { username: 'branches-other', password: 'test-password' } });
    const secondAccount = await secondSignup.json();
    const { map: otherMap } = await api('POST', '/maps', { title: 'Other account', rootLabel: 'Other hub' }, secondAccount.token);
    await api('POST', `/maps/${otherMap.id}/nodes`, { label: 'Other idea', parentNodeId: otherMap.root_node_id, x: 300, y: 0 }, secondAccount.token);
    await page.evaluate((token) => localStorage.setItem('turbo_auth_token', token), secondAccount.token);
    await page.reload();
    await card(otherMap.root_node_id).waitFor();
    assert.equal(await page.locator('.mindmap-node').count(), 2);
    assert.deepEqual(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), branchPreferenceKey(user.id, map.id)), ['c']);
    await page.evaluate((token) => localStorage.setItem('turbo_auth_token', token), token);
    await page.reload();
    await card('c').waitFor();
    await hidden('leaf');
  });

  await t.test('adding a child to a collapsed branch reveals the editor and preserves nested preferences through undo/redo', async () => {
    await toggle('a').click();
    await select('a');
    await page.keyboard.press('Tab');
    const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.waitFor();
    assert.equal(await input.evaluate((element) => element === document.activeElement), true);
    await input.fill('Visible new child');
    await input.press('Enter');
    const saved = await waitGraph((current) => current.nodes.some((node) => node.label === 'Visible new child'));
    const child = saved.nodes.find((node) => node.label === 'Visible new child');
    await card(child.id).waitFor();
    await hidden('leaf');
    await viewport.focus();
    await page.keyboard.press('Control+z');
    await hidden(child.id);
    await waitGraph((current) => !current.nodes.some((node) => node.id === child.id));
    await page.keyboard.press('Control+Shift+z');
    await card(child.id).waitFor();
    await waitGraph((current) => current.nodes.some((node) => node.id === child.id));
    await hidden('leaf');
  });

  await t.test('restoring a content version retains per-account branch preferences and nested state', async () => {
    await toggle('a').click();
    await hidden('c');
    await openProjectAction(page, 'Version history');
    const history = page.getByRole('dialog', { name: 'Version history', exact: true });
    await history.getByRole('button', { name: `Select version ${before.map.version}`, exact: true }).click();
    await history.getByRole('button', { name: `Restore version ${before.map.version}`, exact: true }).click();
    await history.waitFor({ state: 'detached' });
    await card('a').waitFor();
    await hidden('c');
    assert.equal(await toggle('a').innerText(), '2');
    assert.equal((await graph()).nodes.some((node) => node.label === 'Visible new child'), false);
    await toggle('a').click();
    await card('c').waitFor();
    await hidden('leaf');
    await page.reload();
    await card('c').waitFor();
    await hidden('leaf');
  });

  await t.test('touch disclosure and level controls stay usable in a narrow mobile viewport', async () => {
    const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mobile.addInitScript((token) => {
      localStorage.setItem('turbo_auth_token', token);
    }, token);
    const mobilePage = await mobile.newPage();
    mobilePage.on('pageerror', (error) => errors.push(error.message));
    await mobilePage.goto('/');
    await mobilePage.locator('[data-node-id="a"]').waitFor();
    // Center the selected branch before testing physical touch hit targets.
    await mobilePage.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).tap();
    await mobilePage.getByRole('dialog').getByRole('searchbox').fill('A');
    await mobilePage.getByRole('button', { name: 'Open idea A in Branches', exact: true }).tap();
    const branch = mobilePage.locator('[data-node-id="a"] .node-branch-toggle');
    const bounds = await branch.boundingBox();
    assert.ok(bounds.height >= 40 && bounds.width >= 40, 'touch target remains usable at navigation zoom');
    await branch.tap();
    await mobilePage.locator('[data-node-id="c"]').waitFor({ state: 'detached' });
    await mobilePage.getByRole('button', { name: 'Add child', exact: true }).tap();
    const input = mobilePage.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.waitFor();
    await input.press('Escape');
    await mobilePage.getByRole('button', { name: 'Branch visibility', exact: true }).tap();
    const dialog = mobilePage.getByRole('dialog', { name: 'Branch visibility controls', exact: true });
    const panel = await dialog.boundingBox();
    assert.ok(panel.x >= 0 && panel.x + panel.width <= 390, 'branch controls fit the viewport');
    await dialog.getByLabel('Show hierarchy levels').selectOption('1');
    await mobilePage.locator('[data-node-id="a"]').waitFor({ state: 'detached' });
    await dialog.getByRole('button', { name: 'Expand all', exact: true }).tap();
    await mobilePage.locator('[data-node-id="leaf"]').waitFor();
    for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await mobilePage.setViewportSize(size);
      const bounds = await dialog.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= size.width && bounds.y >= 0 && bounds.y + bounds.height <= size.height,
        `Branch controls must fit ${size.width}x${size.height}: ${JSON.stringify(bounds)}`);
    }
    await mobilePage.setViewportSize({ width: 390, height: 844 });
    if (process.env.TURBO_SCREENSHOT_DIR) {
      mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
      await mobilePage.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, 'branch-visibility-mobile.png') });
    }
    await mobile.close();
  });
  assert.deepEqual(errors, []);
});
