import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { detailNotesEditor, fillDetailNotes, getDetailNotesValue } from './helpers/detailTools.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { openProjectAction } from './helpers/projectActions.mjs';

const require = createRequire(import.meta.url);

// Every subtest has its own browser context and project, so three run at a time.
test('small saves, durable drafts and explicit conflict resolution', { timeout: 120_000, concurrency: 3 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-draft-recovery-'));
  process.env.TURBO_DB_PATH = join(directory, 'test.db');
  process.env.TURBO_ASSET_DIR = join(directory, 'uploads');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  const { startServer } = require('../server/index.js');
  let server, browser;
  // Before anything starts: a server left running would keep the file from ending.
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });
  server = await startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  let sequence = 0;
  const setup = async () => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
    t.after(() => context.close());
    const response = await context.request.post('/api/auth/signup', { data: { username: `drafts-${++sequence}`, password: 'a-long-test-password' } });
    assert.equal(response.status(), 201);
    const { token } = await response.json();
    const api = async (method, path, data) => {
      const response = await context.request.fetch(`/api${path}`, { method, headers: { Authorization: `Bearer ${token}` }, data });
      assert.ok(response.ok(), await response.text()); return response.json();
    };
    const { map } = await api('POST', '/maps', { title: `Draft recovery ${sequence}` });
    const { node } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Draft idea', parentNodeId: map.root_node_id, x: 350, y: 0 });
    await context.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
    const pages = [], errors = [];
    const open = async ({ expectMap = true } = {}) => {
      const page = await context.newPage(); pages.push(page); page.setDefaultTimeout(10000);
      page.on('pageerror', (error) => {
        // WebKit reports a request aborted by a reload, navigation or close as
        // an uncaught fetch error, even though the save code catches it.
        if (browserName === 'webkit' && error.message.includes('due to access control checks.')) return;
        errors.push(error.message);
      });
      await page.goto('/');
      if (expectMap) await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();
      else await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).waitFor();
      return page;
    };
    const edit = async (page) => {
      await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
      await page.getByTestId('view-mode-source').click();
      await detailNotesEditor(page).waitFor();
      await page.waitForLoadState('networkidle');
      const editor = detailNotesEditor(page);
      return {
        fill: (value) => fillDetailNotes(page, value),
        inputValue: () => getDetailNotesValue(page),
        press: (key) => editor.press(key),
        pressSequentially: async (text, options) => {
          await page.keyboard.type(text, options);
        }
      };
    };
    const saved = async () => (await api('GET', `/maps/${map.id}`)).nodes.find((row) => row.id === node.id);
    const waitSaved = (description) => waitFor(async () => (await saved())?.description === description);
    return { context, api, map, node, open, edit, saved, waitSaved, errors };
  };

  t.test('text saves use one small write and no workspace reload', async () => {
    const s = await setup(), page = await s.open(), notes = await s.edit(page);
    const requests = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request); });
    await notes.fill('');
    await notes.pressSequentially('Sixty characters should be grouped into one content update.', { delay: 10 });
    const text = await notes.inputValue();
    await notes.press('Tab');
    await s.waitSaved(text);
    assert.equal(requests.filter((request) => request.method() === 'PUT').length, 1);
    assert.equal(requests.filter((request) => request.method() === 'GET').length, 0);
    assert.deepEqual(s.errors, []);
  });

  t.test('a closed tab recovers a failed draft before replaying it', async () => {
    const s = await setup(), page = await s.open(), notes = await s.edit(page);
    await page.route(`**/api/maps/${s.map.id}/nodes/${s.node.id}`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Offline"}' }));
    await notes.fill('Recover this note after the tab closes.'); await notes.press('Tab');
    await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
    assert.notEqual((await s.saved()).description, 'Recover this note after the tab closes.');
    await page.close();
    const recovered = await s.open();
    await s.waitSaved('Recover this note after the tab closes.');
    const restoredNotes = await s.edit(recovered);
    assert.equal(await restoredNotes.inputValue(), 'Recover this note after the tab closes.');
    assert.deepEqual(s.errors, []);
  });

  t.test('another live tab keeps its own journal and conflicts preserve both choices', async () => {
    const s = await setup(), first = await s.open(), second = await s.open();
    const firstNotes = await s.edit(first), secondNotes = await s.edit(second);
    await firstNotes.fill('First device text'); await firstNotes.press('Tab'); await s.waitSaved('First device text');
    await secondNotes.fill('Second device draft'); await secondNotes.press('Tab');
    await second.getByRole('button', { name: 'Keep mine', exact: true }).waitFor();
    assert.equal(await secondNotes.inputValue(), 'Second device draft');
    assert.equal((await s.saved()).description, 'First device text');
    await second.getByRole('button', { name: 'Keep mine', exact: true }).click();
    await s.waitSaved('Second device draft');
    await firstNotes.fill('Discard this conflicting draft'); await firstNotes.press('Tab');
    await first.getByRole('button', { name: 'Take theirs', exact: true }).click();
    assert.equal(await firstNotes.inputValue(), 'Second device draft');
    await first.locator('.mindmap-viewport').focus();
    await first.keyboard.press('ControlOrMeta+z');
    assert.equal(await firstNotes.inputValue(), 'Second device draft');
    assert.deepEqual(s.errors, []);
  });

  t.test('a recovered draft whose idea was deleted remains readable until discarded', async () => {
    const s = await setup(), page = await s.open(), notes = await s.edit(page);
    await page.route(`**/api/maps/${s.map.id}/nodes/${s.node.id}`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Offline"}' }));
    await notes.fill('Text kept after deletion elsewhere'); await notes.press('Tab');
    await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
    await s.api('DELETE', `/maps/${s.map.id}/nodes/${s.node.id}`);
    await page.close();
    const recovered = await s.open();
    await recovered.getByText('Recover draft', { exact: true }).click();
    assert.match(await recovered.getByRole('textbox', { name: 'Recovered draft', exact: true }).inputValue(), /Text kept after deletion elsewhere/);
    await recovered.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await recovered.getByRole('button', { name: 'Discard draft', exact: true }).waitFor({ state: 'detached' });
    assert.deepEqual(s.errors, []);
  });

  t.test('separate abandoned drafts of one idea are both available after recovery', async () => {
    const s = await setup(), first = await s.open(), second = await s.open();
    for (const [page, text] of [[first, 'Draft from first closed tab'], [second, 'Draft from second closed tab']]) {
      const notes = await s.edit(page);
      await page.route(`**/api/maps/${s.map.id}/nodes/${s.node.id}`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Offline"}' }));
      await notes.fill(text); await notes.press('Tab');
      await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
    }
    await first.close(); await second.close();
    const recovered = await s.open();
    const notice = recovered.getByRole('alert').filter({ hasText: 'Another tab left a separate draft' });
    await notice.getByText('Recover draft', { exact: true }).click();
    const retained = await notice.getByRole('textbox', { name: 'Recovered draft', exact: true }).inputValue();
    await waitFor(async () => (await s.saved()).description.startsWith('Draft from'));
    const preserved = [(await s.saved()).description, retained];
    assert.ok(preserved.some((text) => text.includes('Draft from first closed tab')));
    assert.ok(preserved.some((text) => text.includes('Draft from second closed tab')));
    await notice.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await notice.waitFor({ state: 'hidden' });
    assert.deepEqual(s.errors, []);
  });

  t.test('structural drafts from a deleted project can be recovered and explicitly discarded', async () => {
    const s = await setup(), page = await s.open();
    await page.route(`**/api/maps/${s.map.id}/nodes`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Offline"}' }));
    await page.locator(`[data-node-id="${s.node.id}"] .node-label-text`).click();
    await page.locator('.mindmap-viewport').focus(); await page.keyboard.press('Enter');
    const label = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await label.fill('An unsaved idea from the removed project'); await label.press('Enter');
    await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
    await s.api('DELETE', `/maps/${s.map.id}`);
    await page.close();
    const recovered = await s.open({ expectMap: false });
    const notice = recovered.getByRole('alert').filter({ hasText: 'Your pending project text is preserved' });
    await notice.getByText('Recover draft', { exact: true }).click();
    assert.match(await notice.getByRole('textbox', { name: 'Recovered draft', exact: true }).inputValue(), /An unsaved idea from the removed project/);
    await notice.getByRole('button', { name: 'Discard project drafts', exact: true }).click();
    await notice.waitFor({ state: 'hidden' });
    assert.deepEqual(s.errors, []);
  });

  t.test('a missing dialog chunk preserves pending edits and reload waits for a successful save', async () => {
    const s = await setup(), page = await s.open(), notes = await s.edit(page);
    const updatePath = `**/api/maps/${s.map.id}/nodes/${s.node.id}`;
    const chunkPath = '**/assets/VersionHistoryDialog-*.js';
    await page.route(updatePath, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Offline"}' }));
    await notes.fill('This note must survive a removed deployment chunk'); await notes.press('Tab');
    await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
    await page.route(chunkPath, (route) => route.abort());
    await openProjectAction(page, 'Version history');
    const failure = page.getByRole('dialog', { name: 'Could not open dialog', exact: true });
    await failure.waitFor();
    await failure.getByRole('button', { name: 'Save and reload', exact: true }).click();
    await failure.getByRole('alert').filter({ hasText: 'Some changes could not be saved' }).waitFor();
    assert.notEqual((await s.saved()).description, 'This note must survive a removed deployment chunk');
    await failure.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await notes.inputValue(), 'This note must survive a removed deployment chunk');
    await page.unroute(updatePath); await page.unroute(chunkPath);
    await openProjectAction(page, 'Version history');
    await failure.waitFor();
    await Promise.all([
      page.waitForNavigation(),
      failure.getByRole('button', { name: 'Save and reload', exact: true }).click()
    ]);
    await page.locator(`[data-node-id="${s.map.root_node_id}"]`).waitFor();
    await s.waitSaved('This note must survive a removed deployment chunk');
    assert.deepEqual(s.errors, []);
  });
});
