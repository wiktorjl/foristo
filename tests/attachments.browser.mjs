import { openProjectAction } from './helpers/projectActions.mjs';
import { openDetailTool } from './helpers/detailTools.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { downloadName } from './helpers/input.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);

test('supporting file uploads, labels, safe downloads, history and accessible desktop/touch entry points', { timeout: 120000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-attachments-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', TURBO_ASSET_TYPES: 'text/plain,application/pdf,text/html',
    PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const signup = await context.request.post('/turbo/api/auth/signup', { data: { username: 'files-browser', password: 'test-password' } });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  async function api(method, path, data) {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  }
  const { map } = await api('POST', '/maps', { title: 'Supporting documents' });
  const { node: child } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Research idea', parentNodeId: map.root_node_id, x: 320, y: 0 });
  const graph = () => api('GET', `/maps/${map.id}`);
  const savedNode = async () => (await graph()).nodes.find((node) => node.id === child.id);
  const waitSaved = async (predicate) => {
    const deadline = Date.now() + 10000;
    while (!predicate(await savedNode())) {
      assert.ok(Date.now() < deadline, 'Attachment content did not reach the server');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  await context.addInitScript((value) => {
    localStorage.setItem('turbo_auth_token', value);
    window.downloadBlobTypes = [];
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => { window.downloadBlobTypes.push(blob.type); return create(blob); };
  }, token);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/turbo/');
  const card = page.locator(`[data-node-id="${child.id}"]`);
  const files = page.getByRole('region', { name: 'Node attachments', exact: true });
  const choose = async (entries) => {
    await openDetailTool(page, 'Images & files');
    const picking = page.waitForEvent('filechooser');
    await files.getByRole('button', { name: 'Add files', exact: true }).click();
    await (await picking).setFiles(entries);
  };
  const text = { name: 'Résumé 💡.txt', mimeType: 'text/plain', buffer: Buffer.from('Supporting research notes') };
  const pdf = { name: 'brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nResearch brief') };
  let textId, pdfId, targetVersion;
  await card.getByRole('button', { name: 'Open node detail view', exact: true }).click();

  await t.test('multiple files show state, type and size; explicit retry recovers a lost response without duplicate uploads', async () => {
    const route = `**/api/maps/${map.id}/assets`;
    await page.route(route, async (request) => {
      if (request.request().method() !== 'POST' || decodeURIComponent(request.request().headers()['x-file-name']) !== text.name) return request.continue();
      // WebKit does not show the interceptor the bytes of an uploaded file.
      await request.fetch({ postData: text.buffer });
      return request.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated lost response' }) });
    });
    await choose([text, pdf]);
    await files.getByRole('button', { name: 'Retry upload', exact: true }).waitFor();
    await waitSaved((node) => node.asset_ids.length === 1);
    const listing = await api('GET', `/maps/${map.id}/assets`);
    assert.equal(listing.assets.length, 2);
    textId = listing.assets.find((asset) => asset.name === text.name).id;
    pdfId = listing.assets.find((asset) => asset.name === pdf.name).id;
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await page.getByRole('button', { name: 'Open file uploads', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Node attachments');
    await page.unroute(route);
    await files.getByRole('button', { name: 'Retry upload', exact: true }).click();
    await waitSaved((node) => node.asset_ids.length === 2);
    assert.equal((await api('GET', `/maps/${map.id}/assets`)).assets.length, 2);
    await files.getByText(`Text · ${text.buffer.length} B · Attached`, { exact: true }).waitFor();
    await files.getByText(`PDF · ${pdf.buffer.length} B · Attached`, { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Open 2 attachments for Research idea', exact: true }).waitFor();
  });

  await t.test('an unfinished file label survives switching inspector tabs without saving the draft', async () => {
    const row = files.locator(`[data-asset-id="${textId}"]`);
    await row.getByRole('button', { name: `Rename ${text.name}`, exact: true }).click();
    await row.getByLabel('Display label', { exact: true }).fill('Draft display label');
    await openDetailTool(page, 'Notes');
    await openDetailTool(page, 'Images & files');
    assert.equal(await row.getByLabel('Display label', { exact: true }).inputValue(), 'Draft display label');
    assert.equal((await savedNode()).attachment_labels[textId], undefined, 'A tab change must not commit an unfinished explicit-save form');
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    await row.getByText(text.name, { exact: true }).first().waitFor();
  });

  await t.test('label edits use save retry and undo/redo; removing and undoing a file restores its label', async () => {
    const route = `**/api/maps/${map.id}/nodes/${child.id}`;
    await page.route(route, (request) => request.request().method() === 'PUT'
      ? request.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary save failure' }) }) : request.continue());
    const row = files.locator(`[data-asset-id="${textId}"]`);
    await row.getByRole('button', { name: `Rename ${text.name}`, exact: true }).click();
    await row.getByLabel('Display label', { exact: true }).fill('Source material');
    await row.getByRole('button', { name: 'Save label', exact: true }).click();
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' });
    await banner.waitFor();
    assert.deepEqual((await savedNode()).attachment_labels, {});
    await row.getByText('Source material', { exact: true }).waitFor();
    await page.unroute(route);
    await retrySaving(banner);
    await banner.waitFor({ state: 'hidden' });
    await waitSaved((node) => node.attachment_labels[textId] === 'Source material');
    await page.getByTestId('hud-undo-btn').click();
    await waitSaved((node) => !node.attachment_labels[textId]);
    await page.getByTestId('hud-redo-btn').click();
    await waitSaved((node) => node.attachment_labels[textId] === 'Source material');
    targetVersion = (await graph()).map.version;
    await openDetailTool(page, 'Images & files');
    await row.getByRole('button', { name: 'Remove attachment Source material', exact: true }).click();
    await waitSaved((node) => node.asset_ids.length === 1 && !node.attachment_labels[textId]);
    await page.getByTestId('hud-undo-btn').click();
    await waitSaved((node) => node.asset_ids.length === 2 && node.attachment_labels[textId] === 'Source material');
    await page.getByTestId('hud-redo-btn').click();
    await waitSaved((node) => node.asset_ids.length === 1);
    await page.getByTestId('hud-undo-btn').click();
    await waitSaved((node) => node.asset_ids.length === 2);
  });

  await t.test('downloads retry safely and preserve the original Unicode filename after a label rename', async () => {
    await openDetailTool(page, 'Images & files');
    const row = files.locator(`[data-asset-id="${textId}"]`);
    const route = `**/api/maps/${map.id}/assets/${textId}`;
    await page.route(route, (request) => request.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Download unavailable' }) }));
    await row.getByRole('button', { name: 'Download Source material', exact: true }).click();
    await row.getByRole('button', { name: 'Retry download', exact: true }).waitFor();
    await page.unroute(route);
    const downloading = page.waitForEvent('download');
    await row.getByRole('button', { name: 'Retry download', exact: true }).click();
    const download = await downloading;
    assert.equal(download.suggestedFilename(), downloadName(text.name));
    assert.deepEqual(readFileSync(await download.path()), text.buffer);
    assert.equal((await context.request.get(`/turbo/api/maps/${map.id}/assets/${textId}`)).status(), 401);
    const active = { name: 'reference.html', mimeType: 'text/html', buffer: Buffer.from('<script>window.fileExecuted=true</script>') };
    await choose(active);
    await waitSaved((node) => node.asset_ids.length === 3);
    const currentURL = page.url();
    const activeDownload = page.waitForEvent('download');
    await files.getByRole('button', { name: `Download ${active.name}`, exact: true }).click();
    const htmlDownload = await activeDownload;
    assert.equal(htmlDownload.suggestedFilename(), active.name);
    assert.deepEqual(readFileSync(await htmlDownload.path()), active.buffer);
    assert.equal(page.url(), currentURL);
    assert.equal(await page.evaluate(() => Boolean(window.fileExecuted)), false);
    assert.deepEqual(await page.evaluate(() => window.downloadBlobTypes), ['application/octet-stream', 'application/octet-stream']);
  });

  await t.test('a compact badge opens and focuses the file list with the keyboard; metadata failures have a retry', async () => {
    const close = page.getByRole('button', { name: 'Close detail view', exact: true });
    await close.focus();
    // Delay any close-time animation frames until the next keyboard target is
    // focused, reproducing slower frame scheduling without timing sleeps.
    await close.evaluate((button) => {
      const original = window.requestAnimationFrame;
      window.detailCloseFrames = [];
      window.requestAnimationFrame = (callback) => { window.detailCloseFrames.push(callback); return 0; };
      try { button.click(); } finally { window.requestAnimationFrame = original; }
    });
    await close.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.mindmap-viewport').evaluate((element) => document.activeElement === element), true,
      'closing details restores canvas focus in the close commit');
    const badge = card.getByRole('button', { name: 'Open 3 attachments for Research idea', exact: true });
    await badge.focus();
    await page.evaluate(() => {
      window.detailCloseFrames.forEach((callback) => callback(performance.now()));
      delete window.detailCloseFrames;
    });
    assert.equal(await badge.evaluate((element) => document.activeElement === element), true,
      'late close callbacks must not steal the next keyboard target');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Node attachments');
    assert.ok(await card.evaluate((element) => element.offsetHeight) <= 64);
    assert.equal(await card.getByText(text.name, { exact: true }).count(), 0);
    const route = `**/api/maps/${map.id}/assets`;
    await page.route(route, (request) => request.request().method() === 'GET'
      ? request.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Metadata unavailable' }) }) : request.continue());
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await badge.click();
    await files.getByRole('button', { name: 'Retry file list', exact: true }).waitFor();
    await page.unroute(route);
    const recovered = page.waitForResponse((response) => response.url().endsWith(`/maps/${map.id}/assets`) && response.status() === 200);
    await files.getByRole('button', { name: 'Retry file list', exact: true }).click();
    await recovered;
    await files.getByRole('button', { name: 'Retry file list', exact: true }).waitFor({ state: 'hidden' });
    await files.getByRole('button', { name: 'Download Source material', exact: true }).waitFor();
    if (process.env.TURBO_ATTACHMENT_SCREENSHOTS) await page.screenshot({ path: '/tmp/turbo-tur11-desktop.png' });
  });

  await t.test('delete/undo/redo and version restoration retain file references, labels and working downloads', async () => {
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await card.click();
    await page.getByRole('region', { name: 'Mind map canvas', exact: true }).focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('confirm-delete-node-btn').click();
    await waitSaved((node) => !node);
    await page.getByTestId('hud-undo-btn').click();
    await waitSaved((node) => node?.asset_ids.length === 3 && node.attachment_labels[textId] === 'Source material');
    await page.getByTestId('hud-redo-btn').click();
    await waitSaved((node) => !node);
    await page.getByTestId('hud-undo-btn').click();
    await waitSaved((node) => node?.asset_ids.length === 3);
    await openProjectAction(page, 'Version history');
    const history = page.getByRole('dialog', { name: 'Version history', exact: true });
    await history.getByRole('button', { name: `Select version ${targetVersion}`, exact: true }).click();
    await history.getByRole('button', { name: `Restore version ${targetVersion}`, exact: true }).click();
    await history.waitFor({ state: 'hidden' });
    await page.reload();
    await card.getByRole('button', { name: 'Open 2 attachments for Research idea', exact: true }).click();
    await files.getByRole('button', { name: 'Download Source material', exact: true }).waitFor();
    assert.deepEqual((await savedNode()).attachment_labels, { [textId]: 'Source material' });
    assert.deepEqual(new Set((await savedNode()).asset_ids), new Set([textId, pdfId]));
    const downloading = page.waitForEvent('download');
    await files.getByRole('button', { name: 'Download Source material', exact: true }).click();
    assert.deepEqual(readFileSync(await (await downloading).path()), text.buffer);
  });

  await t.test('an upload blocked by the node limit can recover after its unattached file was reclaimed', async () => {
    const route = `**/api/maps/${map.id}/assets`;
    await page.route(route, async (request) => {
      if (request.request().method() !== 'GET') return request.continue();
      const response = await request.fetch();
      const data = await response.json();
      data.limits.maxPerNode = 2;
      return request.fulfill({ response, json: data });
    });
    await choose({ ...text, name: 'limit-recovery.txt' });
    await files.getByRole('button', { name: 'Retry upload', exact: true }).waitFor();
    await files.getByText('This idea allows 2 attached files. Remove an attachment and retry.', { exact: true }).waitFor();
    assert.equal((await savedNode()).asset_ids.length, 2);
    const abandoned = (await api('GET', `/maps/${map.id}/assets`)).assets.find((asset) => asset.name === 'limit-recovery.txt');
    await api('DELETE', `/maps/${map.id}/assets/${abandoned.id}`);
    await page.unroute(route);
    await files.getByRole('button', { name: 'Retry upload', exact: true }).click();
    await waitSaved((node) => node.asset_ids.length === 3);
    const recovered = (await api('GET', `/maps/${map.id}/assets`)).assets.filter((asset) => asset.name === 'limit-recovery.txt');
    assert.equal(recovered.length, 1);
    assert.notEqual(recovered[0].id, abandoned.id);
    const row = files.locator(`[data-asset-id="${recovered[0].id}"]`);
    await row.getByRole('button', { name: 'Remove attachment limit-recovery.txt', exact: true }).click();
    await waitSaved((node) => node.asset_ids.length === 2);
  });

  await t.test('touch users open the attachment badge, upload, rename, download and remove without horizontal overflow', async () => {
    const touch = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
    try {
      await touch.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
      const mobile = await touch.newPage(); mobile.setDefaultTimeout(10000);
      mobile.on('pageerror', (error) => errors.push(error.message));
      await mobile.goto('/turbo/');
      await mobile.locator(`[data-node-id="${child.id}"]`).getByRole('button', { name: 'Open 2 attachments for Research idea', exact: true }).tap();
      const mobileFiles = mobile.getByRole('region', { name: 'Node attachments', exact: true });
      const picking = mobile.waitForEvent('filechooser');
      await mobileFiles.getByRole('button', { name: 'Add files', exact: true }).tap();
      await (await picking).setFiles({ ...text, name: 'mobile-notes.txt' });
      await waitSaved((node) => node.asset_ids.length === 3);
      const mobileAsset = (await api('GET', `/maps/${map.id}/assets`)).assets.find((asset) => asset.name === 'mobile-notes.txt');
      const row = mobileFiles.locator(`[data-asset-id="${mobileAsset.id}"]`);
      await row.getByRole('button', { name: 'Rename mobile-notes.txt', exact: true }).tap();
      await row.getByLabel('Display label', { exact: true }).fill('Mobile reference');
      await row.getByRole('button', { name: 'Save label', exact: true }).tap();
      const downloading = mobile.waitForEvent('download');
      await row.getByRole('button', { name: 'Download Mobile reference', exact: true }).tap();
      assert.equal((await downloading).suggestedFilename(), 'mobile-notes.txt');
      const dialog = mobile.getByRole('dialog', { name: 'Node Detail View', exact: true });
      assert.equal(await dialog.evaluate((element) => element.scrollWidth > element.clientWidth), false);
      if (process.env.TURBO_ATTACHMENT_SCREENSHOTS) await mobile.screenshot({ path: '/tmp/turbo-tur11-mobile.png' });
      await row.getByRole('button', { name: 'Remove attachment Mobile reference', exact: true }).tap();
      await waitSaved((node) => node.asset_ids.length === 2);
    } finally { await touch.close(); }
  });

  await t.test('version history waits for an in-flight file upload and its queued reference save', async () => {
    await page.reload();
    await card.getByRole('button', { name: 'Open 2 attachments for Research idea', exact: true }).click();
    let release, started;
    const hold = new Promise((resolve) => { release = resolve; });
    const reached = new Promise((resolve) => { started = resolve; });
    const route = `**/api/maps/${map.id}/assets`;
    await page.route(route, async (request) => {
      if (request.request().method() !== 'POST') return request.continue();
      started(); await hold; return request.continue();
    });
    await choose({ ...text, name: 'pending.txt' }); await reached;
    await files.getByRole('progressbar', { name: 'Uploading pending.txt', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await openProjectAction(page, 'Version history');
    const history = page.getByRole('dialog', { name: 'Version history', exact: true });
    await history.getByText('Loading saved versions…', { exact: true }).waitFor();
    release(); await waitSaved((node) => node.asset_ids.length === 3); await page.unroute(route);
    await history.getByRole('button', { name: `Version ${(await graph()).map.version}, current`, exact: true }).waitFor();
  });
  assert.deepEqual(errors, []);
});
