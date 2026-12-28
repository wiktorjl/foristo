import { openProjectAction, openProjectImport, openProjectExport } from './helpers/projectActions.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { downloadName } from './helpers/input.mjs';
import { waitFor } from './helpers/waitFor.mjs';
const require = createRequire(import.meta.url);

test('project transfer downloads saved content, imports files, retries safely and works on mobile', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-transfer-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', VITE_DEV: 'false', PORT: '0' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'transfers', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers });
    assert.ok(response.ok(), await response.text()); return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Transfer project', rootLabel: 'Root' });
  const bytes = Buffer.from('Supporting text 🗺\n');
  const upload = await context.request.post(`/turbo/api/maps/${map.id}/assets`, { headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'notes.txt' }, data: bytes });
  const { asset } = await upload.json();
  await api('PUT', `/maps/${map.id}/nodes/${map.root_node_id}`, { description: 'Root notes for Markdown', asset_ids: [asset.id], attachment_labels: { [asset.id]: 'Research' } });
  await context.addInitScript((token) => { localStorage.setItem('turbo_auth_token', token); }, token);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = [];
  const exportRequests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (/\/export(?:\?|$)/.test(request.url())) exportRequests.push(request); });
  await page.goto('/turbo/');
  await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();
  const settings = page.getByRole('button', { name: 'Settings and account', exact: true });
  const open = async (name) => {
    if (name === 'Import project') await openProjectImport(page);
    else await openProjectAction(page, name);
    const dialog = page.getByRole('dialog', { name, exact: true });
    await dialog.waitFor(); return dialog;
  };
  await t.test('export is available beside import in the project switcher', async () => {
    await openProjectExport(page);
    const dialog = page.getByRole('dialog', { name: 'Export project', exact: true });
    await dialog.waitFor();
    await dialog.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  });
  let exported;
  await t.test('export waits for pending saves, traps focus and downloads a self-contained OPML file', async () => {
    let release, entered;
    const held = new Promise((resolve) => { release = resolve; });
    const started = new Promise((resolve) => { entered = resolve; });
    const route = `**/api/maps/${map.id}`;
    await page.route(route, async (request) => {
      if (request.request().method() === 'PUT') { entered(); await held; }
      await request.continue();
    });
    await openProjectAction(page, 'Rename current project');
    const title = page.getByRole('textbox', { name: 'Project name', exact: true });
    await title.fill('Saved & exported'); await title.press('Enter');
    await started;
    try {
      const dialog = await open('Export project');
      await dialog.getByRole('button', { name: 'Download OPML' }).focus();
      await page.keyboard.press('Tab');
      assert.equal(await dialog.getByRole('radio', { name: /OPML project/ }).evaluate((el) => el === document.activeElement), true);
      const download = page.waitForEvent('download');
      await dialog.getByRole('button', { name: 'Download OPML' }).click();
      await dialog.getByRole('status').waitFor();
      assert.equal(exportRequests.length, 0, 'the snapshot must wait for the pending rename');
      assert.equal(await dialog.getByRole('button', { name: 'Cancel' }).isDisabled(), true);
      release();
      const result = await download;
      assert.equal(result.suggestedFilename(), downloadName('Saved & exported.opml'));
      exported = readFileSync(await result.path());
      assert.match(exported.toString(), /<title>Saved &amp; exported<\/title>/);
      assert.match(exported.toString(), /name="notes.txt"/);
      assert.ok(exported.includes(Buffer.from(bytes.toString('base64'))));
      await dialog.waitFor({ state: 'detached' });
      assert.equal(exportRequests.length, 1);
    } finally { release(); await page.unroute(route); }
  });

  await t.test('markdown export downloads every idea and note as one text file', async () => {
    await openProjectExport(page);
    const dialog = page.getByRole('dialog', { name: 'Export project', exact: true });
    await dialog.getByRole('radio', { name: /Markdown notes/ }).check();
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download Markdown' }).click();
    const result = await download;
    assert.equal(result.suggestedFilename(), downloadName('Saved & exported.md'));
    const text = readFileSync(await result.path(), 'utf8');
    assert.match(text, /^# Saved & exported/m);
    assert.match(text, /Root notes for Markdown/);
    assert.match(text, /\*\*Files:\*\* Research \(notes\.txt\)/);
    assert.match(text, /## Root/);
    await dialog.waitFor({ state: 'detached' });
  });

  await t.test('failed saves block exports and can be retried from the same dialog', async () => {
    const exportCount = exportRequests.length;
    const route = `**/api/maps/${map.id}`;
    await page.route(route, (request) => request.request().method() === 'PUT'
      ? request.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Save unavailable' }) }) : request.continue());
    await openProjectAction(page, 'Rename current project');
    const input = page.getByRole('textbox', { name: 'Project name', exact: true });
    await input.fill('Retry project'); await input.press('Enter');
    const dialog = await open('Export project');
    await dialog.getByRole('button', { name: 'Download OPML' }).click();
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /could not be saved/);
    assert.equal(exportRequests.length, exportCount, 'a failed save must block the export');
    await page.unroute(route);
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download OPML' }).click();
    await download;
    await dialog.waitFor({ state: 'detached' });
  });

  await t.test('bad files show errors and retry after a lost success creates only one project', async () => {
    const count = (await api('GET', '/maps')).maps.length;
    const dialog = await open('Import project');
    assert.equal(await dialog.getByRole('button', { name: 'Import project' }).isDisabled(), true);
    await dialog.getByText('Up to 1.5 GiB, including files.', { exact: false }).waitFor();
    const imports = [];
    const recordImport = (request) => { if (request.url().endsWith('/api/maps/import')) imports.push(request); };
    page.on('request', recordImport);
    const oversized = join(temp, 'large.opml');
    writeFileSync(oversized, '');
    truncateSync(oversized, 1.5 * 1024 ** 3 + 1); // Sparse: it takes no disk space.
    await dialog.getByLabel(/^Xmind, MindManager/).setInputFiles(oversized);
    await dialog.getByRole('button', { name: 'Import project' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Choose an OPML file of at most 1.5 GiB, including attachments.' }).waitFor();
    page.off('request', recordImport);
    assert.equal(imports.length, 0, 'an oversized file must not be uploaded');
    await dialog.getByLabel(/^Xmind, MindManager/).setInputFiles({ name: 'invalid.opml', mimeType: 'text/x-opml', buffer: Buffer.from('<bad/>') });
    await dialog.getByRole('button', { name: 'Import project' }).click();
    await dialog.getByRole('alert').waitFor();
    assert.equal((await api('GET', '/maps')).maps.length, count);
    await dialog.getByLabel(/^Xmind, MindManager/).setInputFiles({ name: 'project.opml', mimeType: 'text/x-opml', buffer: exported });
    const ids = [];
    await page.route('**/api/maps/import', async (route) => {
      ids.push(route.request().headers()['x-import-id']);
      // WebKit does not show the interceptor the bytes of an uploaded file.
      await route.fetch({ postData: exported });
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Lost response. Retry import.' }) });
    });
    await dialog.getByRole('button', { name: 'Import project' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Lost response' }).waitFor();
    assert.equal((await api('GET', '/maps')).maps.length, count + 1);
    await page.unroute('**/api/maps/import');
    const request = page.waitForRequest('**/api/maps/import');
    await dialog.getByRole('button', { name: 'Import project' }).click();
    assert.equal((await request).headers()['x-import-id'], ids[0]);
    await dialog.waitFor({ state: 'detached' });
    const listing = await api('GET', '/maps');
    assert.equal(listing.maps.length, count + 1);
    const imported = listing.maps.find((project) => project.title === 'Saved & exported');
    await page.locator(`[data-node-id="${imported.root_node_id}"]`).waitFor();
    const graph = await api('GET', `/maps/${imported.id}`);
    const node = graph.nodes.find((node) => node.is_root);
    const response = await context.request.get(`/turbo/api/maps/${imported.id}/assets/${node.asset_ids[0]}`, { headers });
    assert.deepEqual(await response.body(), bytes);
    assert.equal(node.attachment_labels[node.asset_ids[0]], 'Research');
  });

  await t.test('mobile and an empty workspace can import; cancel restores focus', async () => {
    for (const project of (await api('GET', '/maps')).maps) await api('DELETE', `/maps/${project.id}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await waitFor(async () => await settings.isVisible());
    const dialog = await open('Import project');
    const box = await dialog.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844);
    if (process.env.TURBO_SCREENSHOT_DIR) {
      mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, 'project-import-mobile.png') });
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.getByRole('button', { name: 'Projects', exact: true }).evaluate((el) => el === document.activeElement), true,
      'Canceling returns focus to the project switcher button');
    await open('Import project');
    await dialog.getByLabel(/^Xmind, MindManager/).setInputFiles({ name: 'project.opml', mimeType: 'text/x-opml', buffer: exported });
    await dialog.getByRole('button', { name: 'Import project' }).click();
    await dialog.waitFor({ state: 'detached' });
    const listing = await api('GET', '/maps');
    assert.equal(listing.maps.length, 1);
    await page.locator(`[data-node-id="${listing.maps[0].root_node_id}"]`).waitFor();
    await open('Export project');
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('dialog', { name: 'Export project' }).press('Escape');
  });
  assert.deepEqual(errors, []);
});
