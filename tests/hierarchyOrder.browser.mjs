import { openProjectAction } from './helpers/projectActions.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';
import { childrenEdges } from '../shared/hierarchy.mjs';
import { lastMapKey } from '../src/utils/mapViewPreference.mjs';

const require = createRequire(import.meta.url);

// Every subtest has its own browser context and project, so three run at a time.
test('sibling order survives cancellation, delayed requests/replies and retries', { timeout: 240_000, concurrency: 3 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-order-browser-'));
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
    body: JSON.stringify({ username: 'order-browser', password: 'test-password' }) });
  const { token, user } = await signup.json();
  const api = async (method, path, data) => {
    const response = await fetch(`${baseURL}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };

  const setup = async (name, labels = ['A', 'B']) => {
    const { map } = await api('POST', '/maps', { title: name });
    const known = {};
    for (const [i, label] of labels.entries()) {
      known[label] = (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId: map.root_node_id, x: 320, y: i * 110 - 100 })).node.id;
    }
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
    t.after(() => context.close());
    await context.addInitScript(({ token, lastMap, mapId }) => {
      localStorage.setItem('turbo_auth_token', token);
      // The account has the other subtests' projects too; open this one first.
      if (!localStorage.getItem(lastMap)) localStorage.setItem(lastMap, mapId);
    }, { token, lastMap: lastMapKey(user.id), mapId: map.id });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    const card = (id) => page.locator(`[data-node-id="${id}"]`);
    await card(known.A).waitFor();
    const graph = () => api('GET', `/maps/${map.id}`);
    const wait = async (predicate) => {
      for (let i = 0; i < 300; i++) {
        const value = await graph();
        if (predicate(value)) return value;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.fail('Timed out waiting for persisted order');
    };
    const select = async (id) => { await card(id).locator('.node-label-text').click(); await page.locator('.mindmap-viewport').focus(); };
    const finish = async (label) => {
      const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
      await input.fill(label);
      const id = await input.evaluate((element) => element.closest('[data-node-id]').dataset.nodeId);
      await input.press('Enter');
      return id;
    };
    const order = (value) => childrenEdges(value.edges, map.root_node_id).map((edge) => value.nodes.find((node) => node.id === edge.target_node_id).label);
    const displayed = async () => {
      await card(map.root_node_id).getByRole('button', { name: 'Open node detail view', exact: true }).click();
      const result = await page.locator('.connected-node-chip.child .rel-label').allTextContents();
      await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
      return result;
    };
    const verify = async (expected) => {
      await wait((value) => order(value).join('|') === expected.join('|'));
      assert.deepEqual(await displayed(), expected);
      await page.reload();
      await card(known.A).waitFor();
      assert.deepEqual(order(await graph()), expected);
      assert.deepEqual(await displayed(), expected);
      assert.deepEqual(errors, []);
    };
    return { map, known, page, card, graph, wait, select, finish, order, displayed, verify };
  };

  t.test('consecutive canvas siblings are ready to type before timers run while an earlier save is pending', async (t) => {
    const s = await setup('Immediate canvas editing');
    let firstId, release, firstSeen;
    const held = new Promise((resolve) => { release = resolve; });
    const seen = new Promise((resolve) => { firstSeen = resolve; });
    t.after(release);
    await s.page.route(`**/api/maps/${s.map.id}/nodes`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      firstId ||= route.request().postDataJSON().id;
      if (route.request().postDataJSON().id === firstId) {
        firstSeen();
        await held;
      }
      await route.continue();
    });
    await s.select(s.known.A);
    await s.page.clock.install();
    await s.page.clock.pauseAt(Date.now() + 1000);
    const input = s.page.getByRole('textbox', { name: 'Idea label', exact: true });
    for (const label of ['S', 'T', 'U']) {
      await s.page.keyboard.press('Enter');
      await input.waitFor();
      assert.equal(await input.inputValue(), 'New Idea', 'each editor starts with its own node label');
      assert.deepEqual(await input.evaluate((element) => ({
        focused: document.activeElement === element, start: element.selectionStart, end: element.selectionEnd
      })), { focused: true, start: 0, end: 'New Idea'.length }, 'typing can replace the placeholder immediately');
      const id = await input.evaluate((element) => element.closest('[data-node-id]').dataset.nodeId);
      // Keyboard typing relies on the editor's focus/selection; fill() would hide the race.
      await s.page.keyboard.type(label);
      await s.page.keyboard.press('Enter');
      assert.equal(await s.card(id).locator('.node-label-text').innerText(), label);
      if (label === 'S') await seen;
      else await s.wait((value) => value.nodes.some((node) => node.id === id && node.label === label));
    }
    assert.equal((await s.graph()).nodes.some((node) => node.id === firstId), false, 'the first creation is still pending');
    release();
    await s.page.clock.resume();
    await s.verify(['A', 'S', 'T', 'U', 'B']);
  });

  t.test('earlier editor focus cannot replace a later draft or its caret when timers and saves settle', async (t) => {
    const s = await setup('Canvas focus ownership');
    let firstId, release, firstSeen;
    const held = new Promise((resolve) => { release = resolve; });
    const seen = new Promise((resolve) => { firstSeen = resolve; });
    t.after(release);
    await s.page.route(`**/api/maps/${s.map.id}/nodes`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      firstId ||= route.request().postDataJSON().id;
      if (route.request().postDataJSON().id === firstId) {
        firstSeen();
        await held;
      }
      await route.continue();
    });
    await s.select(s.known.A);
    await s.page.clock.install();
    await s.page.clock.pauseAt(Date.now() + 1000);
    await s.page.keyboard.press('Enter');
    await s.finish('S');
    await seen;
    await s.page.keyboard.press('Enter');
    const input = s.page.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.fill('Later');
    const id = await input.evaluate((element) => {
      element.setSelectionRange(2, 2);
      return element.closest('[data-node-id]').dataset.nodeId;
    });
    await s.page.clock.runFor(50);
    assert.deepEqual(await input.evaluate((element) => [element.selectionStart, element.selectionEnd]), [2, 2],
      'settling earlier focus work must not select the active draft');
    release();
    await s.wait((value) => value.nodes.some((node) => node.id === firstId && node.label === 'S'));
    await s.page.clock.resume();
    assert.equal(await input.inputValue(), 'Later', 'a background graph update must not reset the draft');
    assert.equal(await input.evaluate((element) => document.activeElement === element), true);
    await s.page.keyboard.type('-');
    assert.equal(await input.inputValue(), 'La-ter');
    await s.page.locator('.mindmap-viewport').focus();
    assert.equal(await s.card(id).locator('.node-label-text').innerText(), 'La-ter', 'blur commits the current draft');
    await s.verify(['A', 'S', 'La-ter', 'B']);
  });

  t.test('cancel compacts indexes immediately before the next sibling insertion', async () => {
    const s = await setup('Cancellation', ['A', 'B', 'C']);
    await s.select(s.known.A);
    await s.page.keyboard.press('Enter');
    const input = s.page.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.waitFor();
    assert.equal((await s.graph()).nodes.length, 4, 'the unnamed idea remains local');
    await input.press('Escape');
    // Continue immediately; no reload or wait for the DELETE reply repairs UI.
    await s.select(s.known.B);
    await s.page.keyboard.press('Enter');
    await s.finish('T');
    await s.verify(['A', 'B', 'T', 'C']);
  });

  t.test('a focus refresh that reorders ideas cannot cancel a click in progress', async () => {
    const s = await setup('Refresh during a click', ['A', 'B', 'C']);
    // Hold an attention refresh until the mouse is down. Reordering its node
    // rows must preserve the active DOM target; the title marks its arrival.
    let release, arrived;
    const held = new Promise((resolve) => { release = resolve; });
    const refreshing = new Promise((resolve) => { arrived = resolve; });
    await s.page.route(`**/api/maps/${s.map.id}`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      body.nodes.reverse();
      body.map.title = 'Refreshed during a click';
      arrived();
      await held;
      await route.fulfill({ response, json: body });
    });
    await s.select(s.known.B);
    await s.page.keyboard.press('Enter');
    await s.finish('T');
    await s.wait((value) => value.nodes.some((node) => node.label === 'T'));
    await s.page.waitForLoadState('networkidle');
    await s.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await refreshing;
    const open = s.card(s.map.root_node_id).getByRole('button', { name: 'Open node detail view', exact: true });
    const box = await open.boundingBox();
    await s.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await s.page.mouse.down();
    release();
    await s.page.locator('.project-current-name', { hasText: 'Refreshed during a click' }).waitFor();
    await s.page.mouse.up();
    await s.page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await s.page.unroute(`**/api/maps/${s.map.id}`);
    await s.verify(['A', 'B', 'T', 'C']);
  });

  for (const mode of ['failure', 'delayed response', 'insert before delayed sibling', 'order save failure']) {
    t.test(`${mode}: later creation stays responsive and order agrees before/after reload`, async () => {
      const s = await setup(mode);
      const path = `**/api/maps/${s.map.id}/nodes`;
      let firstId;
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      t.after(release);
      await s.page.route(path, async (route) => {
        const data = route.request().postDataJSON();
        if (route.request().method() !== 'POST') return route.continue();
        firstId ||= data.id;
        if (data.id !== firstId) return route.continue();
        if (mode === 'failure') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Injected creation failure' }) });
        if (mode === 'delayed response') {
          const response = await route.fetch();
          await held;
          return route.fulfill({ response });
        }
        await held;
        return route.continue();
      });
      await s.select(s.known.A);
      await s.page.keyboard.press('Enter');
      const first = await s.finish('S');
      if (mode === 'failure') await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor();
      const insertBefore = mode === 'insert before delayed sibling' || mode === 'order save failure';
      await s.select(insertBefore ? s.known.A : first);
      await s.page.keyboard.press('Enter');
      const later = await s.finish('T');
      assert.equal(await s.card(later).locator('.node-label-text').innerText(), 'T', 'typing/selection remains responsive during the earlier save');
      await s.wait((value) => value.nodes.some((node) => node.id === later && node.label === 'T'));
      const expected = insertBefore ? ['A', 'T', 'S', 'B'] : ['A', 'S', 'T', 'B'];
      assert.deepEqual(await s.displayed(), expected, 'a completed later save must not remove/reorder the pending sibling');
      if (mode === 'failure') {
        await s.page.unroute(path);
        await retrySaving(s.page);
        await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor({ state: 'hidden' });
      } else if (mode === 'order save failure') {
        const orderPath = `**/api/maps/${s.map.id}/sibling-order`;
        await s.page.route(orderPath, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Injected order failure' }) }));
        release();
        await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor();
        assert.deepEqual(await s.displayed(), expected);
        await s.page.unroute(orderPath);
        await retrySaving(s.page);
        await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor({ state: 'hidden' });
      } else release();
      await s.wait((value) => value.nodes.some((node) => node.id === first && node.label === 'S'));
      await s.verify(expected);
    });
  }

  const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
  const disconnect = async (s, nodeId) => {
    const current = await s.graph();
    const edge = current.edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === nodeId);
    assert.ok(edge);
    await s.page.locator(`[data-edge-id="${edge.id}"] .edge-hit-target`).dispatchEvent('click');
    await s.page.getByRole('button', { name: 'Disconnect branch', exact: true }).click();
    return edge;
  };
  const undo = async (s) => { await s.page.locator('.mindmap-viewport').focus(); await s.page.keyboard.press('Control+z'); };
  const openProject = async (s, title) => {
    await s.page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    await s.page.getByRole('dialog').getByRole('button', { name: `Open project ${title}`, exact: true }).click();
  };

  t.test('pending disconnect cannot finish a creation with an unsaved sibling order', async () => {
    const s = await setup('Pending disconnect');
    const heldCreate = deferred();
    const heldDelete = deferred();
    const deleteSeen = deferred();
    const reconcileSeen = deferred();
    t.after(() => { heldCreate.resolve(); heldDelete.resolve(); });
    let firstId;
    await s.page.route(`**/api/maps/${s.map.id}/nodes`, async (route) => {
      const data = route.request().postDataJSON();
      firstId ||= data.id;
      if (data.id === firstId) await heldCreate.promise;
      await route.continue();
    });
    await s.select(s.known.A);
    await s.page.keyboard.press('Enter');
    const first = await s.finish('S');
    await s.select(s.known.A);
    await s.page.keyboard.press('Enter');
    await s.finish('T');
    await s.wait((value) => value.nodes.some((node) => node.label === 'T'));
    const edgeB = (await s.graph()).edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === s.known.B);
    await s.page.route(`**/api/maps/${s.map.id}/edges/${edgeB.id}`, async (route) => {
      deleteSeen.resolve(); await heldDelete.promise; await route.continue();
    });
    await disconnect(s, s.known.B);
    await deleteSeen.promise;
    await s.page.route(`**/api/maps/${s.map.id}/branches?*`, async (route) => {
      const response = await route.fetch();
      const value = await response.json();
      await route.fulfill({ response });
      if (value.nodes.some((node) => node.id === first)) reconcileSeen.resolve();
    });
    heldCreate.resolve();
    await reconcileSeen.promise;
    assert.deepEqual(await s.displayed(), ['A', 'T', 'S']);
    assert.equal((await s.graph()).nodes.find((node) => node.id === first).label, 'S', 'creation includes the committed label in its atomic write');
    heldDelete.resolve();
    await s.wait((value) => value.nodes.some((node) => node.id === first && node.label === 'S'));
    await s.verify(['A', 'T', 'S']);
  });

  for (const failOrder of [false, true]) {
    t.test(`delayed Undo hierarchy connection reconciles after newer capture${failOrder ? ' and retains retry' : ''}`, async () => {
      const s = await setup(`Undo connection ${failOrder}`, ['A', 'B', 'C']);
      const edgeB = await disconnect(s, s.known.B);
      await s.wait((value) => !value.edges.some((edge) => edge.id === edgeB.id));
      const held = deferred();
      const seen = deferred();
      t.after(() => held.resolve());
      let posts = 0;
      await s.page.route(`**/api/maps/${s.map.id}/edges`, async (route) => {
        if (route.request().postDataJSON().id === edgeB.id) { posts++; seen.resolve(); await held.promise; }
        await route.continue();
      });
      await undo(s);
      await seen.promise;
      await s.select(s.known.A);
      await s.page.keyboard.press('Enter');
      await s.finish('X');
      await s.wait((value) => value.nodes.some((node) => node.label === 'X'));
      const orderPath = `**/api/maps/${s.map.id}/sibling-order`;
      if (failOrder) await s.page.route(orderPath, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Undo order save failed' }) }));
      held.resolve();
      if (failOrder) {
        await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor();
        assert.deepEqual(await s.displayed(), ['A', 'X', 'B', 'C']);
        await s.page.unroute(orderPath);
        await retrySaving(s.page);
        await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor({ state: 'hidden' });
      }
      await s.verify(['A', 'X', 'B', 'C']);
      assert.equal(posts, 1, 'retry only the failed reconciliation, not the committed Undo POST');
      const saved = (await s.graph()).edges.find((edge) => edge.id === edgeB.id);
      assert.equal(saved.created_at, edgeB.created_at);
      assert.equal(saved.kind, edgeB.kind);
    });
  }

  t.test('refresh and map switching retain the intended order while a background save finishes', async () => {
    const s = await setup('Background order');
    const { map: other } = await api('POST', '/maps', { title: 'Background target' });
    const held = deferred();
    t.after(() => held.resolve());
    let firstId;
    await s.page.route(`**/api/maps/${s.map.id}/nodes`, async (route) => {
      const data = route.request().postDataJSON();
      firstId ||= data.id;
      if (data.id === firstId) await held.promise;
      await route.continue();
    });
    await s.select(s.known.A);
    await s.page.keyboard.press('Enter');
    const first = await s.finish('S');
    await s.select(s.known.A);
    await s.page.keyboard.press('Enter');
    await s.finish('T');
    await s.wait((value) => value.nodes.some((node) => node.label === 'T'));
    await openProject(s, other.title);
    await s.card(other.root_node_id).waitFor();
    held.resolve();
    await s.wait((value) => value.nodes.some((node) => node.id === first && node.label === 'S'));
    assert.equal(await s.card(other.root_node_id).count(), 1);
    assert.equal(await s.card(s.known.A).count(), 0, 'a background save must not replace the visible map');
    await openProject(s, 'Background order');
    await s.card(s.known.A).waitFor();
    await s.verify(['A', 'T', 'S', 'B']);
  });

  t.test('history waits for Undo reconciliation before restoring graph membership and positions', async () => {
    const s = await setup('Restore lifecycle', ['A', 'B', 'N']);
    const baseline = await s.graph();
    const target = baseline.map.version;
    const edgeA = await disconnect(s, s.known.A);
    await s.wait((value) => !value.edges.some((edge) => edge.id === edgeA.id));
    await s.select(s.known.N);
    await s.page.keyboard.press('Delete');
    await s.page.getByRole('dialog').getByRole('button', { name: 'Delete node', exact: true }).click();
    await s.wait((value) => !value.nodes.some((node) => node.id === s.known.N));
    const held = deferred();
    const seen = deferred();
    t.after(() => held.resolve());
    let first = true;
    await s.page.route(`**/api/maps/${s.map.id}/branches?*`, async (route) => {
      const response = await route.fetch();
      const value = await response.json();
      if (first && value.nodes.some((node) => node.id === s.known.N) && !value.edges.some((edge) => edge.id === edgeA.id)) {
        first = false; seen.resolve(); await held.promise;
      }
      await route.fulfill({ response });
    });
    await undo(s);
    await seen.promise;
    let historyReads = 0;
    let rollbacks = 0;
    s.page.on('request', (request) => {
      if (request.url().includes(`/maps/${s.map.id}/versions`)) historyReads++;
      if (request.url().endsWith(`/maps/${s.map.id}/rollback`)) rollbacks++;
    });
    await openProjectAction(s.page, 'Version history');
    const dialog = s.page.getByRole('dialog', { name: 'Version history', exact: true });
    await dialog.waitFor();
    assert.equal(historyReads, 0, 'history preparation must drain the structural GET, not just mutations');
    assert.equal(rollbacks, 0);
    assert.equal(await dialog.getByRole('button', { name: `Select version ${target}`, exact: true }).count(), 0);
    held.resolve();
    await dialog.getByRole('button', { name: `Select version ${target}`, exact: true }).click();
    await dialog.getByRole('button', { name: `Restore version ${target}`, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(rollbacks, 1);
    await s.verify(['A', 'B', 'N']);
    assert.deepEqual((await s.graph()).edges, baseline.edges);
    for (const node of baseline.nodes) {
      const restored = (await s.graph()).nodes.find((entry) => entry.id === node.id);
      assert.deepEqual([restored.x, restored.y], [node.x, node.y]);
    }
  });


  t.test('retrying a failed creation preserves its later disconnect and edited position', async () => {
    const s = await setup('Disconnect failed capture');
    const path = `**/api/maps/${s.map.id}/nodes`;
    let edgeId;
    let attempts = 0;
    const retried = deferred();
    await s.page.route(path, (route) => {
      edgeId = route.request().postDataJSON().edgeId;
      if (++attempts >= 2) retried.resolve();
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Capture failed' }) });
    });
    await s.select(s.known.A);
    await s.page.keyboard.press('Enter');
    const nodeId = await s.finish('S');
    await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor();
    await retrySaving(s.page);
    await retried.promise;
    await s.page.locator(`[data-edge-id="${edgeId}"] .edge-hit-target`).dispatchEvent('click');
    await s.page.getByRole('button', { name: 'Disconnect branch', exact: true }).click();
    const label = await s.card(nodeId).locator('.node-label-text').boundingBox();
    await s.page.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
    await s.page.mouse.down();
    await s.page.mouse.move(label.x + label.width / 2 + 50, label.y + label.height / 2 + 50, { steps: 4 });
    await s.page.mouse.up();
    const position = await s.card(nodeId).evaluate((element) => element.style.transform);
    await s.page.unroute(path);
    await retrySaving(s.page);
    await s.page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor({ state: 'hidden' });
    await s.wait((value) => value.nodes.some((node) => node.id === nodeId && node.label === 'S'));
    assert.equal((await s.graph()).edges.some((edge) => edge.target_node_id === nodeId), false);
    await s.verify(['A', 'B']);
    assert.equal(await s.card(nodeId).evaluate((element) => element.style.transform), position);
  });

});
