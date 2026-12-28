import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openProject } from './helpers/projectActions.mjs';

const require = createRequire(import.meta.url);

// Browsers that block a site's data throw on any use of localStorage, even
// reading the property. The app then keeps the session and preferences for the
// visit only, but every part of the workspace must still work.
test('the workspace works when the browser blocks site storage', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-storage-blocked-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'assets'),
    TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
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
  const { token } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'storage-blocked', password: 'test-password' }
  })).json();
  const post = async (path, data) => {
    const response = await context.request.post(`/api${path}`, { data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${path}: ${await response.text()}`);
    return response.json();
  };
  const { map: first } = await post('/maps', { title: 'First project', rootLabel: 'First hub' });
  await post(`/maps/${first.id}/nodes`, { label: 'First idea', parentNodeId: first.root_node_id, x: 320, y: 120 });
  const { node: note } = await post(`/maps/${first.id}/nodes`, { label: 'Before logout', parentNodeId: first.root_node_id, x: 320, y: 320 });
  await post('/maps', { title: 'Second project', rootLabel: 'Second hub' });

  await context.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { configurable: true,
      get() { throw new DOMException('Access is denied for this document.', 'SecurityError'); } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  const form = page.getByRole('form', { name: 'Sign in', exact: true });
  await form.getByLabel('Username').fill('storage-blocked');
  await form.getByLabel('Password', { exact: true }).fill('test-password');
  await form.locator('button[type="submit"]').click();
  await page.locator('.mindmap-node').first().waitFor();

  await openProject(page, 'Second project');
  await page.waitForFunction(() => document.querySelector('header .project-current-name')?.textContent === 'Second project');
  await openProject(page, 'First project');
  await page.locator('.mindmap-node', { hasText: 'First idea' }).waitFor();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const view = (name) => page.getByRole('group', { name: 'Workspace view' }).getByRole('button', { name, exact: true });
  await view('Notes view').click();
  await page.locator('.notes-sidebar').waitFor();
  await view('Mind map view').click();
  await page.locator('.mindmap-node').first().waitFor();
  const signOut = async () => {
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
  };
  const notePath = `/api/maps/${first.id}/nodes/${note.id}`;
  const headers = { Authorization: `Bearer ${token}` };
  await view('Notes view').click();
  await page.getByRole('button', { name: note.label, exact: true }).click();
  await page.locator('.cm-content').click();
  const remote = await context.request.put(notePath, { headers, data: { description: 'Other tab', expectedRevision: note.content_revision } });
  assert.ok(remote.ok());
  await page.keyboard.insertText('Save');
  await view('Mind map view').click();
  await openProject(page, 'Second project');
  await page.locator('.project-current-name', { hasText: 'Second project' }).waitFor();
  await signOut();
  await page.getByText(/Your changes are not saved yet/).waitFor();
  await openProject(page, 'First project');
  await page.locator('.mindmap-node', { hasText: 'First idea' }).waitFor();
  await view('Notes view').click();
  await page.locator('.notes-tree-item', { hasText: note.label }).click();
  await page.getByRole('button', { name: 'Keep mine' }).click();
  await page.locator('.note-save-status', { hasText: 'Saved' }).waitFor();
  await page.getByRole('radio', { name: 'Live preview', exact: true }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(' before signing out');
  await signOut();
  await form.waitFor();
  const read = await context.request.get(`/api/maps/${first.id}`, { headers });
  assert.equal((await read.json()).nodes.find((node) => node.id === note.id).description, 'Save before signing out');
  assert.deepEqual(errors, []);
});
