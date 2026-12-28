import { openProjectAction } from './helpers/projectActions.mjs';
import { fillDetailNotes, openDetailTool } from './helpers/detailTools.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNotesIn } from './helpers/noteViews.mjs';
import { launchBrowser } from './helpers/browser.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { holdNodeSave } from './helpers/heldNodeSave.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);

test('file references survive browser save retry, delete/undo/redo and version restore under a prefix', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-assets-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  const { startServer } = require('../server/index');
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await startServer();
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const signup = await context.request.post('/turbo/api/auth/signup', { data: { username: 'asset-browser', password: 'test-password' } });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  async function api(method, path, data) {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  }
  const { map } = await api('POST', '/maps', { title: 'Files project' });
  const uploaded = await context.request.post(`/turbo/api/maps/${map.id}/assets`, {
    headers: { ...headers, 'X-File-Name': 'notes.txt', 'Content-Type': 'application/octet-stream' }, data: Buffer.from('durable notes')
  });
  assert.equal(uploaded.status(), 201);
  const { asset } = await uploaded.json();
  const created = await api('POST', `/maps/${map.id}/nodes`, { label: 'File idea', description: 'Original notes',
    detail_view_mode: 'raw', asset_ids: [asset.id], parentNodeId: map.root_node_id, x: 320, y: 40 });
  const nodeId = created.node.id;
  const targetVersion = created.map.version;
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openNotesIn(context, { noteView: 'last' });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  await page.goto('/turbo/');
  const node = page.locator(`[data-node-id="${nodeId}"]`);
  await node.waitFor();
  const graph = () => api('GET', `/maps/${map.id}`);
  const savedNode = async () => (await graph()).nodes.find((n) => n.id === nodeId);
  const waitForNode = (exists) => waitFor(async () => {
    const data = await graph();
    return data.nodes.some((n) => n.id === nodeId) === exists;
  }, { message: `Timed out waiting for node ${nodeId} to be ${exists ? 'saved' : 'deleted'}` });
  await t.test('Reading/Source/Live remains local and creates no content versions across reload', async () => {
    const before = (await graph()).map.version;
    await node.getByRole('button', { name: 'Open node detail view', exact: true }).click();
    for (const [button, mode] of [['Reading', 'reading'], ['Source', 'source'], ['Live preview', 'live']]) {
      await page.getByRole('radio', { name: button, exact: true }).click();
      assert.equal(await page.evaluate((id) => JSON.parse(localStorage.getItem('turbo_node_view_modes'))[id], nodeId), mode);
      await page.reload();
      await node.getByRole('button', { name: 'Open node detail view', exact: true }).click();
      assert.equal(await page.getByTestId(`view-mode-${mode}`).getAttribute('aria-checked'), 'true');
      assert.equal((await graph()).map.version, before);
    }
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  });
  await t.test('failed notes save exposes retry and preserves the file references', async (t) => {
    t.after(async () => {
      const close = page.getByRole('button', { name: 'Close detail view', exact: true });
      if (await close.isVisible()) await close.click();
    });
    await node.getByRole('button', { name: 'Open node detail view', exact: true }).click();
    const route = `**/api/maps/${map.id}/nodes/${nodeId}`;
    await page.route(route, (r) => r.request().method() === 'PUT'
      ? r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary storage failure' }) }) : r.continue());
    await fillDetailNotes(page, 'Pending file notes');
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' });
    await banner.waitFor();
    assert.deepEqual((await savedNode()).asset_ids, [asset.id]);
    await openDetailTool(page, 'Node actions');
    await page.getByRole('button', { name: 'Delete idea', exact: true }).click();
    await page.getByTestId('confirm-delete-node-btn').click();
    await page.getByRole('status').filter({ hasText: 'Save pending edits before deleting' }).waitFor();
    assert.ok(await savedNode(), 'deletion must keep a node whose edits failed to save');
    await page.unroute(route);
    const retry = await holdNodeSave(t, page, route);
    const indicator = page.locator('.detail-drawer .save-indicator');
    await retrySaving(banner);
    await banner.waitFor({ state: 'hidden' });
    await indicator.filter({ hasText: 'Saving…' }).waitFor();
    assert.equal((await savedNode()).description, 'Original notes', 'hiding the retry banner does not mean the write has reached the server');
    retry.send();
    const committed = await retry.committed;
    assert.equal(committed.status, 200);
    assert.equal(committed.body.node.description, 'Pending file notes');
    assert.deepEqual(committed.body.node.asset_ids, [asset.id]);
    assert.equal(await indicator.innerText(), 'Saving…', 'the client still awaits the committed response');
    retry.acknowledge();
    await indicator.filter({ hasText: 'Changes saved' }).waitFor();
    assert.equal((await savedNode()).description, 'Pending file notes');
    assert.deepEqual((await savedNode()).asset_ids, [asset.id]);
    await retry.cleanup();
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  });
  await t.test('deletion, failed undo with retry, and mobile redo keep valid references', async () => {
    await node.click();
    const canvas = page.getByRole('region', { name: 'Mind map canvas', exact: true });
    await canvas.focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('confirm-delete-node-btn').click();
    await waitForNode(false);
    const createRoute = `**/api/maps/${map.id}/nodes`;
    await page.route(createRoute, (r) => r.request().method() === 'POST'
      ? r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Undo save failed' }) }) : r.continue());
    await page.getByTestId('hud-undo-btn').click();
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' });
    await banner.waitFor();
    await page.unroute(createRoute);
    await retrySaving(banner);
    await banner.waitFor({ state: 'hidden' });
    await waitForNode(true);
    assert.deepEqual((await savedNode()).asset_ids, [asset.id]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('hud-redo-btn').click();
    await waitForNode(false);
    await page.getByTestId('hud-undo-btn').click();
    await waitForNode(true);
    assert.deepEqual((await savedNode()).asset_ids, [asset.id]);
    const bytes = await context.request.get(asset.download_url, { headers });
    assert.equal(await bytes.text(), 'durable notes');
  });
  await t.test('version restoration and reload retain authenticated downloads', async () => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openProjectAction(page, 'Version history');
    const dialog = page.getByRole('dialog', { name: 'Version history', exact: true });
    await dialog.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).click();
    await dialog.getByRole('button', { name: `Restore version ${targetVersion}`, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual((await savedNode()).asset_ids, [asset.id]);
    assert.equal((await savedNode()).description, 'Original notes');
    await page.reload();
    await node.waitFor();
    const result = await page.evaluate(async (url) => {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem('turbo_auth_token')}` } });
      return { status: response.status, bytes: await response.text() };
    }, asset.download_url);
    assert.deepEqual(result, { status: 200, bytes: 'durable notes' });
    assert.equal((await context.request.get(asset.download_url)).status(), 401);
    assert.deepEqual(errors, []);
  });
});
