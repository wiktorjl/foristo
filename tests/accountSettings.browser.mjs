import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
const require = createRequire(import.meta.url);

test('account settings change passwords, revoke sessions and delete the confirmed account', { timeout: 60_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-account-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'app.db'), TURBO_ASSET_DIR: join(directory, 'uploads'),
    TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384', PORT: '0', VITE_DEV: 'false' });
  const { createDatabase, databasePath } = require('../server/db.js');
  const db = createDatabase(databasePath());
  const server = await require('../server/index.js').startServer({ db });
  let browser;
  t.after(async () => {
    await browser?.close(); await new Promise((done) => server.close(done)); db.close(); rmSync(directory, { recursive: true, force: true });
  });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const auth = await (await fetch(`${baseURL}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'settings-owner', password: 'original-password' }) })).json();
  const second = await (await fetch(`${baseURL}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'settings-owner', password: 'original-password' }) })).json();
  browser = await launchBrowser();
  const page = await browser.newPage({ baseURL });
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); t.diagnostic(error.message); });
  await page.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), auth.token);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
  await page.getByRole('button', { name: 'Account settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Account · settings-owner' });
  await dialog.locator('.account-sessions li').filter({ hasText: 'Other session' }).waitFor();
  await dialog.getByLabel('Current password', { exact: true }).first().fill('original-password');
  await dialog.getByLabel('New password', { exact: true }).fill('replacement-password');
  await dialog.getByRole('button', { name: 'Change password', exact: true }).click();
  await dialog.getByRole('status').filter({ hasText: 'Password changed' }).waitFor();
  assert.equal((await fetch(`${baseURL}/api/auth/me`, { headers: { Authorization: `Bearer ${second.token}` } })).status, 401);
  await dialog.getByLabel('Current password', { exact: true }).last().fill('replacement-password');
  await dialog.getByLabel('Type settings-owner to confirm').fill('settings-owner');
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByRole('button', { name: 'Sign In', exact: true }).first().waitFor();
  assert.equal(db.prepare('SELECT 1 FROM users WHERE id = ?').get(auth.user.id), undefined);
  assert.deepEqual(errors, []);
});
