import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { launchFiles, launchSheet, mindManagerFile, xmindFile } from './helpers/mapFiles.mjs';
import { openProjectImport } from './helpers/projectActions.mjs';
const require = createRequire(import.meta.url);

const upload = async (file) => ({ name: file.name, mimeType: '', buffer: Buffer.from(await file.arrayBuffer()) });
const markdown = (name, text) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) });
const shoot = (page, name) => process.env.TURBO_SCREENSHOT_DIR && page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `${name}.png`) });

test('maps from other apps are previewed, then imported as shown', { timeout: 120000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-file-import-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo', VITE_DEV: 'false', PORT: '0' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const options = { baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1280, height: 900 } };
  const context = await browser.newContext(options);
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'importer', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => { const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers }); assert.ok(response.ok(), await response.text()); return response.json(); };
  const signIn = (value) => { localStorage.setItem('turbo_auth_token', value.token); localStorage.setItem('turbo_theme', value.theme); };
  const open = async (target, theme = 'dark') => {
    await target.addInitScript(signIn, { token, theme });
    const page = await target.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => assert.fail(error));
    await page.goto('/turbo/');
    await page.getByRole('button', { name: 'Projects', exact: true }).waitFor();
    return page;
  };
  const page = await open(context);
  const dialog = page.getByRole('dialog', { name: 'Import project' });
  const choose = (file, on = dialog) => on.getByLabel('Xmind, MindManager').setInputFiles(file);
  const tree = dialog.getByRole('tree');
  const importButton = dialog.getByRole('button', { name: 'Import project' });

  await t.test('Xmind: the preview names what changes, and Cancel leaves nothing behind', async () => {
    await openProjectImport(page);
    await choose(await upload(xmindFile([launchSheet], launchFiles)));
    await tree.getByRole('treeitem', { name: 'Product launch' }).waitFor();
    assert.match(await dialog.innerText(), /Product launch\s+8 ideas/);
    await dialog.getByRole('region', { name: 'Will be left out' }).getByText('“flag-red” in “Research”').waitFor();
    await dialog.getByRole('region', { name: 'Will be changed' }).getByText('“Budget”').waitFor();
    assert.deepEqual(await tree.getByRole('treeitem', { name: 'Design' }).evaluate((row) => ['aria-level', 'aria-posinset', 'aria-setsize', 'aria-expanded'].map((name) => row.getAttribute(name))), ['2', '2', '4', null]);
    await shoot(page, 'import-xmind-dark');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await api('GET', '/maps')).maps.length, 1);
  });

  await t.test('the tree works with the keyboard', async () => {
    await openProjectImport(page);
    await choose(await upload(xmindFile([launchSheet], launchFiles)));
    await tree.focus();
    const active = () => tree.evaluate((list) => document.getElementById(list.getAttribute('aria-activedescendant'))?.textContent);
    await tree.press('ArrowDown');
    assert.equal(await active(), 'Research');
    await tree.press('ArrowLeft');
    assert.equal(await tree.getByRole('treeitem').count(), 5);
    await tree.press('End');
    assert.equal(await active(), 'Budget');
    await tree.press('Home');
    await tree.press('ArrowDown');
    await tree.press('ArrowRight');
    await tree.press('ArrowRight');
    assert.equal(await active(), 'Survey');
  });

  await t.test('Xmind: imports with folded branches folded, and a lost reply is safe to retry', async () => {
    const ids = [];
    await page.route('**/api/maps/import', async (route) => {
      ids.push(route.request().headers()['x-import-id']);
      if (ids.length > 1) return route.continue();
      await route.fetch();
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Lost reply."}' });
    });
    await importButton.click();
    await dialog.getByRole('alert').filter({ hasText: 'Lost reply.' }).waitFor();
    await importButton.click();
    await dialog.waitFor({ state: 'detached' });
    await page.unroute('**/api/maps/import');
    assert.equal(ids[0], ids[1]);
    const { maps } = await api('GET', '/maps');
    assert.deepEqual(maps.map((item) => item.title).sort(), ['Product launch', "importer's First Mind Map"]);
    const launch = await api('GET', `/maps/${maps.find((item) => item.title === 'Product launch').id}`);
    const node = (label) => page.locator(`[data-node-id="${launch.nodes.find((item) => item.label === label).id}"]`);
    await node('Research').waitFor();
    assert.equal(await node('Survey').count(), 0);
    assert.equal(await node('Design').count(), 1);
    await shoot(page, 'import-xmind-map');
  });

  await t.test('Markdown: dropped on the dialog, previewed and imported', async () => {
    await openProjectImport(page);
    const data = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['# Trip\n\nPack light\n\n- [ ] Tent\n- [x] Map\n  - Trails\n\n![Lake](lake.png)\n'], 'trip.md'));
      return transfer;
    });
    await dialog.dispatchEvent('drop', { dataTransfer: data });
    await tree.getByRole('treeitem', { name: 'Trails' }).waitFor();
    await dialog.getByText('1 image stored outside this file').waitFor();
    await importButton.click();
    await dialog.waitFor({ state: 'detached' });
    const trip = (await api('GET', '/maps')).maps.find((item) => item.title === 'Trip');
    const { nodes } = await api('GET', `/maps/${trip.id}`);
    const byLabel = Object.fromEntries(nodes.map((node) => [node.label, node]));
    assert.deepEqual([byLabel.Tent.task.status, byLabel.Map.task.status], ['todo', 'done']);
    assert.match(byLabel.Trip.description, /^Pack light/);
  });

  await t.test('a workbook with several sheets can be imported whole or by sheet', async () => {
    await openProjectImport(page);
    const team = { title: 'Team', rootTopic: { id: 'p', title: 'People', children: { attached: [{ id: 'ann', title: 'Ann' }] } } };
    await choose(await upload(xmindFile([launchSheet, team], launchFiles)));
    await dialog.getByText('11 ideas').waitFor();
    await dialog.getByLabel('Sheet').selectOption('Team');
    await dialog.getByText('2 ideas').waitFor();
    assert.deepEqual(await tree.getByRole('treeitem').allInnerTexts(), ['People', 'Ann']);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  await t.test('a file that cannot be imported says why, and another can follow', async () => {
    await openProjectImport(page);
    await choose({ name: 'secret.xmind', mimeType: '', buffer: Buffer.from(await xmindFile('garbled').arrayBuffer()) });
    await dialog.getByRole('alert').filter({ hasText: 'protected with a password' }).waitFor();
    assert.equal(await importButton.isDisabled(), true);
    await choose(await upload(mindManagerFile()));
    await tree.getByRole('treeitem', { name: 'Quarter' }).waitFor();
    assert.equal(await dialog.getByRole('alert').count(), 0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  await t.test('a map with thousands of ideas is read without freezing the page', async () => {
    await openProjectImport(page);
    await page.evaluate(() => { window.longest = 0; let last = performance.now(); const tick = () => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; requestAnimationFrame(tick); }; tick(); });
    await choose(markdown('big.md', Array.from({ length: 40_000 }, (_, index) => `${'  '.repeat(index % 5)}- Idea ${index}\n\n${'  '.repeat(index % 5)}  A note for it`).join('\n')));
    await dialog.getByText('40,001 ideas').waitFor({ timeout: 40000 });
    const longest = await page.evaluate(() => window.longest);
    assert.ok(longest < 1500, `the page stood still for ${Math.round(longest)} ms`);
    assert.ok(await tree.getByRole('treeitem').count() < 60);
    await tree.focus();
    await tree.press('End');
    await tree.getByRole('treeitem', { name: 'Idea 39999' }).waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  await t.test('a browser without module workers converts in the page', async () => {
    const old = await browser.newContext(options);
    await old.addInitScript(() => { window.Worker = class { constructor() { setTimeout(() => this.onerror(new Event('error', { cancelable: true })), 50); } postMessage() {} terminate() {} }; });
    const plain = await open(old);
    await openProjectImport(plain);
    const plainDialog = plain.getByRole('dialog', { name: 'Import project' });
    await choose(await upload(xmindFile([launchSheet], launchFiles)), plainDialog);
    await plainDialog.getByRole('treeitem', { name: 'Product launch' }).waitFor();
    await old.close();
  });

  await t.test('works on a phone in a light theme', async () => {
    const phone = await browser.newContext({ ...options, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const small = await open(phone, 'light');
    await openProjectImport(small);
    const sheet = small.getByRole('dialog', { name: 'Import project' });
    assert.equal(await sheet.locator('#project-import-file').getAttribute('accept'), null);
    await choose(await upload(xmindFile([launchSheet, { ...launchSheet, title: 'Copy' }], launchFiles)), sheet);
    const row = sheet.getByRole('treeitem', { name: 'Research' }).first();
    await row.waitFor();
    assert.ok((await row.boundingBox()).height >= 44);
    const count = await sheet.getByRole('treeitem').count();
    await row.tap();
    assert.equal(await row.getAttribute('aria-expanded'), 'false');
    assert.ok(await sheet.getByRole('treeitem').count() <= count);
    assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shoot(small, 'import-xmind-phone');
    const button = sheet.getByRole('button', { name: 'Import project' });
    await button.scrollIntoViewIfNeeded();
    await shoot(small, 'import-xmind-phone-end');
    await button.tap();
    await sheet.waitFor({ state: 'detached' });
    await phone.close();
  });
});
