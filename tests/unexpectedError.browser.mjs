import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

test('an unexpected error offers a reload instead of a blank page', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-unexpected-error-'));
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
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}` });
  const { token } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'unexpected-error', password: 'test-password' }
  })).json();
  const created = await context.request.post('/api/maps', { data: { title: 'Broken project' },
    headers: { Authorization: `Bearer ${token}` } });
  assert.ok(created.ok());
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);

  // A project title that is not text cannot render, whatever produced it.
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.route(/\/api\/maps\/[^/?]+$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, map: { ...body.map, title: { unexpected: true } } } });
  });
  await page.goto('/');
  const failure = page.getByRole('alert').filter({ hasText: 'Something went wrong' });
  await failure.waitFor();
  assert.equal(await failure.getByRole('button', { name: 'Reload', exact: true }).isVisible(), true);
});
