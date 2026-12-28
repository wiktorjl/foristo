import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);
test('failed optimistic creation can be canceled without saving or later resurrection', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-cancel-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const signup = await context.request.post('/turbo/api/auth/signup', { data: { username: 'cancel-test', password: 'test-password' } });
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  const created = await context.request.post('/turbo/api/maps', { headers, data: { title: 'Cancellation' } });
  const { map } = await created.json();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  await page.goto('/turbo/');
  await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();
  const createRoute = `**/api/maps/${map.id}/nodes`;
  const banner = page.getByRole('alert').filter({ hasText: 'Some changes' });
  const failure = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary create failure' }) };
  const capture = async (label) => {
    await page.locator(`[data-node-id="${map.root_node_id}"] .node-label-text`).click();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Tab');
    const editor = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await editor.fill(label);
    await editor.press('Enter');
  };
  // The server holds the node; a reload before then would race its save.
  const waitForSaved = (id) => waitFor(async () => {
    const response = await context.request.get(`/turbo/api/maps/${map.id}`, { headers });
    return response.ok() && (await response.json()).nodes.some((node) => node.id === id);
  }, { message: `Timed out waiting for redone node ${id} to be saved` });
  const waitForAbsence = async (id) => {
    await page.locator(`[data-node-id="${id}"]`).waitFor({ state: 'hidden' });
    await waitFor(async () => {
      const response = await context.request.get(`/turbo/api/maps/${map.id}`, { headers });
      assert.ok(response.ok(), `GET map: ${response.status()} ${await response.text()}`);
      const graph = await response.json();
      return !graph.nodes.some((node) => node.id === id);
    }, { message: `Timed out waiting for canceled node ${id} to be absent from the server` });
  };
  await t.test('Undo cancels failed quick capture without requiring a successful save', async () => {
    let id, posts = 0;
    await page.route(createRoute, async (route) => {
      posts++;
      id = route.request().postDataJSON().id;
      await route.fulfill(failure);
    });
    await capture('Failed undo idea');
    await banner.waitFor();
    await page.getByTestId('hud-undo-btn').click();
    await banner.waitFor({ state: 'hidden' });
    await waitForAbsence(id);
    const failedPosts = posts;
    await page.unroute(createRoute);
    await page.reload();
    await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();
    assert.equal(await page.locator(`[data-node-id="${id}"]`).count(), 0);
    assert.equal(posts, failedPosts);
  });
  await t.test('Delete cancels failed creation; Retry saving retries cleanup without replaying creation', async () => {
    let id, posts = 0;
    await page.route(createRoute, async (route) => {
      posts++;
      id = route.request().postDataJSON().id;
      await route.fulfill(failure);
    });
    await capture('Failed delete idea');
    await banner.waitFor();
    const deletionRoute = `**/api/maps/${map.id}/nodes/${id}`;
    await page.route(deletionRoute, (route) => route.request().method() === 'DELETE' ? route.fulfill(failure) : route.continue());
    await page.locator(`[data-node-id="${id}"]`).click();
    await page.getByRole('region', { name: 'Mind map canvas', exact: true }).focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('confirm-delete-node-btn').click();
    await page.locator(`[data-node-id="${id}"]`).waitFor({ state: 'hidden' });
    await banner.waitFor();
    const failedPosts = posts;
    await page.unroute(createRoute);
    await page.unroute(deletionRoute);
    await retrySaving(banner);
    await banner.waitFor({ state: 'hidden' });
    await waitForAbsence(id);
    assert.equal(posts, failedPosts);
    await page.reload();
    await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();
    assert.equal(await page.locator(`[data-node-id="${id}"]`).count(), 0);
  });
  await t.test('Undo settles an in-flight retry with an uncertain committed outcome before deleting', async () => {
    let id, posts = 0, release, committed;
    const gate = new Promise((resolve) => { release = resolve; });
    const inserted = new Promise((resolve) => { committed = resolve; });
    await page.route(createRoute, async (route) => {
      id = route.request().postDataJSON().id;
      if (++posts === 1) return route.fulfill(failure);
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      committed();
      await gate;
      await route.fulfill(failure);
    });
    try {
      await capture('Uncertain committed idea');
      await banner.waitFor();
      await retrySaving(banner);
      await inserted;
      await page.getByTestId('hud-undo-btn').click();
      release();
      await waitForAbsence(id);
      await banner.waitFor({ state: 'hidden' });
      assert.equal(posts, 2, 'canceling cannot schedule another create after the in-flight retry');
      await page.unroute(createRoute);
      await page.getByTestId('hud-redo-btn').click();
      await page.locator(`[data-node-id="${id}"]`).waitFor();
      await waitForSaved(id);
      await page.reload();
      await page.locator(`[data-node-id="${id}"]`).waitFor();
    } finally { release(); }
  });
});
