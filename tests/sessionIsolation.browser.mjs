import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

test('other-tab account changes replace the workspace and logout clears private content', { timeout: 30_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-session-review-'));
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
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}` });
  const accounts = [];
  for (const username of ['session-owner-a', 'session-owner-b']) {
    const signup = await context.request.post('/api/auth/signup', { data: { username, password: 'test-password' } });
    assert.equal(signup.status(), 201);
    const account = await signup.json();
    const response = await context.request.post('/api/maps', {
      headers: { Authorization: `Bearer ${account.token}` }, data: { title: `${username} private project`, rootLabel: username }
    });
    assert.equal(response.status(), 201);
    accounts.push({ ...account, ...(await response.json()) });
  }
  const otherTab = await context.newPage();
  await otherTab.goto('/healthz');
  await otherTab.evaluate((token) => localStorage.setItem('turbo_auth_token', token), accounts[0].token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.locator(`[data-node-id="${accounts[0].map.root_node_id}"]`).waitFor();

  await otherTab.evaluate((token) => localStorage.setItem('turbo_auth_token', token), accounts[1].token);
  await page.locator(`[data-node-id="${accounts[1].map.root_node_id}"]`).waitFor();
  assert.equal(await page.locator(`[data-node-id="${accounts[0].map.root_node_id}"]`).count(), 0);
  assert.equal(await page.getByText('session-owner-a private project', { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('turbo_auth_token')), accounts[1].token);

  await otherTab.evaluate(() => localStorage.removeItem('turbo_auth_token'));
  await page.getByRole('form', { name: 'Sign in', exact: true }).waitFor();
  assert.equal(await page.locator('.mindmap-node').count(), 0);
  assert.deepEqual(errors, []);
});
