import { openProjectImport, openProjectExport } from './helpers/projectActions.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { PNG } from './helpers/transferApi.mjs';
const require = createRequire(import.meta.url);

test('images in notes survive export and import, and the dialogs say what is missing', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-transfer-notices-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', VITE_DEV: 'false', PORT: '0' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'notices', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers });
    assert.ok(response.ok(), await response.text()); return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Pictures', rootLabel: 'Root' });
  const upload = async (name) => (await (await context.request.post(`/api/maps/${map.id}/assets`, {
    headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-File-Name': name }, data: PNG })).json()).asset;
  const kept = await upload('kept.png');
  const gone = await upload('gone.png');
  await api('PUT', `/maps/${map.id}/nodes/${map.root_node_id}`, { detail_view_mode: 'reading',
    description: `![kept](turbo-asset://${kept.id})\n\n![gone](turbo-asset://${gone.id})` });
  rmSync(join(temp, 'files', `${gone.id}.blob`));
  await context.addInitScript((value) => { localStorage.setItem('turbo_auth_token', value); }, token);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  await page.goto('/');
  await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();

  await openProjectExport(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download OPML' }).click();
  const exported = readFileSync(await (await download).path());
  const finished = page.getByRole('dialog', { name: 'Project exported, with notes' });
  await finished.getByText('“gone” in “Root”').waitFor();
  assert.equal(await finished.getByRole('button', { name: 'Done' }).evaluate((el) => el === document.activeElement), true);
  await finished.press('Escape');
  await finished.waitFor({ state: 'detached' });

  await api('DELETE', `/maps/${map.id}`);
  await page.reload();
  await openProjectImport(page);

  // Correcting a refused file and retrying must not look like a server failure.
  const outline = join(temp, 'outline.opml');
  writeFileSync(outline, '# not an outline');
  const chooser = async () => {
    const opened = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Choose file' }).click();
    await (await opened).setFiles(outline);
  };
  const importButton = page.getByRole('dialog', { name: 'Import project' }).getByRole('button', { name: 'Import project' });
  await chooser();
  await importButton.click();
  await page.getByRole('alert').filter({ hasText: 'This file is plain text or Markdown.' }).waitFor();
  writeFileSync(outline, '<opml version="2.0"><head><title>Corrected</title></head><body><outline text="Corrected"/></body></opml>');
  await importButton.click();
  // Chromium and WebKit refuse the changed file; Firefox reads the new content.
  const changed = page.getByRole('alert').filter({ hasText: '“outline.opml” has changed or moved since you chose it.' });
  const corrected = page.getByRole('dialog', { name: 'Import project' });
  await Promise.race([changed.waitFor(), corrected.waitFor({ state: 'detached' })]);
  if (await changed.isVisible()) {
    assert.equal(await importButton.isDisabled(), true);
    await chooser();
    await importButton.click();
    await corrected.waitFor({ state: 'detached' });
  }
  const { maps: [correctedMap] } = await api('GET', '/maps');
  assert.equal(correctedMap.title, 'Corrected');
  await api('DELETE', `/maps/${correctedMap.id}`);
  await page.reload();
  await openProjectImport(page);
  await page.getByLabel(/^Xmind, MindManager/).setInputFiles({ name: 'pictures.opml', mimeType: 'text/x-opml', buffer: exported });
  await page.getByRole('dialog', { name: 'Import project' }).getByRole('button', { name: 'Import project' }).click();
  const imported = page.getByRole('dialog', { name: 'Project imported, with notes' });
  await imported.getByText('“gone” in “Root”').waitFor();
  await imported.getByRole('button', { name: 'Done' }).click();
  await imported.waitFor({ state: 'detached' });
  const [project] = (await api('GET', '/maps')).maps;
  await page.locator(`[data-node-id="${project.root_node_id}"]`).dblclick();
  const image = page.locator('img.md-image').first();
  await image.waitFor();
  assert.equal(await image.evaluate((el) => el.decode().then(() => el.naturalWidth)), 1, 'the picture shows in the imported project');
});
