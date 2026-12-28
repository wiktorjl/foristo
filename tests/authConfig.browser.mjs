import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

test('login offers demo access only when the advertised credentials work', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-auth-config-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  const { createDatabase, databasePath } = require('../server/db.js');
  const db = createDatabase(databasePath());
  const server = await require('../server/index.js').startServer({ db });
  const { hashPassword } = require('../server/passwords.js');
  let browser;
  t.after(async () => {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const loadConfig = async () => {
    const response = page.waitForResponse('**/api/auth/config');
    await page.goto('/');
    const config = await (await response).json();
    // Wait for the config-dependent registration state to render.
    await page.getByRole('button', { name: 'Create Account', exact: true }).click();
    await page.getByText('Registration is currently closed', { exact: true }).waitFor();
    return config;
  };
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'allow_signups'").run();
  assert.equal((await loadConfig()).demoAvailable, false);
  assert.equal(await page.getByRole('button', { name: 'Explore the Demo' }).count(), 0);
  assert.equal(await page.getByText(/explore the demo below/).count(), 0);

  // The demo works only on servers that ask for it.
  process.env.TURBO_SEED_DEMO = '1';
  db.prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('test-demo', 'demo', await hashPassword('demo'), new Date().toISOString());
  assert.equal((await loadConfig()).demoAvailable, true);
  await page.getByRole('button', { name: 'Explore the Demo' }).click();
  await page.getByRole('banner', { name: 'Workspace toolbar' }).waitFor();

  // Existing databases can retain a demo account with a changed password.
  await page.evaluate(() => localStorage.removeItem('turbo_auth_token'));
  db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(await hashPassword('changed-password'), 'demo');
  assert.equal((await loadConfig()).demoAvailable, false);
  assert.equal(await page.getByRole('button', { name: 'Explore the Demo' }).count(), 0);

  // A refused sign-in says how to get back in.
  await page.getByRole('button', { name: 'Sign In', exact: true }).first().click();
  assert.equal(await page.getByText('Forgot your password?').count(), 0);
  await page.getByLabel('Username').fill('demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('demo');
  await page.getByRole('form', { name: 'Sign in' }).getByRole('button', { name: 'Sign In' }).click();
  await page.getByText('Forgot your password? Ask the person who runs this server to reset it.').waitFor();
  assert.deepEqual(errors.filter((message) => !message.includes('401')), []);
});
