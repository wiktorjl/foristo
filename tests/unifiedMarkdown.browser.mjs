import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNotesIn } from './helpers/noteViews.mjs';
import { launchBrowser } from './helpers/browser.mjs';
import { pasteFiles } from './helpers/input.mjs';
import { detailNotesEditor, fillDetailNotes, getDetailNotesSelection, getDetailNotesValue, openDetailTool } from './helpers/detailTools.mjs';

const require = createRequire(import.meta.url);

// Valid 1x1 transparent PNG
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('unified Live Preview in idea details, [[links]] autocomplete & backlinks, and pasted images in Notes', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-unified-md-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'uploads');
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
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();

  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 960 } });
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'unified-md', password: 'test-password' } });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };

  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, headers, data });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };

  const { map } = await api('POST', '/maps', { title: 'Unified Workspace', rootLabel: 'Product Launch' });
  const { node: alpha } = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Launch Checklist', description: '', parentNodeId: map.root_node_id, x: 320, y: -100
  });
  await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Pricing Strategy', description: 'Tiered plans for launch.', parentNodeId: map.root_node_id, x: 320, y: 120
  });

  await openNotesIn(context, { newNoteView: 'live', noteView: 'live' });
  await context.addInitScript((authToken) => {
    localStorage.setItem('turbo_auth_token', authToken);
  }, token);

  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await page.locator('.mindmap-node').first().waitFor();

  const openDetails = async (nodeId) => {
    await page.locator(`[data-node-id="${nodeId}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await page.locator('#node-detail-view').waitFor();
  };

  await t.test('idea details use the Live preview / Source / Reading editor with Ctrl+E toggle', async () => {
    await openDetails(alpha.id);
    assert.equal(await page.getByTestId('view-mode-live').getAttribute('aria-checked'), 'true');
    await fillDetailNotes(page, '# Launch Plan\n\n- [ ] Ship v1.1.23\n\nReady to go.');
    // Move cursor to the last line so the heading renders as Live preview.
    await page.locator('#detail-node-label').focus();
    await page.locator('[data-testid="detail-note-editor"] .cm-md-h1').waitFor();

    await page.getByTestId('view-mode-source').click();
    assert.equal(await page.getByTestId('view-mode-source').getAttribute('aria-checked'), 'true');
    assert.match(await getDetailNotesValue(page), /# Launch Plan/);
    await page.keyboard.press('ControlOrMeta+a');
    const selected = await getDetailNotesSelection(page);
    assert.equal(selected.focused, true, 'Source mode focuses the editor for editing shortcuts');
    assert.deepEqual([selected.from, selected.to], [0, selected.value.length]);

    await detailNotesEditor(page).focus();
    await page.keyboard.press('Control+e');
    assert.equal(await page.getByTestId('view-mode-reading').getAttribute('aria-checked'), 'true');
    await page.getByTestId('detail-markdown-view').getByRole('heading', { name: 'Launch Plan', exact: true }).waitFor();

    await page.keyboard.press('Control+e');
    assert.equal(await page.getByTestId('view-mode-source').getAttribute('aria-checked'), 'true');
    await page.getByTestId('view-mode-live').click();
  });

  await t.test('[[ autocomplete inserts links in idea details, navigates, and populates Links tab & backlinks', async () => {
    const editor = detailNotesEditor(page);
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\nSee [[Pric');

    const listbox = page.getByRole('listbox', { name: 'Link to a note or idea', exact: true });
    await listbox.waitFor();
    const option = listbox.getByRole('option', { name: /Pricing Strategy/ });
    await option.waitFor();
    await page.keyboard.press('Enter');
    await listbox.waitFor({ state: 'hidden' });

    assert.match(await getDetailNotesValue(page), /\[\[Pricing Strategy\]\]/);
    await page.keyboard.press('Enter');

    // Click the rendered wikilink in Live preview to navigate straight to Pricing Strategy.
    const renderedLink = page.locator('[data-testid="detail-note-editor"] .cm-md-wikilink[data-rendered]').filter({ hasText: 'Pricing Strategy' });
    await renderedLink.waitFor();
    await renderedLink.click();
    await page.waitForFunction(() => document.querySelector('#detail-node-label')?.value === 'Pricing Strategy');

    // Backlink appears in Pricing Strategy's Links tab and jumps back to Launch Checklist.
    await openDetailTool(page, 'Connections');
    const backlinkChip = page.locator('#detail-connections-panel button.connected-node-chip').filter({ hasText: 'LINKED FROM' }).filter({ hasText: 'Launch Checklist' });
    await backlinkChip.waitFor();
    await backlinkChip.click();
    await page.waitForFunction(() => document.querySelector('#detail-node-label')?.value === 'Launch Checklist');

    // Outgoing Markdown link appears in Launch Checklist's Links tab.
    await openDetailTool(page, 'Connections');
    const outgoingChip = page.locator('#detail-connections-panel button.connected-node-chip').filter({ hasText: 'LINKS TO' }).filter({ hasText: 'Pricing Strategy' });
    await outgoingChip.waitFor();
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  });

  await t.test('Notes supports [[ autocomplete, creating linked notes, and footer backlinks', async () => {
    await page.getByRole('button', { name: 'Notes view', exact: true }).click();
    await page.getByRole('navigation', { name: 'Folders and notes', exact: true }).getByRole('button', { name: 'Pricing Strategy', exact: true }).click();

    // Footer backlink from Launch Checklist appears in Notes view too.
    const footerBacklink = page.locator('.note-backlinks .note-backlink-chip').filter({ hasText: 'Launch Checklist' });
    await footerBacklink.waitFor();

    const noteEditor = page.locator('[data-testid="note-editor"] .cm-content');
    await noteEditor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\nDraft [[Press Kit');

    const listbox = page.getByRole('listbox', { name: 'Link to a note or idea', exact: true });
    await listbox.waitFor();
    await listbox.getByRole('option', { name: /Create note “Press Kit”/ }).click();
    await listbox.waitFor({ state: 'hidden' });

    await page.keyboard.press('Enter');
    const unresolved = page.locator('[data-testid="note-editor"] .cm-md-wikilink-unresolved[data-rendered]').filter({ hasText: 'Press Kit' });
    await unresolved.waitFor();
    await unresolved.click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Press Kit');
  });

  await t.test('pasting a PNG into Notes uploads, renders inline in Live preview and Reading, and protects the asset', async () => {
    const noteEditor = page.locator('[data-testid="note-editor"] .cm-content');
    await noteEditor.click();

    const uploadPromise = page.waitForResponse((res) => res.url().includes(`/api/maps/${map.id}/assets`) && res.request().method() === 'POST');
    await pasteFiles(noteEditor, [{ name: 'launch-banner.png', type: 'image/png', bytes: Buffer.from(TINY_PNG_BASE64, 'base64') }]);

    const uploadRes = await uploadPromise;
    assert.equal(uploadRes.status(), 201);
    const { asset } = await uploadRes.json();

    // The image is inserted after the upload; a key pressed before that would go ahead of it.
    await page.waitForFunction((assetId) => document.querySelector('[data-testid="note-editor"] .cm-content').cmTile.root.view.state.doc.toString().includes(assetId), asset.id);
    // Move cursor to a new line so Live preview renders the pasted image widget.
    await page.keyboard.press('Enter');
    await page.keyboard.type('Caption below image.');
    const liveImg = page.locator('[data-testid="note-editor"] img.cm-md-image');
    await liveImg.waitFor();
    assert.match(await liveImg.getAttribute('src'), /^blob:/);

    // Switch to Reading mode and verify the authenticated image renders there too.
    await page.getByRole('radio', { name: 'Reading', exact: true }).click();
    const readingImg = page.locator('[data-testid="note-reader"] img.md-image');
    await readingImg.waitFor();
    assert.match(await readingImg.getAttribute('src'), /^blob:/);

    // Wait for save, then verify the server protects the referenced asset from deletion.
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    const del = await context.request.delete(`/api/maps/${map.id}/assets/${asset.id}`, { headers });
    assert.equal(del.status(), 409);
  });

  assert.deepEqual(errors, []);
});
