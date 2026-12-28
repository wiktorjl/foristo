import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

test('canvas and project renames preserve undo, latest intent, retry and save tracking', { timeout: 60_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-renaming-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'test.db'), TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
  const require = createRequire(import.meta.url);
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'renaming', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), await response.text());
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Project', rootLabel: 'Original' });
  const graph = () => api('GET', `/maps/${map.id}`);
  const savedLabel = async () => (await graph()).nodes.find((node) => node.id === map.root_node_id).label;
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const card = page.locator(`[data-node-id="${map.root_node_id}"]`);
  await card.waitFor();
  const editLabel = async (text, finish = 'Enter') => {
    await card.locator('.node-label-text').click();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('e');
    const input = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await input.fill(text);
    if (finish === 'blur') await page.getByRole('button', { name: 'Projects', exact: true }).focus();
    else await input.press(finish);
  };
  await t.test('Enter and blur renames undo/redo once; Escape and unchanged commits add no actions', async () => {
    await editLabel('Renamed');
    await waitFor(async () => await savedLabel() === 'Renamed');
    assert.equal(await page.getByTestId('hud-undo-btn').isEnabled(), true);
    await page.getByTestId('hud-undo-btn').click();
    await waitFor(async () => await savedLabel() === 'Original');
    await page.getByTestId('hud-redo-btn').click();
    await waitFor(async () => await savedLabel() === 'Renamed');
    await editLabel('Blur name', 'blur');
    await waitFor(async () => await savedLabel() === 'Blur name');
    await editLabel('Canceled', 'Escape');
    await editLabel('Blur name');
    await page.getByTestId('hud-undo-btn').click();
    await waitFor(async () => await savedLabel() === 'Renamed');
  });
  const rename = async (title) => {
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: 'Rename current project', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Project name', exact: true });
    await input.fill(title); await input.press('Enter');
  };
  await t.test('a held rename cannot overwrite a later rename and pending metadata blocks leaving', async () => {
    let release, entered;
    const held = new Promise((resolve) => { release = resolve; });
    const started = new Promise((resolve) => { entered = resolve; });
    let writes = 0;
    const route = `**/api/maps/${map.id}`;
    await page.route(route, async (request) => {
      if (request.request().method() === 'PUT') {
        writes++;
        if (request.request().postDataJSON().title === 'First') { entered(); await held; }
      }
      await request.continue();
    });
    try {
      await rename('First'); await started;
      await rename('Latest');
      assert.equal(await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event); return event.defaultPrevented;
      }), true);
      assert.equal(writes, 1, 'the later rename waits for the first');
      release();
      await waitFor(async () => (await graph()).map.title === 'Latest');
      assert.equal(writes, 2);
      await page.reload(); await card.waitFor();
      assert.equal(await page.locator('.project-current-name').textContent(), 'Latest');
    } finally { release(); await page.unroute(route); }
  });
  await t.test('failed rename stays visible and retry saves it', async () => {
    const route = `**/api/maps/${map.id}`;
    await page.route(route, (request) => request.request().method() === 'PUT'
      ? request.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Save unavailable"}' }) : request.continue());
    await rename('Retry title');
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' });
    await banner.waitFor();
    assert.equal((await graph()).map.title, 'Latest');
    assert.equal(await page.locator('.project-current-name').textContent(), 'Retry title');
    await page.unroute(route);
    await retrySaving(banner);
    await waitFor(async () => (await graph()).map.title === 'Retry title');
    await banner.waitFor({ state: 'hidden' });
  });
  assert.deepEqual(errors, []);
});
