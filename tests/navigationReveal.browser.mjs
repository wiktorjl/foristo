import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { branchPreferenceKey } from '../src/utils/branchVisibility.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { openDetailTool } from './helpers/detailTools.mjs';
import { openProject, openProjectSwitcher } from './helpers/projectActions.mjs';

const require = createRequire(import.meta.url);

test('idea navigation reveals the minimum path without mutating map content', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-reveal-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const signup = await fetch(`${baseURL}/api/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'reveal-user', password: 'test-password' })
  });
  assert.equal(signup.status, 201);
  const { token, user } = await signup.json();
  const api = async (method, path, data) => {
    const response = await fetch(`${baseURL}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    });
    const result = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  };
  const { map: destination } = await api('POST', '/maps', { title: 'Destination', rootLabel: 'Destination hub' });
  for (const [id, parentNodeId, x, y] of [
    ['destination-a', destination.root_node_id, 300, 0], ['destination-target', 'destination-a', 3000, 0],
    ['destination-leaf', 'destination-target', 3300, 0], ['destination-b', destination.root_node_id, 300, 300],
    ['destination-side', 'destination-b', 600, 300]
  ]) await api('POST', `/maps/${destination.id}/nodes`, { id, label: id, parentNodeId, x, y });
  const { map: source } = await api('POST', '/maps', { title: 'Source', rootLabel: 'Source hub' });
  for (const [id, parentNodeId, x, y] of [
    ['a', source.root_node_id, 300, -200], ['c', 'a', 600, -200], ['target', 'c', 3000, -200],
    ['leaf', 'target', 3300, -200], ['b', source.root_node_id, 300, 200], ['side', 'b', 600, 200]
  ]) await api('POST', `/maps/${source.id}/nodes`, { id, label: id, parentNodeId, x, y });
  await api('POST', `/maps/${source.id}/edges`, { id: 'reference', source_node_id: 'a', target_node_id: 'target', kind: 'cross_link' });
  for (const id of ['b', 'target']) await api('PUT', `/maps/${source.id}/nodes/${id}`, { is_starred: true });
  const original = await api('GET', `/maps/${source.id}`);
  const destinationOriginal = await api('GET', `/maps/${destination.id}`);
  const card = (page, id) => page.locator(`[data-node-id="${id}"]`);
  const selected = (page, id) => card(page, id).and(page.locator('.selected')).waitFor();
  const preferences = (page, mapId = source.id) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]').sort(), branchPreferenceKey(user.id, mapId));
  const transform = (page) => page.locator('.mindmap-world').evaluate((element) => element.style.transform);
  const findResult = async (page, label, mapTitle = 'Source') => {
    await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    const finder = page.getByRole('dialog', { name: 'Find projects, ideas and notes' });
    const searched = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/search' && url.searchParams.get('q') === label;
    });
    await finder.getByRole('searchbox').fill(label);
    await searched;
    const result = finder.getByRole('button', { name: `Open idea ${label} in ${mapTitle}`, exact: true });
    await result.waitFor();
    return { finder, result };
  };
  const search = async (page, label, mapTitle = 'Source') => {
    const { finder, result } = await findResult(page, label, mapTitle);
    await result.click();
    await finder.waitFor({ state: 'detached' });
  };
  const inView = (page, id) => waitFor(async () => {
    const box = await card(page, id).boundingBox();
    const detail = await page.locator('.detail-drawer').count() ? await page.locator('.detail-drawer').boundingBox() : null;
    const { width, height } = page.viewportSize();
    return box && box.x >= 0 && box.x + box.width <= (detail?.x ?? width)
      && box.y >= 0 && box.y + box.height <= height;
  }, { message: `Navigation did not bring ${id} into view` });
  const open = async (subtest, collapsed = ['a', 'c', 'target', 'b'], options = {}) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, ...options });
    subtest.after(() => context.close());
    await context.addInitScript(({ token, sourceKey, destinationKey, collapsed, destinationCollapsed }) => {
      localStorage.setItem('turbo_auth_token', token);
      if (!localStorage.getItem(sourceKey)) localStorage.setItem(sourceKey, JSON.stringify(collapsed));
      if (!localStorage.getItem(destinationKey)) localStorage.setItem(destinationKey, JSON.stringify(destinationCollapsed));
    }, {
      token, sourceKey: branchPreferenceKey(user.id, source.id), destinationKey: branchPreferenceKey(user.id, destination.id),
      collapsed, destinationCollapsed: [destination.root_node_id, 'destination-a', 'destination-target', 'destination-b']
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const errors = [], writes = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url());
    });
    subtest.after(() => { assert.deepEqual(errors, []); assert.deepEqual(writes, [], 'browsing never mutates map content'); });
    await page.goto('/');
    await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).waitFor();
    const loaded = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/maps/${source.id}`);
    await openProject(page, 'Source');
    await loaded;
    await card(page, source.root_node_id).waitFor();
    return page;
  };

  await t.test('search, starred ideas and Last edited preserve target and unrelated disclosures', async (s) => {
    const page = await open(s);
    for (const action of [
      () => search(page, 'target'),
      async () => (await openProjectSwitcher(page)).getByRole('region', { name: 'Jump to' })
        .getByRole('button', { name: 'target', exact: true }).click(),
      async () => { await page.locator('.mindmap-viewport').focus(); await page.keyboard.press('l'); },
      async () => (await openProjectSwitcher(page)).getByRole('button', { name: /^Last edited: / }).click()
    ]) {
      if ((await preferences(page)).includes('a') === false) {
        await search(page, 'a');
        await card(page, 'a').locator('.node-branch-toggle').click();
        await card(page, 'target').waitFor({ state: 'detached' });
      }
      await action();
      await selected(page, 'target');
      await inView(page, 'target');
      assert.deepEqual(await preferences(page), ['b', 'target']);
      assert.equal(await card(page, 'leaf').count(), 0);
      await page.locator('.mindmap-viewport:focus').waitFor();
    }
    assert.equal(await card(page, 'target').getAttribute('aria-expanded') ?? 'false', 'false');
    assert.equal(await card(page, 'leaf').count(), 0);
  });

  await t.test('detail connections use the same reveal path', async (s) => {
    const page = await open(s, ['c', 'target', 'b']);
    await card(page, 'a').locator('.node-label-text').dblclick();
    const detail = page.locator('.detail-drawer');
    await detail.waitFor();
    await openDetailTool(detail, 'Connections');
    await detail.getByRole('button', { name: /CROSS-LINK (TO|FROM) target/ }).click();
    await selected(page, 'target');
    await inView(page, 'target');
    assert.deepEqual(await preferences(page), ['b', 'target']);
    await detail.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await selected(page, 'target');
    await inView(page, 'target');
  });

  await t.test('cross-project search validates and reveals the destination', async (s) => {
    const page = await open(s, ['c', 'target', 'b']);
    await search(page, 'destination-target', 'Destination');
    await selected(page, 'destination-target');
    await inView(page, 'destination-target');
    assert.deepEqual(await preferences(page, destination.id), ['destination-b', 'destination-target']);
    assert.equal(await card(page, 'destination-leaf').count(), 0);
    assert.deepEqual(await preferences(page), ['b', 'c', 'target']);
  });

  await t.test('deleted nodes and projects leave the current view intact', async (s) => {
    const { map: stale } = await api('POST', '/maps', { title: 'Stale project', rootLabel: 'Stale hub' });
    await api('POST', `/maps/${stale.id}/nodes`, { id: 'stale-idea', label: 'stale-idea', parentNodeId: stale.root_node_id });
    const page = await open(s, ['c', 'target', 'b']);
    await card(page, 'a').locator('.node-label-text').click();
    const camera = await transform(page);
    // The response was valid when rendered, but another device deletes its
    // destination before the user activates it.
    const ideaResult = await findResult(page, 'stale-idea', 'Stale project');
    await api('DELETE', `/maps/${stale.id}/nodes/stale-idea`);
    await ideaResult.result.click();
    await ideaResult.finder.waitFor({ state: 'detached' });
    await page.getByText('This idea is no longer available.', { exact: true }).waitFor();
    await selected(page, 'a');
    assert.equal(await transform(page), camera);
    const projectResult = await findResult(page, 'Stale hub', 'Stale project');
    await api('DELETE', `/maps/${stale.id}`);
    await projectResult.result.click();
    await projectResult.finder.waitFor({ state: 'detached' });
    await page.getByText('This project is no longer available.', { exact: true }).waitFor();
    await selected(page, 'a');
    assert.equal(await transform(page), camera);
  });

  await t.test('a stale result in the current project keeps a visible fallback selection', async (s) => {
    const { map } = await api('POST', '/maps', { title: 'Stale selection', rootLabel: 'Stale selection hub' });
    await api('POST', `/maps/${map.id}/nodes`, { id: 'removed-target', label: 'removed-target', parentNodeId: map.root_node_id, x: 30_000, y: 0 });
    const page = await open(s);
    await search(page, 'removed-target', 'Stale selection');
    await selected(page, 'removed-target');
    await inView(page, 'removed-target');
    const staleResult = await findResult(page, 'removed-target', 'Stale selection');
    await api('DELETE', `/maps/${map.id}/nodes/removed-target`);
    const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/maps/${map.id}`);
    // Keep the already-rendered result while the current graph refreshes.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await refreshed;
    await selected(page, map.root_node_id);
    await inView(page, map.root_node_id);
    await staleResult.result.click();
    await staleResult.finder.waitFor({ state: 'detached' });
    await page.getByText('This idea is no longer available.', { exact: true }).waitFor();
    await selected(page, map.root_node_id);
    await inView(page, map.root_node_id);
  });

  await t.test('later project switches and idea shortcuts supersede pending search responses', async (s) => {
    for (const switchProject of [true, false]) {
      const page = await open(s);
      let release, started;
      const held = new Promise((resolve) => { release = resolve; });
      const requested = new Promise((resolve) => { started = resolve; });
      s.after(() => release());
      await page.route(`**/api/maps/${destination.id}`, async (route) => {
        const response = await route.fetch();
        started();
        await held;
        await route.fulfill({ response });
      });
      await search(page, 'destination-target', 'Destination');
      await requested;
      if (switchProject) await openProject(page, 'Source');
      else await (await openProjectSwitcher(page)).getByRole('region', { name: 'Jump to' })
        .getByRole('button', { name: 'target', exact: true }).click();
      const expectedId = switchProject ? 'a' : 'target';
      await selected(page, expectedId);
      const camera = await transform(page);
      release();
      await page.waitForLoadState('networkidle');
      await selected(page, expectedId);
      assert.equal(await transform(page), camera);
      assert.equal(await card(page, 'destination-target').count(), 0);
    }
  });

  await t.test('arrow navigation skips collapsed ideas without expanding them', async (s) => {
    const page = await open(s, ['a', 'b']);
    await page.locator('.mindmap-viewport').focus();
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowRight']) {
      await page.keyboard.press(key);
      const id = await page.locator('.mindmap-node.selected').getAttribute('data-node-id');
      assert.ok([source.root_node_id, 'a', 'b'].includes(id), `selected visible idea after ${key}: ${id}`);
      assert.deepEqual(await preferences(page), ['a', 'b']);
    }
  });

  assert.deepEqual(await api('GET', `/maps/${source.id}`), original);
  assert.deepEqual(await api('GET', `/maps/${destination.id}`), destinationOriginal);
});
