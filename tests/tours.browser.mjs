import { openProject, openProjectAction } from './helpers/projectActions.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { branchPreferenceKey } from '../src/utils/branchVisibility.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);

test('tour authoring, isolated preview, retry, undo, missing targets, history and mobile controls', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-tours-browser-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.VITE_DEV = 'false';
  process.env.PORT = '0';
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const { token, user } = await (await context.request.post('/api/auth/signup', { data: { username: 'tour-author', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map: other } = await api('POST', '/maps', { title: 'Other project' });
  const { map } = await api('POST', '/maps', { title: 'Tour project', rootLabel: 'Our story' });
  const path = `/maps/${map.id}`;
  for (const [id, parentNodeId, x, y] of [['branch', map.root_node_id, 300, 0], ['leaf', 'branch', 600, 0], ['outside', null, -350, 100]]) {
    await api('POST', `${path}/nodes`, { id, label: id.toUpperCase(), parentNodeId, edgeId: `edge-${id}`, x, y });
  }
  await api('POST', `${path}/edges`, { id: 'external-link', source_node_id: 'branch', target_node_id: 'outside', kind: 'cross_link' });
  const graph = () => api('GET', path);
  const savedStops = async () => JSON.parse((await graph()).map.tour_stops);
  const baseline = await graph();
  const preferenceKey = branchPreferenceKey(user.id, map.id);
  await context.addInitScript(({ token, preferenceKey }) => {
    localStorage.setItem('turbo_auth_token', token);
    localStorage.setItem(preferenceKey, JSON.stringify(['branch']));
  }, { token, preferenceKey });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  await card('branch').waitFor();
  await card('branch').locator('.node-label-text').click();
  const viewState = () => page.evaluate((key) => ({
    camera: document.querySelector('.mindmap-world').style.transform,
    collapsed: localStorage.getItem(key),
    selected: document.querySelector('.mindmap-node.selected')?.dataset.nodeId || null
  }), preferenceKey);
  const browsing = await viewState();
  const trigger = page.getByRole('button', { name: 'Projects', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Presentation tour', exact: true });
  const button = (name) => dialog.getByRole('button', { name, exact: true });
  const input = (name) => dialog.getByRole('textbox', { name, exact: true });
  const open = async () => {
    await openProjectAction(page, 'Presentation tour'); await dialog.waitFor();
  };
  const saved = () => dialog.getByRole('status').filter({ hasText: /^Changes saved$/ }).waitFor();
  const close = () => button('Close presentation tour').click();
  const add = async (target) => {
    await dialog.getByLabel('Idea to add', { exact: true }).selectOption(target);
    await button('Add stop').click();
  };
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `tour-${name}.png`) });
  };
  await open();

  await t.test('add, edit, reorder and preview without changing the normal view or node positions', async () => {
    await add(map.root_node_id);
    await input('Stop title (optional)').fill('Opening');
    await input('Speaker notes (optional)').fill('Welcome to the map.\nExplain the story.');
    await dialog.getByLabel('Idea to add', { exact: true }).selectOption('branch');
    // Going straight on to a field keeps the focus there.
    assert.equal(await button('Add stop').evaluate(async (element) => {
      element.click();
      await new Promise((resolve) => { setTimeout(resolve); });
      const field = document.getElementById('tour-stop-notes');
      field.focus();
      for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => { requestAnimationFrame(resolve); });
      return document.activeElement === field;
    }), true, 'Adding a stop took focus back later');
    await dialog.getByLabel('Show', { exact: true }).selectOption('branch');
    await input('Stop title (optional)').fill('Deep dive');
    await saved();
    await button('Move stop up').click();
    await saved();
    const stops = await savedStops();
    assert.deepEqual(stops.map((stop) => stop.node_id), ['branch', map.root_node_id]);
    assert.deepEqual(Object.keys(stops[0]), ['id', 'node_id', 'kind', 'title', 'notes']);
    await screenshot('editor');
    await button('Preview sequence').click();
    await dialog.getByRole('heading', { name: 'Deep dive', exact: true }).waitFor();
    assert.deepEqual(await dialog.locator('[data-preview-node-id]').evaluateAll((items) => items.map((item) => item.dataset.previewNodeId).sort()), ['branch', 'leaf']);
    await screenshot('preview');
    await button('Next stop').click();
    await dialog.getByRole('heading', { name: 'Opening', exact: true }).waitFor();
    assert.match(await dialog.locator('.tour-speaker-notes').innerText(), /Welcome to the map/);
    assert.equal(await dialog.locator('[data-preview-node-id]').count(), 1);
    await dialog.locator('.tour-preview-heading').press('Home');
    await dialog.getByRole('heading', { name: 'Deep dive', exact: true }).waitFor();
    await dialog.locator('.tour-preview-heading').press('Escape');
    await button('Preview sequence').waitFor();
    await close();
    assert.deepEqual(await viewState(), browsing);
    assert.deepEqual((await graph()).nodes, baseline.nodes);
    assert.deepEqual((await graph()).edges, baseline.edges);
    await open();
    await dialog.getByRole('button', { name: /Deep dive/ }).click();
    assert.equal(await input('Stop title (optional)').inputValue(), 'Deep dive');
  });

  await t.test('Undo and Redo reuse versions and failed edits survive closing and project switches', async () => {
    const before = (await graph()).map.version;
    const versions = (await api('GET', `${path}/versions`)).versions;
    await button('Undo project change').click();
    await saved();
    assert.deepEqual((await savedStops()).map((stop) => stop.node_id), [map.root_node_id, 'branch']);
    await button('Redo project change').click();
    await saved();
    assert.equal((await graph()).map.version, before);
    assert.deepEqual((await api('GET', `${path}/versions`)).versions, versions);
    await page.route(`**/api${path}/tour`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Tour service unavailable' }) }));
    await input('Stop title (optional)').fill('Retained after failure');
    await dialog.getByRole('status').filter({ hasText: /^Tour not saved$/ }).waitFor();
    await close();
    await openProject(page, 'Other project');
    await card(other.root_node_id).waitFor();
    await openProject(page, 'Tour project');
    await card('branch').waitFor();
    await open();
    assert.match(await dialog.getByRole('list', { name: 'Tour stops' }).innerText(), /Retained after failure/);
    await page.unroute(`**/api${path}/tour`);
    await retrySaving(dialog);
    await saved();
    assert.equal((await savedStops())[0].title, 'Retained after failure');
  });

  await t.test('deleted targets are visible, repairable and reconnect on node Undo', async () => {
    await close();
    await card('branch').locator('.node-label-text').click();
    await page.locator('.mindmap-viewport').focus();
    await page.locator('.mindmap-viewport').press('Delete');
    await page.getByTestId('confirm-delete-node-btn').click();
    await waitFor(async () => !(await graph()).nodes.some((node) => node.id === 'branch'), { message: 'Deleting the target idea' });
    await open();
    await dialog.getByRole('button', { name: /Retained after failure/ }).click();
    await dialog.getByRole('alert').filter({ hasText: /^Target deleted/ }).waitFor();
    await button('Preview sequence').click();
    await dialog.getByRole('alert').filter({ hasText: /^Target deleted/ }).waitFor();
    await button('Next stop').click();
    await dialog.locator('.tour-preview-map').waitFor();
    await button('Back to tour').click();
    await button('Undo project change').click(); // The project-wide Undo restores the deleted node.
    await card('branch').waitFor();
    await waitFor(async () => (await graph()).nodes.some((node) => node.id === 'branch'), { message: 'Restoring the target idea with Undo' });
    assert.equal(await dialog.locator('.tour-missing').count(), 0);
    await button('Redo project change').click();
    await waitFor(async () => !(await graph()).nodes.some((node) => node.id === 'branch'), { message: 'Deleting the target idea with Redo' });
    await dialog.getByLabel('Stop target', { exact: true }).selectOption('leaf');
    await saved();
    assert.equal((await savedStops())[0].node_id, 'leaf');
    await button('Remove stop').click();
    await saved();
    assert.equal((await savedStops()).length, 1);
    await button('Undo project change').click();
    await saved();
    assert.equal((await savedStops()).length, 2);
  });

  await t.test('another tab cannot overwrite the tour and a failed reload retains local edits', async () => {
    await dialog.getByRole('button', { name: /Retained after failure/ }).click();
    const original = await savedStops();
    const remote = original.map((stop, index) => index ? stop : { ...stop, notes: 'Updated in another tab' });
    await api('PUT', `${path}/tour`, { stops: remote, expectedStops: original });
    await input('Speaker notes (optional)').fill('My conflicting local notes');
    await dialog.getByRole('status').filter({ hasText: /^Tour not saved$/ }).waitFor();
    assert.deepEqual(await savedStops(), remote);
    const reload = button('Discard local tour edits and reload saved tour');
    await page.route(`**/api${path}`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Reload unavailable' }) }));
    await reload.click();
    await dialog.getByRole('alert').filter({ hasText: /Reload unavailable/ }).waitFor();
    assert.equal(await input('Speaker notes (optional)').inputValue(), 'My conflicting local notes');
    await page.unroute(`**/api${path}`);
    await reload.click();
    await saved();
    assert.equal(await input('Speaker notes (optional)').inputValue(), 'Updated in another tab');
  });

  await t.test('older project versions restore and retain later saved tours', async () => {
    const tourVersion = (await graph()).map.version;
    const tour = await savedStops();
    await close();
    const history = page.getByRole('dialog', { name: 'Version history', exact: true });
    const restore = async (version) => {
      await openProjectAction(page, 'Version history');
      await history.getByRole('button', { name: `Select version ${version}`, exact: true }).click();
      await history.getByRole('button', { name: `Restore version ${version}`, exact: true }).click();
      await history.waitFor({ state: 'detached' });
    };
    await restore(baseline.map.version);
    await open();
    assert.equal(await dialog.locator('[data-tour-stop-id]').count(), 0);
    await close();
    await restore(tourVersion);
    await open();
    assert.deepEqual(await savedStops(), tour);
    assert.equal(await dialog.locator('[data-tour-stop-id]').count(), 2);
    await saved();
    await close();
  });

  await t.test('mobile controls fit, trap focus and support keyboard reordering and preview', async () => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await dialog.getByRole('button', { name: /Retained after failure/ }).click();
    const selected = dialog.locator('.tour-editor-heading h3');
    await selected.press('Alt+ArrowDown');
    await saved();
    assert.equal((await savedStops())[1].node_id, 'leaf');
    await selected.press('Control+z');
    await saved();
    assert.equal((await savedStops())[0].node_id, 'leaf');
    await button('Close presentation tour').focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await dialog.evaluate((element) => element.contains(document.activeElement)), true);
    await button('Preview sequence').click();
    await dialog.locator('.tour-preview-heading').press('End');
    assert.match(await dialog.locator('.tour-preview-heading').innerText(), /Stop 2 of 2/);
    await button('Back to tour').click();
    assert.equal(await input('Speaker notes (optional)').isVisible(), true, 'Preview returns to the active stop editor');
    await button('Back to sequence').click();
    assert.equal(await dialog.getByRole('list', { name: 'Tour stops' }).isVisible(), true);
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
    await screenshot('mobile');
    await close();
    await page.locator('.mindmap-viewport').waitFor();
    assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
  });
  assert.deepEqual(errors, []);
});
