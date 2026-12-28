import { openProjectAction } from './helpers/projectActions.mjs';
import { detailNotesEditor, fillDetailNotes, getDetailNotesValue } from './helpers/detailTools.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openNotesIn } from './helpers/noteViews.mjs';

const require = createRequire(import.meta.url);

test('version history saves pending edits and restores graph content with current positions', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-history-browser-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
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
  const signup = await context.request.post('/api/auth/signup', {
    data: { username: 'history-browser-test', password: 'test-password' }
  });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, headers, data });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Versioned project', rootLabel: 'Project hub' });
  const created = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Original idea', description: 'Original notes', detail_view_mode: 'raw',
    x: 320, y: 60, parentNodeId: map.root_node_id
  });
  const nodeId = created.node.id;
  const targetVersion = created.map.version;
  const originalGraph = await api('GET', `/maps/${map.id}`);
  await api('PUT', `/maps/${map.id}/nodes-batch`, { nodes: [{ id: nodeId, x: 470, y: 170 }] });
  await api('DELETE', `/maps/${map.id}/edges/${originalGraph.edges[0].id}`);
  await api('PUT', `/maps/${map.id}/nodes/${nodeId}`, { label: 'Current idea', description: 'Current notes' });
  const beforePending = await api('GET', `/maps/${map.id}`);
  await openNotesIn(context, { newNoteView: 'live', noteView: 'live' });
  await context.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
  await page.goto('/');
  await page.locator(`[data-node-id="${nodeId}"]`).waitFor();
  const trigger = page.getByRole('button', { name: 'Projects', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Version history', exact: true });
  const clickHistory = async () => {
    await openProjectAction(page, 'Version history');
  };
  const openHistory = async () => {
    await clickHistory();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).waitFor();
  };
  let pendingHead;

  await t.test('opening history drains pending writes before fetching history and updates the toolbar version', async () => {
    await page.locator(`[data-node-id="${nodeId}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await detailNotesEditor(page).waitFor();
    let releaseWrite;
    let writeSeen;
    const release = new Promise((resolve) => { releaseWrite = resolve; });
    const seen = new Promise((resolve) => { writeSeen = resolve; });
    let historyRequests = 0;
    const observeHistory = (request) => { if (request.url().includes(`/maps/${map.id}/versions`)) historyRequests += 1; };
    page.on('request', observeHistory);
    const nodeRoute = `**/api/maps/${map.id}/nodes/${nodeId}`;
    await page.route(nodeRoute, async (route) => {
      if (route.request().method() === 'PUT' && route.request().postDataJSON()?.description === 'Pending notes') {
        writeSeen();
        await release;
      }
      await route.continue();
    });
    try {
      await fillDetailNotes(page, 'Pending notes');
      await clickHistory();
      await dialog.waitFor();
      await seen;
      assert.equal(historyRequests, 0, 'history is not read while an edit is still saving');
      assert.equal((await api('GET', `/maps/${map.id}`)).nodes.find((node) => node.id === nodeId).description, 'Current notes');
      releaseWrite();
      await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).waitFor();
      pendingHead = await api('GET', `/maps/${map.id}`);
      assert.equal(pendingHead.nodes.find((node) => node.id === nodeId).description, 'Pending notes');
      assert.equal(pendingHead.map.version, beforePending.map.version + 1);
      assert.match(await dialog.innerText(), new RegExp(`Current: v${pendingHead.map.version}`));
    } finally {
      releaseWrite();
      await page.unroute(nodeRoute);
      page.off('request', observeHistory);
    }
  });

  await t.test('selection requires restore confirmation; cancel traps and returns focus', async () => {
    const select = dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true });
    await select.click();
    assert.equal(await select.getAttribute('aria-pressed'), 'true');
    assert.match(await dialog.innerText(), new RegExp(`Restore the whole project to version ${targetVersion}\\? This creates a new version`));
    assert.match(await dialog.innerText(), /Node positions and later history are kept/);
    assert.equal((await api('GET', `/maps/${map.id}`)).map.version, pendingHead.map.version);
    await dialog.getByRole('button', { name: 'Close version history', exact: true }).focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await dialog.evaluate((element) => element.contains(document.activeElement)), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByRole('button', { name: 'Close version history', exact: true }).evaluate((element) => element === document.activeElement), true);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
    assert.equal((await api('GET', `/maps/${map.id}`)).map.version, pendingHead.map.version);
  });

  await t.test('failed restore remains reviewable; retry restores node content and connections at current positions', async () => {
    await openHistory();
    await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).click();
    const rollbackRoute = `**/api/maps/${map.id}/rollback`;
    await page.route(rollbackRoute, (route) => route.fulfill({
      status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Test restore failure' })
    }));
    await dialog.getByRole('button', { name: `Restore version ${targetVersion}`, exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /Test restore failure/);
    assert.equal((await api('GET', `/maps/${map.id}`)).map.version, pendingHead.map.version);
    await page.unroute(rollbackRoute);
    await dialog.getByRole('button', { name: `Restore version ${targetVersion}`, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const restored = await api('GET', `/maps/${map.id}`);
    assert.equal(restored.map.version, pendingHead.map.version + 1);
    const node = restored.nodes.find((node) => node.id === nodeId);
    assert.equal(node.label, 'Original idea');
    assert.equal(node.description, 'Original notes');
    assert.deepEqual([node.x, node.y], [470, 170]);
    assert.deepEqual(restored.edges, originalGraph.edges);
    assert.equal(await page.locator(`[data-node-id="${nodeId}"] .node-label-text`).innerText(), 'Original idea');
    assert.equal(await page.locator('.edge-group').count(), originalGraph.edges.length);
    const nodePosition = await page.locator(`[data-node-id="${nodeId}"]`).evaluate((element) => ({ left: element.style.left, top: element.style.top, transform: element.style.transform }));
    assert.match(JSON.stringify(nodePosition), /470/);
    assert.match(JSON.stringify(nodePosition), /170/);
    await trigger.click();
    assert.match(await page.locator('#project-switcher').innerText(), new RegExp(`v${restored.map.version}`));
    await page.keyboard.press('Escape');
    await page.locator(`[data-node-id="${nodeId}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await detailNotesEditor(page).waitFor();
    assert.equal(await getDetailNotesValue(page), 'Original notes');
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await openHistory();
    await dialog.getByRole('button', { name: `Select version ${pendingHead.map.version}`, exact: true }).waitFor();
    assert.match(await dialog.innerText(), new RegExp(`v${targetVersion}`));
    await dialog.getByRole('button', { name: 'Close version history', exact: true }).click();
  });

  await t.test('history fetch failures expose a working reload', async () => {
    const versionsRoute = `**/api/maps/${map.id}/versions`;
    await page.route(versionsRoute, (route) => route.fulfill({
      status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Test history failure' })
    }));
    await clickHistory();
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /Test history failure/);
    await page.unroute(versionsRoute);
    await dialog.getByRole('button', { name: 'Reload history', exact: true }).click();
    await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
  });

  await t.test('history waits for a pending edge deletion outside the node save queue', async () => {
    let releaseDelete;
    let deleteSeen;
    const release = new Promise((resolve) => { releaseDelete = resolve; });
    const seen = new Promise((resolve) => { deleteSeen = resolve; });
    let historyRequests = 0;
    const observeHistory = (request) => { if (request.url().includes(`/maps/${map.id}/versions`)) historyRequests += 1; };
    const edgeRoute = `**/api/maps/${map.id}/edges/${originalGraph.edges[0].id}`;
    page.on('request', observeHistory);
    await page.route(edgeRoute, async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteSeen();
        await release;
      }
      await route.continue();
    });
    try {
      await page.locator('.edge-hit-target').dispatchEvent('click');
      await page.getByRole('button', { name: 'Disconnect branch', exact: true }).click();
      await seen;
      await clickHistory();
      await dialog.waitFor();
      assert.equal(historyRequests, 0, 'history waits for the pending edge mutation');
      assert.equal((await api('GET', `/maps/${map.id}`)).edges.length, 1);
      releaseDelete();
      await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).waitFor();
      assert.equal((await api('GET', `/maps/${map.id}`)).edges.length, 0);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    } finally {
      releaseDelete();
      await page.unroute(edgeRoute);
      page.off('request', observeHistory);
    }
  });

  await t.test('history fits 390px dark and 375px light screens', async () => {
    for (const [width, theme] of [[390, 'dark'], [375, 'light']]) {
      await page.setViewportSize({ width, height: 740 });
      await page.evaluate((theme) => {
        localStorage.setItem('turbo_theme', theme);
      }, theme);
      await page.reload();
      await page.getByRole('button', { name: 'Settings and account', exact: true }).waitFor();
      await openHistory();
      await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).click();
      const bounds = await dialog.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, `${theme} dialog fits width`);
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 740, `${theme} dialog fits height`);
      const overflows = await dialog.evaluate((element) => [...element.querySelectorAll('*')].filter((child) => {
        const style = getComputedStyle(child);
        return child.clientWidth > 0 && style.overflowX === 'visible' && child.scrollWidth > child.clientWidth + 1;
      }).map((child) => child.className));
      assert.deepEqual(overflows, [], `${theme} content does not overflow`);
      const restoreBounds = await dialog.getByRole('button', { name: `Restore version ${targetVersion}`, exact: true }).boundingBox();
      assert.ok(restoreBounds.y >= 0 && restoreBounds.y + restoreBounds.height <= 740, `${theme} restore action is visible`);
      assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), theme);
      if (theme === 'light') await page.screenshot({ path: '/tmp/turbo-version-history.png' });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }
  });

  await t.test('pagination and stale restore responses require reloading the displayed history head', async () => {
    for (let index = 0; index < 52; index += 1) {
      await api('PUT', `/maps/${map.id}/nodes/${nodeId}`, { description: `History pagination revision ${index}` });
    }
    const openedHead = (await api('GET', `/maps/${map.id}`)).map.version;
    await clickHistory();
    await dialog.getByRole('button', { name: `Select version ${openedHead - 1}`, exact: true }).waitFor();
    await dialog.getByRole('button', { name: `Select version ${openedHead - 1}`, exact: true }).click();
    const changed = await api('PUT', `/maps/${map.id}/nodes/${nodeId}`, { description: 'A change made in another tab' });
    await dialog.getByRole('button', { name: 'Load older versions', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /This project changed\. Reload history before restoring\./);
    assert.match(await dialog.innerText(), new RegExp(`Current: v${openedHead}\\b`));
    assert.equal(await dialog.getByRole('button', { name: `Restore version ${openedHead - 1}`, exact: true }).isDisabled(), true);
    await dialog.getByRole('button', { name: `Select version ${openedHead - 2}`, exact: true }).click();
    assert.equal(await dialog.getByRole('button', { name: 'Reload history', exact: true }).isVisible(), true);
    assert.match(await dialog.getByRole('alert').innerText(), /This project changed/);
    assert.equal(await dialog.getByRole('button', { name: `Restore version ${openedHead - 2}`, exact: true }).isDisabled(), true);
    await dialog.getByRole('button', { name: 'Reload history', exact: true }).click();
    await dialog.getByRole('button', { name: `Version ${changed.map.version}, current`, exact: true }).waitFor();
    await dialog.getByRole('button', { name: `Select version ${openedHead}`, exact: true }).click();
    assert.equal(await dialog.getByRole('button', { name: `Restore version ${openedHead}`, exact: true }).isEnabled(), true);

    const changedAgain = await api('PUT', `/maps/${map.id}/nodes/${nodeId}`, { description: 'Another simultaneous change' });
    await dialog.getByRole('button', { name: `Restore version ${openedHead}`, exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await dialog.getByRole('button', { name: `Restore version ${openedHead}`, exact: true }).isDisabled(), true);
    assert.equal((await api('GET', `/maps/${map.id}`)).map.version, changedAgain.map.version);
    await dialog.getByRole('button', { name: 'Reload history', exact: true }).click();
    await dialog.getByRole('button', { name: `Version ${changedAgain.map.version}, current`, exact: true }).waitFor();
    await dialog.getByRole('button', { name: `Select version ${changed.map.version}`, exact: true }).click();
    assert.equal(await dialog.getByRole('button', { name: `Restore version ${changed.map.version}`, exact: true }).isEnabled(), true);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  });
  assert.deepEqual(errors, [], 'no browser runtime errors');
});
