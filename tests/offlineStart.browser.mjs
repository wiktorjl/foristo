import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { keptRows } from './helpers/offlineCopy.mjs';
import { openProjectAction } from './helpers/projectActions.mjs';
import { waitFor } from './helpers/waitFor.mjs';

// The server is really stopped: Playwright's offline mode does not reach the
// requests a service worker makes.
test('the app opens without its server, keeps what is written and saves it later', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-offline-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/apps/turbo/', PORT: '0', VITE_DEV: 'false' });
  const { startServer } = createRequire(import.meta.url)('../server/index');
  let server = await startServer();
  const { port } = server.address();
  const stop = async () => {
    if (!server) return;
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    server = null;
  };
  const start = async () => { server = await startServer({ port }); };
  let browser;
  t.after(async () => { await browser?.close(); await stop(); rmSync(temp, { recursive: true, force: true }); });
  browser = await launchBrowser();
  const origin = `http://localhost:${port}/apps/turbo/`;
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1300, height: 850 }, serviceWorkers: 'allow' });
  const { token } = await (await context.request.post('api/auth/signup', { data: { username: 'traveller', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  for (const { id } of (await api('GET', '/maps?view=metadata')).maps) await api('DELETE', `/maps/${id}`);
  const projects = {};
  for (const title of ['Never opened', 'Packing', 'Journey']) {
    const { map } = await api('POST', '/maps', { title });
    projects[title] = map;
    await api('POST', `/maps/${map.id}/nodes`, { id: `${title.split(' ')[0].toLowerCase()}_idea`, label: `${title} idea`, parentNodeId: map.root_node_id, x: 320, description: `Notes of ${title}` });
  }
  const errors = [];
  let page;
  const open = async () => {
    page = await context.newPage();
    page.setDefaultTimeout(Number(process.env.STEP_TIMEOUT) || 15000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('');
  };
  const card = (label) => page.locator('[data-node-id]').filter({ hasText: label }).first();
  const notice = () => page.locator('.offline-notice');
  const kept = () => keptRows(page);
  const keptProject = async (title) => (await kept()).find((row) => row.graph?.map.id === projects[title].id);
  const addChild = async (parent, label) => {
    await card(parent).click();
    await page.keyboard.press('Tab');
    await page.locator('.node-inline-input').waitFor();
    await page.keyboard.type(label);
    await page.keyboard.press('Enter');
    await card(label).waitFor();
  };
  const serverLabels = async (title) => (await api('GET', `/maps/${projects[title].id}`)).nodes.map((node) => node.label);

  await context.addInitScript((value) => { if (location.protocol === 'http:' && !localStorage.getItem('signed-out')) localStorage.setItem('turbo_auth_token', value); }, token);
  await open();
  await card('Journey idea').waitFor();
  await openProjectAction(page, 'Open project Packing');
  await card('Packing idea').waitFor();
  await openProjectAction(page, 'Open project Journey');
  await card('Journey idea').waitFor();
  assert.equal(await notice().count(), 0);
  await waitFor(async () => (await keptProject('Journey')) && (await keptProject('Packing')), { message: 'both projects to be kept' });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await waitFor(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { message: 'the service worker', timeout: 30000 });

  await t.test('an edit made just before closing is in the copy', async () => {
    await addChild('Journey idea', 'Last minute');
    await waitFor(async () => (await serverLabels('Journey')).includes('Last minute'), { message: 'the idea to be saved' });
    await page.goto('about:blank');
    await page.close();
  });

  await t.test('without the server it opens the last project, and other kept ones', async () => {
    await stop();
    await open();
    await card('Last minute').waitFor();
    await notice().getByText('The server cannot be reached').waitFor();
    assert.equal(await page.getByText('Some changes aren’t saved yet').count(), 0);
    await openProjectAction(page, 'Open project Packing');
    await card('Packing idea').waitFor();
    await openProjectAction(page, 'Open project Never opened');
    await page.getByText('This project is not on this device yet').waitFor();
    await card('Packing idea').waitFor();
    // A part of the app that was never opened before.
    await page.getByRole('button', { name: 'Notes view' }).click();
    await page.getByText('Notes of Packing').filter({ visible: true }).first().waitFor();
    await page.getByRole('button', { name: 'Mind map view' }).click();
    await openProjectAction(page, 'Open project Journey');
    await card('Journey idea').waitFor();
  });

  await t.test('what is written survives closing it, and is saved when the server is back', async () => {
    await addChild('Journey idea', 'Written on the train');
    await page.waitForTimeout(700);
    await page.close();
    await open();
    await card('Written on the train').waitFor();
    await start();
    // Another device was faster.
    await api('POST', `/maps/${projects.Journey.id}/nodes`, { id: 'from_elsewhere', label: 'From elsewhere', parentNodeId: projects.Journey.root_node_id, x: 320, y: 200 });
    await notice().waitFor({ state: 'detached', timeout: 45000 });
    await waitFor(async () => (await serverLabels('Journey')).includes('Written on the train'), { message: 'the offline idea to be saved' });
    await card('From elsewhere').waitFor();
    await card('Written on the train').waitFor();
    assert.equal((await serverLabels('Journey')).filter((label) => label === 'Written on the train').length, 1);
    await openProjectAction(page, 'Open project Never opened');
    await card('Never opened idea').waitFor();
  });

  await t.test('a deleted project is not kept', async () => {
    await api('DELETE', `/maps/${projects.Packing.id}`);
    await page.reload();
    await card('Never opened idea').waitFor();
    await waitFor(async () => !await keptProject('Packing'), { message: 'the copy to be dropped' });
    assert.ok(await keptProject('Journey'));
  });

  await t.test('a session that ended meanwhile signs out and leaves no copy', async () => {
    const other = await (await context.request.post('api/auth/login', { data: { username: 'traveller', password: 'test-password' } })).json();
    await page.close();
    await stop();
    await open();
    await notice().waitFor();
    await start();
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(process.env.TURBO_DB_PATH);
    db.prepare('DELETE FROM sessions WHERE token <> ?').run(createRequire(import.meta.url)('../server/sessions').hashSessionToken(other.token));
    db.close();
    await page.getByLabel('Username').waitFor({ timeout: 45000 });
    await waitFor(async () => (await kept()).length === 0, { message: 'the copy to be deleted' });
    await page.evaluate(() => localStorage.setItem('signed-out', '1'));
  });

  await t.test('signing out deletes the copy, and nothing of it opens without the server', async () => {
    await page.getByLabel('Username').fill('traveller');
    await page.getByLabel('Password', { exact: true }).fill('test-password');
    await page.getByRole('form', { name: 'Sign in' }).getByRole('button', { name: 'Sign In' }).click();
    await card('idea').waitFor();
    await waitFor(async () => (await kept()).some((row) => row.graph), { message: 'a project to be kept' });
    await page.getByRole('button', { name: 'Settings and account' }).click();
    await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
    await page.getByLabel('Username').waitFor();
    await waitFor(async () => (await kept()).length === 0, { message: 'the copy to be deleted' });
    await stop();
    await page.reload();
    await page.getByLabel('Username').waitFor();
    assert.equal(await page.locator('[data-node-id]').count(), 0);
  });
  assert.deepEqual(errors, []);
});
