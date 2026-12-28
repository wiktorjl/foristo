import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { launchBrowser } from './helpers/browser.mjs';
import { brand } from '../shared/branding.mjs';

const require = createRequire(import.meta.url);

test('the About dialog displays build/deployment details and changelog on desktop and mobile', async (t) => {
  const temporary = mkdtempSync(join(tmpdir(), 'turbo-about-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temporary, 'app.db'), TURBO_ASSET_DIR: join(temporary, 'uploads'),
    TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false', TURBO_BASE_PATH: '/apps/turbo/' });
  const server = await require('../server/index.js').startServer();
  let browser;
  t.after(async () => {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(temporary, { recursive: true, force: true });
  });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const signup = await fetch(`${baseURL}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'about-user', password: 'test-password' }) });
  const { token } = await signup.json();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL });
  await context.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/apps/turbo/');
  const open = async () => {
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: `About ${brand.name}`, exact: true }).click();
    return page.getByRole('dialog', { name: `About ${brand.name}`, exact: true });
  };
  let dialog = await open();
  const buildDisclosure = dialog.locator('.about-build-details summary');
  await buildDisclosure.waitFor();
  await dialog.getByRole('button', { name: `Close About ${brand.name}`, exact: true }).focus();
  for (let step = 0; step < 5 && !await buildDisclosure.evaluate((element) => element === document.activeElement); step++) {
    await page.keyboard.press('Shift+Tab');
  }
  assert.equal(await buildDisclosure.evaluate((element) => element === document.activeElement), true, 'Keyboard navigation reaches the metadata disclosure');
  await page.keyboard.press('Enter');
  assert.equal(await dialog.locator('.about-build-details').getAttribute('open'), '');
  await dialog.getByText('Running from source.', { exact: false }).waitFor();
  await dialog.getByRole('heading', { name: 'Changelog', exact: true }).waitFor();
  assert.match(await dialog.innerText(), /Map cards keep their creation order/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: 'Settings and account', exact: true }).evaluate((el) => el === document.activeElement), true);

  const sha = 'abcdef0123456789abcdef0123456789abcdef0123';
  const deployedAt = '2026-11-08T12:00:00.000Z';
  const imageBuiltAt = '2026-11-08T10:00:00.000Z';
  const serverStartedAt = '2026-11-09T12:00:00.000Z';
  const info = { version: '1.0.0', commitSha: sha, deployedAt, imageBuiltAt, serverStartedAt,
    changelog: '# Changelog\n\n## 2026-11-08\n\n### Added\n\n- A useful feature.\n\n### Fixed\n\n- A recent fix.',
    deployments: [{ version: '1.0.0', commitSha: sha, deployedAt, imageBuiltAt }] };
  let fail = true;
  await page.route('**/apps/turbo/api/app-info', (route) => route.fulfill(fail
    ? { status: 503, json: { error: 'Information temporarily unavailable.' } } : { json: info }));
  dialog = await open();
  await dialog.getByRole('alert').getByText('Information temporarily unavailable.').waitFor();
  fail = false;
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await dialog.getByText('Build and deployment details', { exact: true }).click();
  await dialog.getByText(sha, { exact: true }).waitFor();
  for (const value of [deployedAt, imageBuiltAt, serverStartedAt]) {
    assert.ok(await dialog.locator(`time[datetime="${value}"]`).count() > 0);
  }
  await dialog.getByText('A useful feature.', { exact: true }).waitFor();
  await dialog.getByText('A recent fix.', { exact: true }).waitFor();
  await dialog.getByText('Recent deployments', { exact: true }).click();
  await dialog.getByText(sha.slice(0, 12), { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await dialog.locator('.about-body').evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  assert.ok((await dialog.boundingBox()).width <= 390);
  const close = dialog.getByRole('button', { name: `Close About ${brand.name}`, exact: true });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await dialog.locator('.about-deployments summary').evaluate((element) => element === document.activeElement), true,
    'Reverse Tab wraps to the final disclosure, rather than skipping native summary controls');
  await page.keyboard.press('Space');
  assert.equal(await dialog.locator('.about-deployments').getAttribute('open'), null);
  await page.keyboard.press('Space');
  assert.equal(await dialog.locator('.about-deployments').getAttribute('open'), '');
  await close.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});
