import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { sendTouch } from './helpers/input.mjs';
import { openProject } from './helpers/projectActions.mjs';

const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('reproduced review scenarios persist movement, undo once per action, reveal search targets and navigate minimaps', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-regression-'));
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

  const signup = await fetch(`${baseURL}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'regression-user', password: 'test-password' })
  });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await fetch(`${baseURL}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    });
    const result = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  };
  const createProject = async (title, rootLabel, nodes = []) => {
    const { map } = await api('POST', '/maps', { title, rootLabel });
    for (const [id, label, parent, x, y] of nodes) {
      await api('POST', `/maps/${map.id}/nodes`, {
        id, label, parentNodeId: parent === 'ROOT' ? map.root_node_id : parent, x, y, edgeId: `edge-${id}`
      });
    }
    return map;
  };
  const openPage = async (contextOptions = {}) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, ...contextOptions });
    await context.addInitScript((token) => {
      localStorage.setItem('turbo_auth_token', token);
          }, token);
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    return { context, page, errors };
  };
  const card = (page, id) => page.locator(`[data-node-id="${id}"]`);
  const persist = async (predicate, message) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const graph = await api('GET', '/maps');
      if (predicate(graph)) return graph;
      await sleep(40);
    }
    assert.fail(message);
  };

  await t.test('a node dragged while its creation is pending keeps the new position', async () => {
    const map = await createProject('Delayed creation', 'Hub', [['delayed-a', 'A', 'ROOT', 320, 0]]);
    const { page, errors } = await openPage();
    await page.goto('/');
    await openProject(page, 'Delayed creation');
    await card(page, 'delayed-a').waitFor();

    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let heldId = null;
    await page.route(`**/api/maps/${map.id}/nodes`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const payload = route.request().postDataJSON();
      heldId ||= payload.id;
      if (payload.id === heldId) await held;
      return route.continue();
    });

    await card(page, 'delayed-a').locator('.node-label-text').click();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Enter');
    const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.fill('S');
    await input.press('Enter');
    const selected = page.locator('.mindmap-node.selected');
    await selected.waitFor();
    const createdId = await selected.getAttribute('data-node-id');

    const positionOf = async () => {
      const transform = await card(page, createdId).evaluate((element) => element.style.transform);
      const numbers = [...transform.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((match) => Number(match[1]));
      return { x: numbers[0], y: numbers[1] };
    };
    const before = await positionOf();
    let batches = 0;
    page.on('request', (request) => { if (request.url().includes('/nodes-batch')) batches += 1; });

    const label = await card(page, createdId).locator('.node-label-text').boundingBox();
    await page.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
    await page.mouse.down();
    await page.mouse.move(label.x + label.width / 2 + 65, label.y + label.height / 2 + 35, { steps: 4 });
    await page.mouse.up();
    const after = await positionOf();
    assert.notDeepEqual(after, before, 'the drag visibly moved the optimistic node');
    await sleep(600);
    assert.equal(batches, 0, 'the position write waits for the pending creation');

    release();
    await page.waitForRequest((request) => request.url().includes('/nodes-batch') && request.method() === 'PUT');
    await persist((data) => {
      const node = data.graphsByMapId[map.id]?.nodes.find((item) => item.id === createdId);
      return node?.x === after.x && node?.y === after.y;
    }, 'the dragged position should persist after creation settles');
    assert.deepEqual(errors, []);
  });

  await t.test('starting a pinch during a node drag commits the movement and enables undo', async () => {
    const map = await createProject('Pinch drag', 'Hub', [['pinch-a', 'A', 'ROOT', 0, 0], ['pinch-child', 'Child', 'pinch-a', 320, 0]]);
    const { page, errors } = await openPage({ viewport: { width: 1024, height: 800 }, hasTouch: true });
    await page.goto('/');
    await openProject(page, 'Pinch drag');
    await card(page, 'pinch-child').waitFor();
    const box = await card(page, 'pinch-child').locator('.node-label-text').boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    const child = card(page, 'pinch-child');
    await sendTouch(child, 'touchstart', [{ x, y }]);
    await sleep(30);
    await sendTouch(child, 'touchmove', [{ x: x + 80, y: y + 50 }]);
    await sleep(60);
    const transform = await card(page, 'pinch-child').evaluate((element) => element.style.transform);
    const numbers = [...transform.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((match) => Number(match[1]));
    const moved = { x: numbers[0], y: numbers[1] };

    await sendTouch(child, 'touchstart', [{ x: x + 80, y: y + 50 }, { x: x + 200, y: y + 50 }]);
    await sleep(30);
    await sendTouch(child, 'touchend', []);
    await persist((data) => {
      const node = data.graphsByMapId[map.id]?.nodes.find((item) => item.id === 'pinch-child');
      return node?.x === moved.x && node?.y === moved.y;
    }, 'the drag settled before the pinch should persist');
    assert.equal(await page.getByTestId('hud-undo-btn').isEnabled(), true, 'the committed drag is undoable');
    assert.deepEqual(errors, []);
  });

  await t.test('two rapid Undo presses consume distinct actions without duplicate redo entries', async () => {
    const map = await createProject('Concurrent undo', 'Hub', [['undo-a', 'A', 'ROOT', 320, 0]]);
    const { page, errors } = await openPage();
    await page.goto('/');
    await openProject(page, 'Concurrent undo');
    await card(page, 'undo-a').waitFor();

    const addChild = async (label) => {
      await page.locator('.mindmap-viewport').focus();
      await page.keyboard.press('Enter');
      const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
      await input.fill(label);
      await input.press('Enter');
      const id = await page.locator('.mindmap-node.selected').getAttribute('data-node-id');
      await persist((data) => data.graphsByMapId[map.id]?.nodes.some((node) => node.id === id && node.label === label),
        `node ${label} should be persisted`);
      return id;
    };
    const sId = await addChild('S');
    const tId = await addChild('T');

    let release;
    let seen;
    const held = new Promise((resolve) => { release = resolve; });
    const firstWrite = new Promise((resolve) => { seen = resolve; });
    let heldOnce = false;
    await page.route(`**/api/maps/${map.id}/nodes/*`, async (route) => {
      if (route.request().method() === 'PUT' && !heldOnce) {
        heldOnce = true;
        seen();
        await held;
      }
      return route.continue();
    });

    // A label save on T stays in flight while both Undo handlers run.
    await card(page, tId).locator('.node-label-text').click();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('e');
    const editor = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await editor.fill('T renamed');
    await editor.press('Enter');
    await firstWrite;

    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    release();

    await persist((data) => {
      const nodes = data.graphsByMapId[map.id]?.nodes || [];
      return nodes.some((node) => node.id === sId && node.label === 'S') && !nodes.some((node) => node.id === tId);
    }, 'Undo should restore the label, then remove T while preserving the earlier S creation');
    await card(page, sId).waitFor();
    await card(page, tId).waitFor({ state: 'detached' });

    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Control+Shift+z');
    await page.keyboard.press('Control+Shift+z');
    await card(page, sId).waitFor();
    await card(page, tId).waitFor();
    await persist((data) => {
      const nodes = data.graphsByMapId[map.id]?.nodes || [];
      return nodes.filter((node) => node.id === sId && node.label === 'S').length === 1 &&
        nodes.filter((node) => node.id === tId && node.label === 'T renamed').length === 1;
    }, 'Redo should recreate T and then reapply its rename without duplicate creations');
    assert.equal(await card(page, sId).locator('.node-label-text').textContent(), 'S');
    assert.equal(await card(page, tId).locator('.node-label-text').textContent(), 'T renamed');
    assert.equal(await page.getByTestId('hud-redo-btn').isEnabled(), false, 'both distinct redo actions were consumed');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.save-notices [role="alert"]').count(), 0, 'the rename does not conflict with the recreated idea');
    assert.deepEqual(errors, []);
  });

  await t.test('minimap clicks account for letterboxed viewBox aspect ratios', async () => {
    await createProject('Minimap aspect', 'Root', [['minimap-child', 'Far child', 'ROOT', 1000, 5000]]);
    const { page, errors } = await openPage();
    await page.goto('/');
    await openProject(page, 'Minimap aspect');
    await card(page, 'minimap-child').waitFor();
    await sleep(400);
    const minimapNode = page.locator('[data-minimap-node-id="minimap-child"] rect');
    const nodeRect = await minimapNode.boundingBox();
    const viewport = await page.locator('.mindmap-viewport').boundingBox();
    assert.ok(nodeRect && viewport);
    await page.mouse.click(nodeRect.x + nodeRect.width / 2, nodeRect.y + nodeRect.height / 2);
    await sleep(160);
    const cardBox = await card(page, 'minimap-child').boundingBox();
    const centerX = cardBox.x + cardBox.width / 2;
    const centerY = cardBox.y + cardBox.height / 2;
    assert.ok(Math.abs(centerX - (viewport.x + viewport.width / 2)) < 60,
      `minimap click should center the target horizontally (${centerX} vs ${viewport.x + viewport.width / 2})`);
    assert.ok(Math.abs(centerY - (viewport.y + viewport.height / 2)) < 60,
      `minimap click should center the target vertically (${centerY} vs ${viewport.y + viewport.height / 2})`);
    assert.deepEqual(errors, []);
  });
});
