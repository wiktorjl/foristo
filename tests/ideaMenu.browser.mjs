import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

test('the idea menu opens by right click and keyboard, and acts on its idea', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-idea-menu-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await createRequire(import.meta.url)('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1400, height: 900 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'menu-browser', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Menu' });
  const { node } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Alpha', parentNodeId: map.root_node_id, x: 420, y: 0 });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const card = page.locator(`[data-node-id="${node.id}"]`);
  const menu = page.getByRole('menu', { name: 'Actions for Alpha' });

  await card.click({ button: 'right' });
  await menu.waitFor();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Add siblingEnter');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });

  // Focus is back on the map, so the menu key opens it again beside the idea.
  await page.keyboard.press('Shift+F10');
  await menu.waitFor();
  await menu.getByRole('menuitem', { name: /^Star/ }).click();
  await assert.doesNotReject(async () => {
    const deadline = Date.now() + 8000;
    while (!(await api('GET', `/maps/${map.id}`)).nodes.find((item) => item.id === node.id).is_starred) {
      if (Date.now() > deadline) throw new Error('the star was not saved');
      await page.waitForTimeout(50);
    }
  });
  await card.click({ button: 'right' });
  await page.mouse.click(700, 800);
  await menu.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});
