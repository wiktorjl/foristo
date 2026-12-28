import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { childrenEdges } from '../shared/hierarchy.mjs';

const require = createRequire(import.meta.url);

// The same account edits one project from another tab or device. The API stands
// in for that other client so each step happens at a deterministic moment.
test('a project edited elsewhere keeps saving in a tab that has not refreshed', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-concurrent-browser-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  const { startServer } = require('../server/index.js');
  const server = await startServer();
  let browser;
  t.after(async () => {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  browser = await launchBrowser();
  const signup = await fetch(`${baseURL}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'concurrent-browser', password: 'test-password' }) });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await fetch(`${baseURL}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };

  const setup = async (name, { delayList = false } = {}) => {
    const { map } = await api('POST', '/maps', { title: name });
    const known = {};
    for (const [i, label] of ['A', 'B'].entries()) {
      known[label] = (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId: map.root_node_id, x: 320, y: i * 110 - 100 })).node.id;
    }
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
    t.after(() => context.close());
    await context.addInitScript((value) => {
      localStorage.setItem('turbo_auth_token', value);
    }, token);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let listRequests = 0;
    let releaseList;
    const listGate = new Promise((resolve) => { releaseList = resolve; });
    if (delayList) await page.addInitScript(() => {
      const add = window.addEventListener;
      window.addEventListener = function (type, ...args) {
        if (type === 'focus') window.__focusRefreshReady = true;
        return add.call(this, type, ...args);
      };
    });
    await page.route('**/api/maps?view=metadata', async (route) => {
      listRequests++;
      if (delayList) await listGate;
      await route.continue();
    });
    await page.goto('/');
    if (delayList) {
      await page.waitForFunction(() => window.__focusRefreshReady);
      // Let setUser register the focus listeners while the initial list is held.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        document.dispatchEvent(new Event('visibilitychange'));
      });
      releaseList();
    }
    const card = (id) => page.locator(`[data-node-id="${id}"]`);
    await card(known.A).waitFor();
    const graph = () => api('GET', `/maps/${map.id}`);
    const order = (value) => childrenEdges(value.edges, map.root_node_id).map((edge) => value.nodes.find((node) => node.id === edge.target_node_id).label);
    const wait = async (predicate, message) => {
      for (let i = 0; i < 300; i++) {
        const value = await graph();
        if (predicate(value)) return value;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.fail(message);
    };
    const select = async (id) => { await card(id).locator('.node-label-text').click(); await page.locator('.mindmap-viewport').focus(); };
    // Enter on a selected idea adds a sibling after it.
    const addSiblingAfter = async (id, label) => {
      await select(id);
      await page.keyboard.press('Enter');
      const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
      await input.fill(label);
      await input.press('Enter');
    };
    const elsewhere = (label) => api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId: map.root_node_id, x: 320, y: 300 });
    // The root's children as this tab shows them.
    const displayed = async () => {
      await card(map.root_node_id).getByRole('button', { name: 'Open node detail view', exact: true }).click();
      await page.getByRole('tab', { name: /^Links/ }).click();
      await page.locator('#detail-connections-panel').waitFor({ state: 'visible' });
      const result = await page.locator('.connected-node-chip.child .rel-label').allTextContents();
      await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
      return result;
    };
    const banner = page.locator('.save-error-banner');
    return { map, known, page, card, graph, order, wait, select, addSiblingAfter, elsewhere, displayed, banner, errors, listRequests: () => listRequests };
  };

  await t.test('focus during initial session restoration never leaves the workspace empty', async () => {
    const s = await setup('Slow session restoration', { delayList: true });
    assert.equal(s.listRequests(), 1);
    assert.deepEqual(s.errors, []);
  });

  await t.test('regaining focus shows ideas added elsewhere', async () => {
    const s = await setup('Focus refresh');
    const { node } = await s.elsewhere('X');
    assert.equal(await s.card(node.id).count(), 0, 'nothing refreshes in the background');
    const before = s.listRequests();
    await s.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await s.card(node.id).waitFor();
    assert.equal(s.listRequests(), before, 'attention refresh fetches only the open project');
    assert.deepEqual(s.errors, []);
  });

  await t.test('a stale tab adopts an idea added elsewhere instead of reporting unsaved changes', async () => {
    const s = await setup('Stale sibling');
    await s.select(s.known.B);
    // Added after this tab last refreshed, so its intended graph lacks X.
    const { node } = await s.elsewhere('X');
    await s.addSiblingAfter(s.known.B, 'N');
    await s.card(node.id).waitFor();
    await s.wait((value) => s.order(value).join('|') === 'A|B|N|X', 'Timed out waiting for both ideas to be saved');
    await s.page.waitForLoadState('networkidle');
    assert.equal(await s.banner.count(), 0, 'no unsaved-changes banner');
    assert.deepEqual(await s.displayed(), ['A', 'B', 'N', 'X']);
    assert.deepEqual(s.errors, []);
  });

  await t.test('an idea deleted elsewhere disappears on focus refresh and is not recreated', async () => {
    const s = await setup('Removed elsewhere');
    await api('DELETE', `/maps/${s.map.id}/nodes/${s.known.A}`);
    await s.addSiblingAfter(s.known.B, 'N');
    await s.wait((value) => s.order(value).join('|') === 'B|N', 'Timed out waiting for the new idea');
    await s.page.waitForLoadState('networkidle');
    await s.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await s.card(s.known.A).waitFor({ state: 'detached' });
    await s.page.waitForLoadState('networkidle');
    assert.equal(await s.banner.count(), 0, 'no unsaved-changes banner');
    assert.deepEqual(s.order(await s.graph()), ['B', 'N'], 'the deleted idea is not recreated');
    assert.deepEqual(s.errors, []);
  });

  await t.test('Reload from server is offered once every write is saved and replaces the out-of-sync order', async () => {
    const s = await setup('Reload from server');
    // The raw write lands at the end instead of after A, and reordering fails,
    // so the creation is saved while its intended order is not.
    await s.page.route(`**/api/maps/${s.map.id}/nodes`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postDataJSON();
      delete body.sort_order; delete body.afterSiblingId; delete body.beforeSiblingId;
      await route.continue({ postData: JSON.stringify(body) });
    });
    await s.page.route(`**/api/maps/${s.map.id}/sibling-order`, (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Injected order failure' }) }));
    await s.addSiblingAfter(s.known.A, 'N');
    await s.banner.waitFor();
    assert.match(await s.banner.innerText(), /ideas are saved, but their order here may not be/);
    assert.deepEqual(s.order(await s.graph()), ['A', 'B', 'N']);
    assert.deepEqual(await s.displayed(), ['A', 'N', 'B'], 'the tab still shows its unsaved order');
    await s.banner.getByRole('button', { name: 'Reload from server', exact: true }).click();
    await s.banner.waitFor({ state: 'detached' });
    assert.deepEqual(await s.displayed(), ['A', 'B', 'N']);
    assert.deepEqual(s.order(await s.graph()), ['A', 'B', 'N'], 'reloading writes nothing');
    assert.equal(await s.page.getByRole('button', { name: 'Undo action', exact: true }).isDisabled(), true);
    assert.equal(await s.page.getByRole('button', { name: 'Redo action', exact: true }).isDisabled(), true);
    await s.page.locator('.mindmap-viewport').focus();
    await s.page.keyboard.press('Control+z');
    await s.page.keyboard.press('Control+Shift+z');
    assert.deepEqual(s.order(await s.graph()), ['A', 'B', 'N'], 'stale actions cannot be replayed');
    assert.deepEqual(s.errors, []);
  });
});
