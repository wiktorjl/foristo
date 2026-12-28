import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { keptRows } from './helpers/offlineCopy.mjs';
import { openProject } from './helpers/projectActions.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);

test('reload restores the last viewed project and its viewport', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-session-restore-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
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
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { token } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'session-restore', password: 'test-password' }
  })).json();
  const post = async (path, data) => {
    const response = await context.request.post(`/api${path}`, { data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${path}: ${await response.text()}`);
    return response.json();
  };
  await post('/maps', { title: 'First project', rootLabel: 'First hub' });
  const { map: second } = await post('/maps', { title: 'Second project', rootLabel: 'Second hub' });
  await post(`/maps/${second.id}/nodes`, {
    label: 'Second idea', parentNodeId: second.root_node_id, x: 320, y: 120
  });
  const signedIn = (value) => localStorage.setItem('turbo_auth_token', value);
  await context.addInitScript(signedIn, token);
  // As over plain HTTP, where the browser keeps no copy to open instead.
  await context.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }));

  await page.goto('/');
  await page.locator('.mindmap-node').first().waitFor();
  await openProject(page, 'Second project');
  await page.waitForFunction(() => document.querySelector('header .project-current-name')?.textContent === 'Second project');
  const secondCard = page.locator(`[data-node-id="${second.root_node_id}"]`);
  await secondCard.waitFor();

  // Choose a view that cannot be mistaken for the automatic fit on reload.
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const viewport = await page.locator('.mindmap-viewport').boundingBox();
  const panStart = { x: viewport.x + 120, y: viewport.y + viewport.height * 0.72 };
  await page.mouse.move(panStart.x, panStart.y);
  await page.mouse.down();
  await page.mouse.move(panStart.x + 150, panStart.y - 90, { steps: 8 });
  await page.mouse.up();
  const savedTransform = await page.locator('.mindmap-world').getAttribute('style');

  await page.reload();
  await page.waitForFunction(() => document.querySelector('header .project-current-name')?.textContent === 'Second project');
  await secondCard.waitFor();
  await page.waitForFunction((transform) => document.querySelector('.mindmap-world')?.getAttribute('style') === transform, savedTransform);
  // The automatic fit runs shortly after load; it must not replace the restored view.
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.mindmap-world').getAttribute('style'), savedTransform);

  // A server that cannot check the session has not ended it.
  const unavailable = page.getByRole('alert').filter({ hasText: 'The server cannot be reached' });
  const storedToken = () => page.evaluate(() => localStorage.getItem('turbo_auth_token'));
  let answer = (route) => route.fulfill({ status: 503, json: { error: 'Restarting' } });
  await page.route('**/api/auth/me', (route) => answer(route));
  await page.reload();
  await unavailable.waitFor();
  assert.equal(await storedToken(), token);
  answer = (route) => route.continue();
  await unavailable.getByRole('button', { name: 'Try again', exact: true }).click();
  await secondCard.waitFor();
  assert.equal(await unavailable.count(), 0);

  // It also comes back without a click, whatever went wrong.
  for (const failure of [(route) => route.fulfill({ status: 429, json: { error: 'Too many requests' } }), (route) => route.abort()]) {
    answer = failure;
    await page.reload();
    await unavailable.waitFor();
    assert.equal(await storedToken(), token);
    answer = (route) => route.continue();
    await secondCard.waitFor();
  }

  // A failed project list does not make the account look like a new one, and
  // the project last open comes back, not the first in the list.
  const noProjects = page.getByRole('alert').filter({ hasText: 'Your projects could not be loaded' });
  let answerList = (route) => route.fulfill({ status: 502, body: '' });
  await page.route('**/api/maps?view=metadata', (route) => answerList(route));
  for (const retry of [() => noProjects.getByRole('button', { name: 'Try again', exact: true }).click(), () => {}]) {
    answerList = (route) => route.fulfill({ status: 502, body: '' });
    await page.reload();
    await noProjects.waitFor();
    assert.equal(await page.getByText('Room for your next idea.', { exact: true }).count(), 0);
    assert.equal(await page.locator('.workspace-error-banner').count(), 0, 'One message, not two');
    answerList = (route) => route.continue();
    await retry();
    await secondCard.waitFor();
    assert.equal(await noProjects.count(), 0);
  }

  // A browser that keeps a copy shows that, until the server answers.
  const keeping = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  await keeping.addInitScript(signedIn, token);
  const keptPage = await keeping.newPage();
  keptPage.setDefaultTimeout(10_000);
  keptPage.on('pageerror', (error) => errors.push(error.message));
  await keptPage.goto('/');
  await openProject(keptPage, 'Second project');
  const keptCard = keptPage.locator(`[data-node-id="${second.root_node_id}"]`);
  await keptCard.waitFor();
  await waitFor(async () => (await keptRows(keptPage)).some((row) => row.graph?.map.id === second.id), { message: 'the project to be kept' });
  let answerKept;
  await keptPage.route('**/api/auth/me', (route) => answerKept(route));
  for (const status of [503, 429]) {
    answerKept = (route) => route.fulfill({ status, json: { error: 'Not now' } });
    await keptPage.reload();
    const notice = keptPage.locator('.offline-notice');
    await notice.waitFor();
    await keptCard.waitFor();
    assert.equal(await keptPage.evaluate(() => localStorage.getItem('turbo_auth_token')), token);
    answerKept = (route) => route.continue();
    await notice.waitFor({ state: 'detached' });
    await keptCard.waitFor();
  }
  await keeping.close();

  // Only the server's word that the session is over signs out.
  answer = (route) => route.fulfill({ status: 401, json: { error: 'Sign in again.' } });
  await page.reload();
  await page.getByRole('form', { name: 'Sign in', exact: true }).waitFor();
  assert.equal(await storedToken(), null);
  assert.deepEqual(errors, []);
});
