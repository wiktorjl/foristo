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
import { lastMapKey } from '../src/utils/mapViewPreference.mjs';

const require = createRequire(import.meta.url);

// Every subtest has its own browser context and project, so three run at a time.
test('refused, interrupted and repeated saves keep every edit and recover by themselves', { timeout: 300_000, concurrency: 3 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-save-resilience-'));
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
  // One account: sign-ups are rate limited, and every test has its own project.
  const signup = await fetch(`${baseURL}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'resilience', password: 'a-long-test-password' }) });
  assert.equal(signup.status, 201);
  const { token, user } = await signup.json();
  let sequence = 0;
  const setup = async () => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
    t.after(() => context.close());
    const api = async (method, path, data) => {
      const response = await context.request.fetch(`/api${path}`, { method, headers: { Authorization: `Bearer ${token}` }, data });
      assert.ok(response.ok(), await response.text()); return response.json();
    };
    const { map } = await api('POST', '/maps', { title: `Resilience ${++sequence}` });
    const { node } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Draft idea', parentNodeId: map.root_node_id, x: 350, y: 0 });
    await context.addInitScript(({ token, lastMap, mapId }) => {
      localStorage.setItem('turbo_auth_token', token);
      // The account has the other subtests' projects too; open this one first.
      if (!localStorage.getItem(lastMap)) localStorage.setItem(lastMap, mapId);
    }, { token, lastMap: lastMapKey(user.id), mapId: map.id });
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
    const waitSaved = (description, options) => waitFor(async () => (await saved())?.description === description, options);
    return { context, api, user, map, node, open, edit, saved, waitSaved, errors };
  };

  // The browser and the desktop app both ask before closing when this is true.
  const warnsOnClose = (page) => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

  t.test('a long title pasted on the map is cut to the limit and saves', async () => {
    const s = await setup(), page = await s.open();
    await page.locator(`[data-node-id="${s.node.id}"] .node-label-text`).click();
    await page.locator('.mindmap-viewport').focus(); await page.keyboard.press('F2');
    const label = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await label.selectText();
    await page.keyboard.insertText('x'.repeat(600));
    await label.press('Enter');
    await waitFor(async () => (await s.saved()).label === 'x'.repeat(512));
    assert.deepEqual(s.errors, []);
  });

  t.test('an idea stuck since 1.1.26 saves its notes, names the refused title and accepts a shorter one', async () => {
    const s = await setup();
    const title = 'A title that was pasted from a document '.repeat(15);
    // The journal 1.1.26 left behind: the refused title, then notes queued after it.
    const seed = await s.context.newPage();
    await seed.goto('/healthz');
    await seed.evaluate(async ({ accountId, mapId, nodeId, revision, title }) => {
      const opening = indexedDB.open('turbo-pending-edits', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('drafts', { keyPath: 'key' });
      await new Promise((resolve, reject) => { opening.onsuccess = resolve; opening.onerror = () => reject(opening.error); });
      const scope = `${location.origin}/|${accountId}|content`;
      const transaction = opening.result.transaction('drafts', 'readwrite');
      transaction.objectStore('drafts').put({ key: `${scope}|old-tab`, scope, owner: 'old-tab', updatedAt: Date.now() - 120_000, records: [{
        id: nodeId, mapId, patch: { description: 'Notes typed after the title' }, options: { expectedRevision: revision },
        batch: { patch: { label: title }, options: { expectedRevision: revision, operationId: 'operation-from-1126' } } }] });
      await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error); });
      opening.result.close();
    }, { accountId: s.user.id, mapId: s.map.id, nodeId: s.node.id, revision: (await s.saved()).content_revision, title });
    await seed.close();

    const page = await s.open();
    await s.waitSaved('Notes typed after the title');
    const notice = page.getByRole('alert').filter({ hasText: 'A title that was pasted' });
    await notice.filter({ hasText: `Its title has ${title.length} characters, and the limit is 512.` }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Retry saving', exact: true }).count(), 0, 'no retry that cannot help');
    await page.locator(`[data-node-id="${s.node.id}"] .node-label-text`).click();
    await page.locator('.mindmap-viewport').focus(); await page.keyboard.press('F2');
    const label = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await label.fill('Short title'); await label.press('Enter');
    await waitFor(async () => (await s.saved()).label === 'Short title');
    await notice.waitFor({ state: 'detached' });
    assert.equal((await s.saved()).description, 'Notes typed after the title');
    assert.deepEqual(s.errors, []);
  });

  t.test('discarding a refused change shows the saved copy again', async () => {
    const s = await setup(), page = await s.open(), notes = await s.edit(page);
    const path = `**/api/maps/${s.map.id}/nodes/${s.node.id}`;
    await page.route(path, (route) => route.fulfill({ status: 413, contentType: 'application/json',
      body: JSON.stringify({ error: 'This project has reached its text limit.', code: 'TEXT_LIMIT' }) }));
    await notes.fill('Refused notes'); await notes.press('Tab');
    const notice = page.getByRole('alert').filter({ hasText: 'This project has reached its text limit.' });
    await notice.filter({ hasText: 'Draft idea' }).waitFor();
    await notice.getByText('Recover draft', { exact: true }).click();
    assert.match(await notice.getByRole('textbox', { name: 'Recovered draft', exact: true }).inputValue(), /Refused notes/);
    assert.equal(await warnsOnClose(page), true, 'a refused change is not saved');
    await notice.getByRole('button', { name: 'Discard this change', exact: true }).click();
    await notice.waitFor({ state: 'detached' });
    await waitFor(async () => !(await warnsOnClose(page)));
    await waitFor(async () => (await notes.inputValue()) === '');
    assert.deepEqual(s.errors, []);
  });

  const journaled = (page, text) => waitFor(() => page.evaluate(async (text) => {
    const opening = indexedDB.open('turbo-pending-edits', 1);
    await new Promise((resolve) => { opening.onsuccess = resolve; });
    const reading = opening.result.transaction('drafts').objectStore('drafts').getAll();
    await new Promise((resolve) => { reading.onsuccess = resolve; });
    opening.result.close();
    return JSON.stringify(reading.result).includes(text);
  }, text), { message: `“${text}” in the journal` });

  for (const leave of ['reload', 'navigate', 'close']) {
    t.test(`words typed right before a ${leave} are kept`, async () => {
      const s = await setup(), page = await s.open(), notes = await s.edit(page);
      let online = false;
      await s.context.route(`**/api/maps/${s.map.id}/**`, (route) => online || route.request().method() === 'GET'
        ? route.continue() : route.abort('internetdisconnected'));
      await notes.fill('First words');
      await journaled(page, 'First words');
      await notes.press('End');
      await page.keyboard.insertText(' and the last ones');
      if (leave === 'reload') await page.reload();
      else if (leave === 'navigate') await page.goto('/healthz');
      await page.close();
      online = true;
      await s.open();
      await s.waitSaved('First words and the last ones');
      assert.deepEqual(s.errors, []);
    });
  }

  const addIdea = async (page, parentId, name) => {
    await page.locator(`[data-node-id="${parentId}"] .node-label-text`).click();
    await page.locator('.mindmap-viewport').focus(); await page.keyboard.press('Tab');
    const label = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await label.fill(name); await label.press('Enter');
    return page.locator('.mindmap-node.selected').getAttribute('data-node-id');
  };
  const editNotes = async (page, id, text) => {
    await page.locator(`[data-node-id="${id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await page.getByTestId('view-mode-source').click();
    await detailNotesEditor(page).waitFor();
    await fillDetailNotes(page, text);
  };

  for (const reopen of [false, true]) {
    t.test(`an idea whose create reply was lost keeps the notes typed since${reopen ? ' after reopening' : ''}`, async () => {
      const s = await setup(), page = await s.open();
      let online = false;
      await s.context.route(`**/api/maps/${s.map.id}/**`, async (route) => {
        if (online || route.request().method() === 'GET') return route.continue();
        if (route.request().method() === 'POST') await route.fetch();
        return route.abort('internetdisconnected');
      });
      const id = await addIdea(page, s.node.id, 'Meeting');
      await editNotes(page, id, 'Decisions made in the meeting');
      await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
      let current = page;
      await journaled(page, 'Decisions made in the meeting');
      if (reopen) { await page.close(); online = true; current = await s.open(); }
      else { online = true; await page.evaluate(() => window.dispatchEvent(new Event('online'))); }
      await waitFor(async () => (await s.api('GET', `/maps/${s.map.id}`)).nodes.find((node) => node.id === id)?.description === 'Decisions made in the meeting');
      await current.locator('.save-notices [role="alert"]').waitFor({ state: 'detached' });
      assert.deepEqual(s.errors, []);
    });
  }

  t.test('an idea added under a parent deleted elsewhere is offered for recovery, or saves once moved', async () => {
    const s = await setup(), page = await s.open();
    await s.api('DELETE', `/maps/${s.map.id}/nodes/${s.node.id}`, {});
    const id = await addIdea(page, s.node.id, 'Child idea');
    const notice = page.getByRole('alert').filter({ hasText: 'a parent idea was deleted elsewhere' });
    await notice.waitFor();
    await editNotes(page, id, 'Notes for the child');
    await notice.getByText('Recover draft', { exact: true }).click();
    const draft = notice.getByRole('textbox', { name: 'Recovered draft', exact: true });
    await waitFor(async () => /Child idea\s+Notes for the child/.test(await draft.inputValue()));
    assert.equal(await page.getByRole('button', { name: 'Discard draft', exact: true }).count(), 0, 'one notice for one idea');
    await page.close();
    const again = await s.open();
    await again.getByRole('alert').filter({ hasText: 'a parent idea was deleted elsewhere' }).waitFor();
    await again.getByRole('button', { name: 'Discard project drafts', exact: true }).click();
    await again.locator('.save-notices [role="alert"]').waitFor({ state: 'detached' });
    await again.locator(`[data-node-id="${id}"]`).waitFor({ state: 'detached' });
    assert.deepEqual(s.errors, []);
  });

  t.test('editing an idea right after undoing its deletion is not a conflict', async () => {
    const s = await setup(), page = await s.open();
    const childId = await addIdea(page, s.node.id, 'Inside');
    await waitFor(async () => (await s.api('GET', `/maps/${s.map.id}`)).nodes.some((node) => node.id === childId));
    await s.api('DELETE', `/maps/${s.map.id}/nodes/${childId}`, {});
    await page.reload();
    await page.locator(`[data-node-id="${s.node.id}"]`).waitFor();
    const inside = await addIdea(page, s.node.id, 'Inside again');
    await page.locator(`[data-node-id="${s.node.id}"] .node-label-text`).click();
    await page.locator('.mindmap-viewport').focus(); await page.keyboard.press('Delete');
    await page.getByRole('dialog').waitFor();
    await page.getByRole('dialog').getByRole('checkbox').check();
    await page.getByTestId('confirm-delete-node-btn').click();
    await waitFor(async () => (await s.api('GET', `/maps/${s.map.id}`)).nodes.length === 1);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(`**/api/maps/${s.map.id}/nodes`, async (route) => { await held; await route.continue(); });
    await page.locator('.mindmap-viewport').focus(); await page.keyboard.press('ControlOrMeta+z');
    await editNotes(page, inside, 'Typed before the undo was saved');
    await page.waitForTimeout(1500);
    release();
    await waitFor(async () => (await s.api('GET', `/maps/${s.map.id}`)).nodes.find((node) => node.id === inside)?.description === 'Typed before the undo was saved');
    assert.equal(await page.locator('.save-notices [role="alert"]').count(), 0);
    assert.deepEqual(s.errors, []);
  });

  t.test('the map saves by itself after an outage, without the banner blinking on every attempt', async () => {
    const s = await setup(), page = await s.open(), notes = await s.edit(page);
    let down = true, attempts = 0;
    await page.route(`**/api/maps/${s.map.id}/nodes/${s.node.id}`, (route) => {
      attempts += 1;
      return down ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Restarting"}' }) : route.continue();
    });
    await notes.fill('Typed while the server restarted'); await notes.press('Tab');
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' });
    await banner.waitFor();
    await page.evaluate(() => {
      window.bannerRemovals = 0;
      new MutationObserver((records) => { for (const record of records) window.bannerRemovals += record.removedNodes.length; })
        .observe(document.querySelector('.save-notices'), { childList: true });
    });
    const before = attempts;
    await waitFor(async () => attempts >= before + 2, { timeout: 15_000 });
    assert.equal(await page.evaluate(() => window.bannerRemovals), 0);
    // The next automatic attempt is at least five seconds away by now.
    const tried = attempts;
    await page.getByRole('button', { name: 'Retry saving', exact: true }).click();
    await waitFor(async () => attempts > tried, { timeout: 2000, message: 'the button tries at once' });
    await banner.waitFor();
    down = false;
    // The next automatic attempt can be ten seconds away.
    await s.waitSaved('Typed while the server restarted', { timeout: 20_000 });
    await banner.waitFor({ state: 'detached' });
    assert.deepEqual(s.errors, []);
  });

  t.test('coming back online saves at once', async () => {
    const s = await setup(), page = await s.open(), notes = await s.edit(page);
    await s.context.setOffline(true);
    await notes.fill('Typed on a train'); await notes.press('Tab');
    await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
    await s.context.setOffline(false);
    await s.waitSaved('Typed on a train');
    assert.deepEqual(s.errors, []);
  });

  t.test('a rename and a move in a project deleted elsewhere do not block other saves', async () => {
    const s = await setup(), page = await s.open();
    await s.api('DELETE', `/maps/${s.map.id}`);
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: 'Rename current project', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Project name', exact: true });
    await name.fill('New name'); await name.press('Enter');
    await page.getByText('was not renamed, because the project was deleted elsewhere').waitFor();
    const box = await page.locator(`[data-node-id="${s.node.id}"]`).boundingBox();
    const moved = page.waitForResponse((response) => response.url().endsWith('/nodes-batch'));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 120, { steps: 5 }); await page.mouse.up();
    assert.equal((await moved).status(), 404);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.save-notices [role="alert"]').count(), 0);
    assert.deepEqual(s.errors, []);
  });

  t.test('speaker notes survive a closed tab and an ended session', async () => {
    const s = await setup(), page = await s.open();
    await openProjectAction(page, 'Presentation tour');
    await page.getByRole('button', { name: 'Add stop', exact: true }).click();
    await waitFor(async () => JSON.parse((await s.api('GET', `/maps/${s.map.id}`)).map.tour_stops).length === 1);
    const notes = async () => JSON.parse((await s.api('GET', `/maps/${s.map.id}`)).map.tour_stops)[0].notes;
    const tourPath = `**/api/maps/${s.map.id}/tour`;

    await page.route(tourPath, (route) => route.abort('internetdisconnected'));
    await page.getByLabel('Speaker notes').fill('Written offline');
    await page.getByRole('alert').filter({ hasText: 'Could not reach server' }).waitFor();
    assert.equal(await notes(), '');
    await page.close();
    const second = await s.open();
    await waitFor(async () => await notes() === 'Written offline', { message: 'notes typed offline' });

    await openProjectAction(second, 'Presentation tour');
    await second.route('**/api/**', (route) => route.request().method() === 'GET' ? route.continue()
      : route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Sign in again."}' }));
    await second.getByLabel('Speaker notes').fill('Written after the session ended');
    await second.locator('input[type=password]').waitFor();
    assert.equal(await notes(), 'Written offline');
    await second.unroute('**/api/**');
    await second.locator('input').first().fill('resilience');
    await second.locator('input[type=password]').first().fill('a-long-test-password');
    await second.locator('input[type=password]').first().press('Enter');
    await waitFor(async () => await notes() === 'Written after the session ended', { message: 'notes typed after the session ended' });
    assert.deepEqual(s.errors, []);
  });

  t.test('a tour changed on another device since is kept beside the saved one', async () => {
    const s = await setup(), page = await s.open();
    const stop = { id: 'stop-1', node_id: s.node.id, kind: 'node', title: 'Opening', notes: '' };
    await s.api('PUT', `/maps/${s.map.id}/tour`, { stops: [stop], expectedStops: [] });
    await page.reload();
    await page.locator(`[data-node-id="${s.map.root_node_id}"]`).waitFor();
    // Refused inside the page: a retry sent while the tab closes gets past
    // Playwright's routes and would save after all.
    await page.evaluate(() => {
      const send = window.fetch;
      window.fetch = (url, options) => String(url).endsWith('/tour') ? Promise.reject(new TypeError('offline')) : send(url, options);
    });
    await openProjectAction(page, 'Presentation tour');
    await page.getByLabel('Speaker notes').fill('My version');
    await page.getByRole('alert').filter({ hasText: 'Could not reach server' }).waitFor();
    await page.close();
    await s.api('PUT', `/maps/${s.map.id}/tour`, { stops: [{ ...stop, notes: 'Their version' }], expectedStops: [stop] });
    const again = await s.open();
    const notice = again.getByRole('alert').filter({ hasText: 'This tour changed in another tab' });
    await notice.getByText('Recover draft', { exact: true }).click();
    assert.match(await notice.getByRole('textbox', { name: 'Recovered draft', exact: true }).inputValue(), /Opening\s+My version/);
    await notice.getByRole('button', { name: 'Discard my tour changes', exact: true }).click();
    await notice.waitFor({ state: 'detached' });
    await openProjectAction(again, 'Presentation tour');
    assert.equal(await again.getByLabel('Speaker notes').inputValue(), 'Their version');
    assert.deepEqual(s.errors, []);
  });

  t.test('a rename and a move survive a tab closed while the server was unreachable', async () => {
    const s = await setup(), page = await s.open();
    let online = false;
    await s.context.route(`**/api/maps/${s.map.id}**`, (route) => online || route.request().method() === 'GET' ? route.continue() : route.abort('internetdisconnected'));
    await s.context.route(`**/api/maps/${s.map.id}/nodes-batch`, (route) => online ? route.continue() : route.abort('internetdisconnected'));
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: 'Rename current project', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Project name', exact: true });
    await name.fill('Renamed offline'); await name.press('Enter');
    const before = await s.saved();
    const box = await page.locator(`[data-node-id="${s.node.id}"]`).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 120, { steps: 5 }); await page.mouse.up();
    await page.getByRole('alert').filter({ hasText: 'Some changes' }).waitFor();
    await page.waitForTimeout(1500);
    await page.close();
    online = true;
    const again = await s.open();
    await waitFor(async () => (await s.api('GET', `/maps/${s.map.id}`)).map.title === 'Renamed offline');
    await waitFor(async () => (await s.saved()).x !== before.x);
    const shown = await again.locator(`[data-node-id="${s.node.id}"]`).boundingBox();
    assert.ok(shown.width > 0);
    assert.equal(await again.locator('.save-notices [role="alert"]').count(), 0);
    assert.deepEqual(s.errors, []);
  });
});
