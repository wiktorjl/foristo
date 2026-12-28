import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNotesIn } from './helpers/noteViews.mjs';
import { launchBrowser } from './helpers/browser.mjs';
import { openProject, openProjectAction, openProjectSwitcher } from './helpers/projectActions.mjs';

const require = createRequire(import.meta.url);

const SAMPLE = [
  '# Goals',
  '',
  'This week I want **focus** and *calm* with a [link](https://example.com).',
  '',
  '- first',
  '- [ ] open task',
  '- [x] done task',
  '',
  '> A quote',
  '',
  '```js',
  'const x = 1;',
  '```',
  '',
  '| Name | Value |',
  '| --- | ---: |',
  '| a | **1** |',
  '',
  'Last line'
].join('\n');

test('Notes: every idea is a Markdown note, branches are folders, with live preview, source and reading modes', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-notes-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 950 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'notes-writer', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  // A new account starts with one project; its ideas are the notes under test.
  const projects = async () => (await (await context.request.get('/api/maps?view=metadata', { headers })).json()).maps;
  const [{ id: mapId, title: mapTitle }] = await projects();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(path, { method, headers, data });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
    return response.json();
  };
  const graph = (id = mapId) => api('GET', `/api/maps/${id}`);
  // An idea as its note: its title, text and the note it is inside.
  const getNote = async (id, project = mapId) => {
    const { nodes, edges } = await graph(project);
    const node = nodes.find((item) => item.id === id);
    return node && { id, title: node.label, content: node.description, updated_at: node.updated_at, revision: node.content_revision,
      parent: edges.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === id)?.source_node_id ?? null };
  };
  const addNote = async (label, description = '', { parentNodeId, project = mapId } = {}) =>
    (await api('POST', `/api/maps/${project}/nodes`, { label, description, parentNodeId: parentNodeId ?? (await graph(project)).map.root_node_id })).node;
  const deleteNote = (id, project = mapId) => api('DELETE', `/api/maps/${project}/nodes/${id}`);
  // Start from the root idea alone, without the starter project's samples.
  const { map: { root_node_id: rootId }, nodes: starters } = await graph();
  const rootTitle = starters.find((node) => node.id === rootId).label;
  for (const { id } of starters) if (id !== rootId) await deleteNote(id);
  await openNotesIn(context, { newNoteView: 'live', noteView: 'live' });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on('dialog', (dialog) => dialog.accept());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const status = page.locator('.note-save-status');
  const editTime = page.locator('.note-last-edited time');
  const lines = page.locator('.cm-content .cm-line');
  const tree = page.getByRole('navigation', { name: 'Folders and notes' });
  const row = (title) => tree.locator('.notes-tree-row.note').filter({ has: page.getByRole('button', { name: title, exact: true }) });
  const rows = () => tree.locator('.notes-tree-row.note').evaluateAll((items) => items.map((item) =>
    `${'  '.repeat(Number(getComputedStyle(item).getPropertyValue('--depth')))}${item.querySelector('.notes-tree-label').textContent}`));
  const titleIs = (title) => page.waitForFunction((value) => document.querySelector('.note-title-input')?.value === value, title);
  const menu = async (title, item) => {
    await tree.getByRole('button', { name: `Actions for note ${title}`, exact: true }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  // The open note is remembered per project.
  const activeNoteId = (id = mapId) => page.evaluate((project) => {
    const value = Object.entries(localStorage).find(([key]) => key.startsWith('turbo_note_last:'))?.[1];
    return value ? JSON.parse(value).projects[project] : undefined;
  }, id);
  // "Saved" is about the open note's own text and creation. Moving or deleting
  // notes is saved apart from it, so wait for those on the server.
  const waitSaved = () => page.waitForFunction(() => document.querySelector('.note-save-status')?.textContent === 'Saved');
  const waitOnServer = async (predicate, message) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (await predicate()) return;
      await page.waitForTimeout(50);
    }
    assert.fail(message);
  };
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `notes-${name}.png`), animations: 'disabled' });
  };

  let noteId;
  await t.test('Notes opens the selected idea beside the mind map, and is remembered', async () => {
    await page.goto('/');
    const toolbar = page.getByRole('banner', { name: 'Workspace toolbar' });
    // The top bar is the same in every view: switching views changes nothing in it but the pressed view.
    const topBar = () => Promise.all([toolbar, toolbar.getByRole('group', { name: 'Workspace view' }), button('Mind map view'),
      button('Notes view'), button('Projects'), button('Find projects, ideas and notes'),
      button('Settings and account')].map((control) => control.boundingBox()));
    await page.locator('.mindmap-viewport').waitFor();
    const inMindMap = await topBar();
    await button('Notes view').click();
    await titleIs(rootTitle);
    assert.deepEqual(await rows(), [rootTitle], 'The project’s root idea is its first note');
    assert.equal(await page.getByRole('button', { name: 'Delete note' }).count(), 0, 'The root stays');
    assert.equal(await button('Notes view').getAttribute('aria-pressed'), 'true');
    assert.equal(await button('Mind map view').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await topBar(), inMindMap, 'Notes keeps the same top bar');
    assert.equal(await toolbar.locator('.quick-capture-input, .note-mode-switch').count(), 0, 'Each view keeps its own tools out of the top bar');
    assert.equal(await page.locator('.project-current-name').textContent(), mapTitle, 'The project stays named in the toolbar');
    await page.getByRole('complementary', { name: `Notes and folders in ${mapTitle}` }).waitFor();
    assert.equal(await page.locator('.projects-rail').count(), 0, 'Projects live in the top bar, beside the notes list');
    // B opens the project switcher in notes too, outside the editor.
    await page.locator('.notes-sidebar-header h2').click();
    await page.keyboard.press('b');
    await page.locator('#project-switcher').waitFor();
    await page.keyboard.press('Escape');
    await page.reload();
    await titleIs(rootTitle);
    assert.equal(await button('Notes view').getAttribute('aria-pressed'), 'true');
  });

  await t.test('a new note takes a title, then Markdown, and saves itself', async () => {
    await page.locator('.notes-sidebar-header').getByRole('button', { name: 'New note' }).click();
    const title = page.getByRole('textbox', { name: 'Note title' });
    await titleIs('');
    assert.equal(await title.evaluate((input) => input === document.activeElement), true, 'The title is ready for typing');
    noteId = await activeNoteId();
    assert.ok(await editTime.isVisible(), 'The last edit time is visible when the note opens');
    await waitSaved();
    const created = await getNote(noteId);
    assert.equal(created.parent, rootId, 'It is an idea under the root');
    await page.keyboard.type('Weekly plan');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText(SAMPLE);
    await waitSaved();
    const saved = await getNote(noteId);
    assert.equal(saved.title, 'Weekly plan');
    assert.equal(saved.content, SAMPLE);
    assert.notEqual(saved.updated_at, created.updated_at);
    assert.equal(await editTime.getAttribute('datetime'), saved.updated_at, 'Autosave updates the visible timestamp');
    assert.equal(await page.locator('.notes-tree-row.note.active').textContent(), 'Weekly plan');
    // The note's own controls sit above it, not in the top bar.
    const header = page.locator('.notes-main .note-header');
    assert.equal(await header.locator('.note-breadcrumbs').textContent(), `${rootTitle}Weekly plan`);
    assert.ok((await header.boundingBox()).height <= 60, 'The note toolbar stays a single row on desktop');
    // The mode switch is a quiet tool with the note's actions on the right, not a
    // second row of views under the top bar's.
    const modes = header.getByRole('radiogroup', { name: 'Note view' });
    const [views, modeBox, crumbs, status] = await Promise.all([page.getByRole('group', { name: 'Workspace view' }).boundingBox(),
      modes.boundingBox(), header.locator('.note-breadcrumbs').boundingBox(), header.locator('.note-save-status').boundingBox()]);
    assert.ok(modeBox.x > crumbs.x + crumbs.width && modeBox.x > status.x, 'The mode switch follows the location and save status');
    assert.ok(modeBox.x > views.x + views.width, 'The mode switch is not stacked under the top bar views');
    const [modeStyle, viewStyle] = await Promise.all([modes.locator('[aria-checked="true"]').evaluate((element) => getComputedStyle(element).boxShadow),
      page.locator('.workspace-view-option[aria-pressed="true"]').evaluate((element) => getComputedStyle(element).boxShadow)]);
    assert.notEqual(modeStyle, viewStyle, 'The current mode is marked differently from the current view');
  });

  await t.test('live preview renders every line except the one being edited', async () => {
    // The cursor is on the last line, which shows its source; everything else is rendered.
    const heading = page.locator('.cm-line.cm-md-h1');
    assert.equal(await heading.textContent(), 'Goals');
    const paragraph = lines.filter({ hasText: 'This week' });
    assert.equal(await paragraph.textContent(), 'This week I want focus and calm with a link.');
    assert.equal(await paragraph.locator('.cm-md-link[data-rendered]').getAttribute('data-href'), 'https://example.com');
    assert.equal(await page.locator('.cm-md-bullet').count(), 1);
    assert.deepEqual(await page.locator('.cm-md-checkbox').evaluateAll((boxes) => boxes.map((box) => box.checked)), [false, true]);
    assert.equal(await page.locator('.cm-md-table-widget th').allTextContents().then((cells) => cells.join('|')), 'Name|Value');
    assert.equal(await page.locator('.cm-md-table-widget td strong').textContent(), '1');
    assert.equal(await page.locator('.cm-md-hr, .cm-md-code-language').count(), 1, 'The code fence shows its language instead of backticks');
    await screenshot('live-preview');

    await paragraph.click();
    await page.waitForFunction(() => [...document.querySelectorAll('.cm-line')].some((line) => line.textContent.includes('**focus**')));
    assert.equal(await heading.textContent(), 'Goals', 'Other lines stay rendered');
    await page.keyboard.press('Control+Home');
    await page.waitForFunction(() => document.querySelector('.cm-line.cm-md-h1')?.textContent === '# Goals');
    assert.equal(await lines.filter({ hasText: 'This week' }).textContent(), 'This week I want focus and calm with a link.');

    // A table shows its source while the cursor is inside it.
    await page.locator('.cm-md-table-widget').click();
    await page.waitForFunction(() => !document.querySelector('.cm-md-table-widget'));
    assert.ok((await lines.allTextContents()).includes('| Name | Value |'));
    await page.getByRole('textbox', { name: 'Note title' }).click();
    await page.locator('.cm-md-table-widget').waitFor();
    assert.equal(await page.locator('.cm-line.cm-md-h1').textContent(), 'Goals', 'An unfocused note reads as a preview');
  });

  await t.test('checkboxes toggle tasks without opening their line', async () => {
    await page.locator('.cm-md-checkbox').first().click();
    await waitSaved();
    assert.match((await getNote(noteId)).content, /- \[x\] open task/);
    assert.deepEqual(await page.locator('.cm-md-checkbox').evaluateAll((boxes) => boxes.map((box) => box.checked)), [true, true]);
  });

  await t.test('source mode shows plain Markdown and reading mode only renders', async () => {
    await page.getByRole('radio', { name: 'Source' }).click();
    await page.waitForFunction(() => document.querySelector('.cm-line')?.textContent === '# Goals');
    assert.equal(await page.locator('.cm-md-table-widget, .cm-md-checkbox, .cm-md-bullet').count(), 0);
    assert.ok((await lines.allTextContents()).includes('- [x] open task'));
    await screenshot('source');

    // Live preview and reading draw tables the same way, in the same place.
    const tableLook = (selector) => page.locator(selector).evaluate((wrapper) => {
      const box = wrapper.getBoundingClientRect();
      const style = (element) => { const computed = getComputedStyle(element); return [computed.fontSize, computed.padding, computed.backgroundColor, computed.borderBottom, computed.fontWeight]; };
      // Firefox measures the same table a hundred-thousandth of a pixel apart.
      const [left, width, height] = [box.left, box.width, box.height].map((value) => Math.round(value * 100) / 100);
      return { left, width, height, border: getComputedStyle(wrapper).border,
        th: style(wrapper.querySelector('th')), td: style(wrapper.querySelector('td')), strong: style(wrapper.querySelector('td strong')) };
    });
    await page.getByRole('radio', { name: 'Live preview' }).click();
    await page.getByRole('textbox', { name: 'Note title' }).click();
    const liveTable = await tableLook('.cm-md-table-widget .md-table-wrapper');
    await page.getByRole('radio', { name: 'Source' }).click();
    await page.waitForFunction(() => document.querySelector('.cm-line')?.textContent === '# Goals');

    await page.keyboard.press('Control+e');
    await page.locator('[data-testid="note-reader"] h1').waitFor();
    assert.deepEqual(await tableLook('[data-testid="note-reader"] .md-table-wrapper'), liveTable);
    assert.equal(await page.getByRole('radio', { name: 'Reading' }).getAttribute('aria-checked'), 'true');
    assert.equal(await page.locator('[data-testid="note-editor"]').isVisible(), false, 'Reading mode is not editable');
    assert.equal(await page.locator('[data-testid="note-reader"] h1').textContent(), 'Goals');
    assert.equal(await page.locator('[data-testid="note-reader"] table td').last().textContent(), '1');
    await page.locator('[data-testid="note-reader"] input[type="checkbox"]').first().click();
    await waitSaved();
    const saved = await getNote(noteId);
    assert.match(saved.content, /- \[ \] open task/, 'Tasks toggle in reading mode too');
    assert.equal(await editTime.getAttribute('datetime'), saved.updated_at, 'Reading mode shows the timestamp too');
    await screenshot('reading');

    await page.keyboard.press('Control+e');
    await page.locator('[data-testid="note-editor"]').waitFor();
    assert.equal(await page.getByRole('radio', { name: 'Source' }).getAttribute('aria-checked'), 'true', 'Ctrl+E returns to the last editing mode');
    await page.getByRole('radio', { name: 'Live preview' }).click();
    await page.reload();
    await page.locator('.cm-line.cm-md-h1').waitFor();
    assert.equal(await page.getByRole('radio', { name: 'Live preview' }).getAttribute('aria-checked'), 'true', 'The last note is remembered and opens in the view the settings choose');
    assert.equal(await page.getByRole('textbox', { name: 'Note title' }).inputValue(), 'Weekly plan');
    assert.equal(await editTime.getAttribute('datetime'), saved.updated_at, 'The reopened note shows the saved timestamp');
  });

  await t.test('ideas with ideas under them are folders, in the order of the map', async () => {
    // Build a branch on the mind map, from another device.
    const work = await addNote('Work', 'What we are building');
    await addNote('Zeta', '', { parentNodeId: work.id });
    await addNote('Alpha', '', { parentNodeId: work.id });
    await page.reload();
    await titleIs('Weekly plan');
    assert.deepEqual(await rows(), [rootTitle, '  Weekly plan', '  Work'], 'Folders start closed');
    await tree.getByRole('button', { name: 'Expand Work' }).click();
    assert.deepEqual(await rows(), [rootTitle, '  Weekly plan', '  Work', '    Zeta', '    Alpha'], 'Siblings keep their order on the map');
    await titleIs('Weekly plan');
    await tree.getByRole('button', { name: 'Work', exact: true }).click();
    await titleIs('Work');
    assert.equal(await page.locator('.cm-content').textContent(), 'What we are building', 'A folder is a note too');
    assert.equal(await page.locator('.notes-sidebar-footer strong').textContent(), 'Work', 'New notes go into the open folder');

    await menu('Alpha', 'New note inside');
    await page.waitForFunction(() => document.activeElement?.matches('.note-title-input') && document.activeElement.value === '');
    await page.keyboard.type('Launch');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Ship it');
    await waitSaved();
    const launchId = await activeNoteId();
    const alphaId = (await getNote(launchId)).parent;
    assert.equal((await getNote(alphaId)).title, 'Alpha');
    assert.deepEqual(await rows(), [rootTitle, '  Weekly plan', '  Work', '    Zeta', '    Alpha', '      Launch'], 'A note with a note inside becomes a folder');
    assert.equal(await page.locator('.note-breadcrumbs').textContent(), `${rootTitle}WorkAlphaLaunch`);
    assert.equal(await page.locator('.notes-sidebar-footer strong').textContent(), 'Alpha', 'and beside an open note');

    // Dragging a note into another moves its branch on the map.
    await row('Weekly plan').dragTo(row('Zeta'));
    await page.waitForFunction(() => [...document.querySelectorAll('.notes-tree-label')].findIndex((label) => label.textContent === 'Weekly plan') > 2);
    assert.deepEqual(await rows(), [rootTitle, '  Work', '    Zeta', '      Weekly plan', '    Alpha', '      Launch']);
    await waitOnServer(async () => (await getNote((await getNote(noteId)).parent)).title === 'Zeta', 'The move is saved');
    // A folder cannot go inside itself.
    await row('Work').dragTo(row('Alpha'));
    assert.deepEqual(await rows(), [rootTitle, '  Work', '    Zeta', '      Weekly plan', '    Alpha', '      Launch']);

    // Outside the editor, undo is the project's, as on the map.
    await page.locator('.notes-sidebar-header h2').click();
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => document.querySelectorAll('.notes-tree-label')[1]?.textContent === 'Weekly plan');
    await page.keyboard.press('Control+Shift+z');
    await page.waitForFunction(() => document.querySelectorAll('.notes-tree-label')[1]?.textContent === 'Work');

    // The Move dialog lists every note but the moved one and what is in it.
    await tree.getByRole('button', { name: 'Alpha', exact: true }).click();
    await titleIs('Alpha');
    await page.getByRole('button', { name: 'Move note' }).click();
    const dialog = page.getByRole('dialog', { name: 'Move “Alpha” into' });
    assert.deepEqual(await dialog.getByRole('listitem').allTextContents(), [rootTitle, 'Work (current)', 'Zeta', 'Weekly plan']);
    await dialog.getByRole('searchbox', { name: 'Filter notes' }).fill(rootTitle.slice(0, 4).toLowerCase());
    await dialog.getByRole('listitem').filter({ hasText: rootTitle }).click();
    await page.waitForFunction((title) => document.querySelector('.note-breadcrumbs')?.textContent === `${title}Alpha`, rootTitle);

    await menu('Alpha', 'Rename');
    const rename = page.getByRole('textbox', { name: 'Note title' }).first();
    await rename.fill('Release');
    await rename.press('Enter');
    await titleIs('Release');
    await waitSaved();
    assert.equal((await getNote(alphaId)).title, 'Release');
    await screenshot('folders');

    // The mind map shows the same branch, names and text.
    await page.getByRole('button', { name: 'Show on mind map' }).click();
    const card = page.locator(`[data-node-id="${alphaId}"]`);
    await card.waitFor();
    assert.match(await card.textContent(), /Release/);
    assert.match(await card.getAttribute('class'), /selected/);
    await button('Notes view').click();
    await titleIs('Release');
  });

  await t.test('deleting a folder deletes what is inside it, and undo brings it all back', async () => {
    await page.getByRole('button', { name: 'Delete note' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete note “Release”?' });
    const inside = confirm.getByRole('checkbox', { name: 'Also delete the 1 note inside it' });
    assert.equal(await inside.isChecked(), true, 'A folder goes with its contents unless unticked');
    await confirm.getByRole('button', { name: 'Delete 2 notes' }).click();
    await titleIs(rootTitle);
    assert.deepEqual(await rows(), [rootTitle, '  Work', '    Zeta', '      Weekly plan']);
    await page.waitForFunction(() => !document.querySelector('.notes-unsaved-dot'));
    await page.getByTestId('toast-undo-btn').click();
    await titleIs('Release');
    assert.deepEqual(await rows(), [rootTitle, '  Work', '    Zeta', '      Weekly plan', '  Release', '    Launch'],
      'The folder is back in its place, with what was inside');
    // Redo deletes the folder and its contents again; undo restores them again.
    await page.locator('.notes-sidebar-header h2').click();
    await page.keyboard.press('Control+Shift+z');
    await titleIs(rootTitle);
    assert.deepEqual(await rows(), [rootTitle, '  Work', '    Zeta', '      Weekly plan']);
    await waitOnServer(async () => !(await graph()).nodes.some((node) => ['Release', 'Launch'].includes(node.label)),
      'The folder and its contents are deleted');
    await page.keyboard.press('Control+z');
    await titleIs('Release');
    await waitSaved();

    // Keeping what is inside leaves it as a separate branch, as on the map.
    await page.getByRole('button', { name: 'Delete note' }).click();
    await confirm.waitFor();
    await inside.uncheck();
    await confirm.getByRole('button', { name: 'Delete note' }).click();
    await titleIs(rootTitle);
    assert.deepEqual(await rows(), [rootTitle, '  Work', '    Zeta', '      Weekly plan', 'Launch']);
    // Empty space files it back into the project.
    await row('Launch').dragTo(tree, { targetPosition: { x: 100, y: 500 } });
    await page.waitForFunction(() => getComputedStyle([...document.querySelectorAll('.notes-tree-row')].at(-1)).getPropertyValue('--depth') === '1');
    assert.deepEqual(await rows(), [rootTitle, '  Work', '    Zeta', '      Weekly plan', '  Launch']);
    await tree.getByRole('button', { name: 'Launch', exact: true }).click();
    await titleIs('Launch');
    await waitSaved();
  });

  await t.test('search finds notes by their text', async () => {
    const groceries = await addNote('Groceries', 'Oat milk and **coffee** beans');
    await page.reload();
    await titleIs('Launch');
    // Find (Ctrl/⌘+K) works in notes as everywhere, even from the editor, and opens ideas as notes.
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+k');
    const finder = page.getByRole('dialog', { name: 'Find projects, ideas and notes', exact: true });
    await finder.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill('coffee');
    const found = finder.getByRole('button', { name: `Open idea Groceries in ${mapTitle}`, exact: true });
    await found.waitFor();
    assert.match(await found.textContent(), /Oat milk and coffee beans/);
    await found.click();
    await finder.waitFor({ state: 'detached' });
    await titleIs('Groceries');
    assert.equal(await activeNoteId(), groceries.id);
    await tree.getByRole('button', { name: 'Launch', exact: true }).click();
    await titleIs('Launch');
    // The notes list keeps its own search.
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('coffee');
    const result = page.locator('.notes-result', { hasText: 'Groceries' });
    await result.waitFor();
    assert.match(await result.textContent(), /Oat milk and \*\*coffee\*\* beans/);
    await result.click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Groceries');
    await page.getByRole('button', { name: 'Clear search' }).click();
    await tree.waitFor();
  });

  await t.test('unsaved text survives being offline and a reload', async () => {
    const savedAt = (await getNote(await activeNoteId())).updated_at;
    await page.route('**/api/maps/*/nodes/*', (route) => route.request().method() === 'PUT' ? route.abort() : route.continue());
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('\nWritten offline');
    await page.waitForFunction(() => document.querySelector('.note-save-status')?.textContent === 'Offline · retrying', null, { timeout: 15_000 });
    assert.equal(await editTime.getAttribute('datetime'), savedAt, 'Unsaved edits keep the previous timestamp');
    // Leave for another note, then reload: the draft is saved without reopening it.
    const groceries = { id: await activeNoteId() };
    await tree.getByRole('button', { name: 'Launch', exact: true }).click();
    await titleIs('Launch');
    assert.equal(await tree.locator('.notes-tree-row.note', { hasText: 'Groceries' }).locator('.notes-unsaved-dot').count(), 1);
    await page.reload();
    await page.unroute('**/api/maps/*/nodes/*');
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Launch');
    for (let attempt = 0; attempt < 50 && (await getNote(groceries.id)).content !== 'Oat milk and **coffee** beans\nWritten offline'; attempt += 1) {
      await page.waitForTimeout(100);
    }
    assert.equal((await getNote(groceries.id)).content, 'Oat milk and **coffee** beans\nWritten offline');
    await page.locator('.notes-tree-row.note', { hasText: 'Groceries' }).locator('.notes-unsaved-dot').waitFor({ state: 'detached' });
    await tree.getByRole('button', { name: 'Groceries', exact: true }).click();
    await titleIs('Groceries');
    await waitSaved();

    // Back online, a failed save goes through without being asked.
    let failures = 0;
    await page.route('**/api/maps/*/nodes/*', (route) => route.request().method() === 'PUT' && failures++ < 5 ? route.abort() : route.continue());
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('.');
    await page.waitForFunction(() => document.querySelector('.note-save-status')?.textContent === 'Offline · retrying', null, { timeout: 15_000 });
    await page.waitForFunction(() => document.querySelector('.note-save-status')?.textContent === 'Saved', null, { timeout: 15_000 });
    await page.unroute('**/api/maps/*/nodes/*');
    assert.equal((await getNote(groceries.id)).content, 'Oat milk and **coffee** beans\nWritten offline.');
  });

  await t.test('a note changed on another device asks before overwriting', async () => {
    const id = await activeNoteId();
    const changeElsewhere = async (description) =>
      api('PUT', `/api/maps/${mapId}/nodes/${id}`, { description, expectedRevision: (await getNote(id)).revision });
    const type = async (text) => {
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.insertText(text);
    };
    await changeElsewhere('Edited on my phone');
    await type(' and here');
    const banner = page.getByRole('alert').filter({ hasText: 'changed in another tab' });
    await banner.waitFor();
    assert.equal(await status.textContent(), 'Changed elsewhere');
    for (let reload = 0; reload < 2; reload++) {
      await page.reload();
      await banner.waitFor();
      assert.equal((await getNote(id)).content, 'Edited on my phone');
    }
    await banner.getByRole('button', { name: 'Keep mine' }).click();
    await waitSaved();
    assert.equal((await getNote(id)).content, 'Oat milk and **coffee** beans\nWritten offline. and here');

    await changeElsewhere('Phone wins');
    await type('!');
    await banner.waitFor();
    await banner.getByRole('button', { name: 'Take theirs' }).click();
    await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent === 'Phone wins');
    assert.equal(await status.textContent(), 'Saved');
    // The open editor took the other text in place: typing goes on from it.
    await type('?');
    await waitSaved();
    assert.equal((await getNote(id)).content, 'Phone wins?');
  });

  await t.test('a note deleted elsewhere keeps its unsaved text to copy', async () => {
    const note = await addNote('Remote deletion', 'Draft');
    await page.reload();
    await tree.getByRole('button', { name: 'Remote deletion', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent === 'Draft');
    await deleteNote(note.id);
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText(' to recover');
    const notice = page.getByRole('alert').filter({ hasText: 'deleted elsewhere' });
    await notice.waitFor();
    assert.equal(await status.textContent(), 'Deleted elsewhere');
    assert.equal(await page.locator('.cm-content').textContent(), 'Draft to recover');
    await notice.getByRole('button', { name: /Discard/ }).click();
    await titleIs(rootTitle);
    assert.equal(await tree.getByRole('button', { name: 'Remote deletion', exact: true }).count(), 0);
    await tree.getByRole('button', { name: 'Groceries', exact: true }).click();
    await titleIs('Groceries');
  });

  await t.test('text typed into the old separate notes is saved to the ideas they became', async () => {
    const kept = await addNote('Old note', 'Saved text');
    const { revision } = await getNote(kept.id);
    await page.evaluate(([project, id, baseRevision]) => {
      const account = Object.keys(localStorage).find((key) => key.startsWith('turbo_note_last:')).slice('turbo_note_last:'.length);
      const draft = { folder_id: null, mapId: project, unresolved: false, savedAt: 1 };
      localStorage.setItem(`turbo_note_drafts:${account}`, JSON.stringify({
        [id]: { ...draft, title: 'Old note', content: 'Typed before the update', draftId: 'a', baseRevision },
        note_gone: { ...draft, title: 'Gone note', content: 'Its note was deleted', draftId: 'b', baseRevision: 2 }
      }));
    }, [mapId, kept.id, revision]);
    await page.reload();
    await page.getByRole('status').filter({ hasText: 'Recovered 2 unsaved notes' }).waitFor();
    assert.equal((await getNote(kept.id)).content, 'Typed before the update');
    const recovered = (await graph()).nodes.find((node) => node.label === 'Gone note');
    assert.equal(recovered.description, 'Its note was deleted');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('turbo_note_drafts:'))), false);
    await deleteNote(recovered.id);
    await deleteNote(kept.id);
    await page.evaluate(([project, id]) => {
      const key = Object.keys(localStorage).find((item) => item.startsWith('turbo_note_last:'));
      localStorage.setItem(key, JSON.stringify({ projects: { [project]: id } }));
    }, [mapId, (await graph()).nodes.find((node) => node.label === 'Groceries').id]);
  });

  await t.test('notes expand into an outline of their headings that jumps to each one', async () => {
    const content = ['# Plan', 'Intro', '## Goals', ...Array.from({ length: 40 }, (_, i) => [`Goal detail ${i}`, '']).flat(),
      '### Stretch goals', 'Text', '## Risks', 'Watch the budget', '# Later', '```', '# Not a heading', '```'].join('\n');
    const outlined = await addNote('Outline', content);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Groceries');
    const outline = tree.getByRole('list', { name: 'Headings in Outline' });
    const shape = () => outline.evaluate((list) => {
      const walk = (ul) => [...ul.children].map((li) => {
        const label = li.querySelector(':scope > .notes-tree-row .notes-tree-label').textContent;
        const nested = li.querySelector(':scope > ul');
        return nested ? [label, walk(nested)] : [label];
      });
      return walk(list);
    });
    const full = [['Plan', [['Goals', [['Stretch goals']]], ['Risks']]], ['Later']];
    await tree.getByRole('button', { name: 'Show headings in Outline' }).click();
    await outline.waitFor();
    assert.deepEqual(await shape(), full, 'Headings nest by level; code blocks are skipped');
    await outline.getByRole('button', { name: 'Collapse heading Goals' }).click();
    assert.deepEqual(await shape(), [['Plan', [['Goals'], ['Risks']]], ['Later']], 'Folding a heading hides its subheadings');
    await outline.getByRole('button', { name: 'Expand heading Goals' }).click();
    await screenshot('outline');

    // The outline stays open after a reload and loads the note's text without opening it.
    await page.reload();
    await outline.waitFor();
    assert.equal(await page.locator('.note-title-input').inputValue(), 'Groceries');
    assert.deepEqual(await shape(), full);

    // Picking a heading opens its note with the cursor on that heading, in view.
    await outline.getByRole('button', { name: 'Risks', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Outline');
    await page.waitForFunction(() => {
      const node = window.getSelection().anchorNode;
      const line = (node?.nodeType === 3 ? node.parentElement : node)?.closest('.cm-line');
      return document.activeElement?.classList.contains('cm-content') && line?.textContent === '## Risks';
    });
    const placement = await page.evaluate(() => {
      const line = [...document.querySelectorAll('.cm-line')].find((element) => element.textContent === '## Risks').getBoundingClientRect();
      return { top: line.top, bottom: line.bottom, height: window.innerHeight };
    });
    assert.ok(placement.top >= 0 && placement.bottom <= placement.height, `The heading is scrolled into view (${JSON.stringify(placement)})`);
    // The whole note pane scrolls, not a box around the text column, so the
    // scrollbar sits at the window edge; going back to the top shows the title.
    const scrolled = await page.evaluate(() => {
      const scroller = document.querySelector('.cm-scroller');
      const body = document.querySelector('.note-body');
      return { editorScrolls: scroller.scrollHeight > scroller.clientHeight, body: body.scrollTop, bodyRight: body.getBoundingClientRect().right,
        paneRight: document.querySelector('.notes-main').getBoundingClientRect().right };
    });
    assert.ok(!scrolled.editorScrolls && scrolled.body > 0 && scrolled.bodyRight === scrolled.paneRight, JSON.stringify(scrolled));
    await page.keyboard.press('Control+Home');
    await page.waitForFunction(() => document.querySelector('.note-body').scrollTop === 0);
    assert.ok(await page.locator('.note-title-input').evaluate((title) => title.getBoundingClientRect().top >= title.closest('.note-body').getBoundingClientRect().top));
    // Picking a heading of the open note returns focus to it with its line
    // showing Markdown, as live preview does for the line being edited.
    await outline.getByRole('button', { name: 'Risks', exact: true }).click();
    await page.waitForFunction(() => {
      const node = window.getSelection().anchorNode;
      return document.activeElement?.classList.contains('cm-content')
        && (node?.nodeType === 3 ? node.parentElement : node)?.closest('.cm-line')?.textContent === '## Risks';
    });

    // The open note's outline follows what is typed.
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('## Fresh heading');
    await outline.getByRole('button', { name: 'Fresh heading', exact: true }).waitFor();
    assert.deepEqual(await shape(), [['Plan', [['Goals', [['Stretch goals']]], ['Risks'], ['Fresh heading']]], ['Later']]);

    // In reading mode the page scrolls to the rendered heading.
    await page.keyboard.press('Control+e');
    await page.getByTestId('note-reader').waitFor();
    await outline.getByRole('button', { name: 'Stretch goals', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.matches('.note-reader h3') && document.activeElement.textContent === 'Stretch goals');
    await page.keyboard.press('Control+e');
    await page.locator('.cm-content').waitFor();
    await waitSaved();
    assert.match((await getNote(outlined.id)).content, /## Risks\n## Fresh heading\nWatch the budget/);

    await tree.getByRole('button', { name: 'Hide headings in Outline' }).click();
    assert.equal(await outline.count(), 0);
    await tree.getByRole('button', { name: 'Groceries', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Groceries');
    await deleteNote(outlined.id);
  });

  await t.test('the mind map and notes show the same selected idea, and notes keep their own keys', async () => {
    const { nodes } = await graph();
    const idOf = (label) => nodes.find((node) => node.label === label).id;
    await button('Mind map view').click();
    const card = page.locator(`.mindmap-viewport [data-node-id="${idOf('Launch')}"]`);
    await card.click();
    // An idea's details open it in Notes.
    await page.keyboard.press('d');
    await page.getByRole('button', { name: 'More idea actions' }).click();
    await page.getByRole('button', { name: 'Open in Notes' }).click();
    await titleIs('Launch');
    assert.equal(await page.locator('#node-detail-view').count(), 0);
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('?');
    assert.equal(await page.getByRole('dialog').count(), 0, 'Typing ? in a note does not open the shortcuts help');
    // Ctrl+\\ outside the editor returns to the mind map, at the open note.
    await tree.getByRole('button', { name: 'Weekly plan', exact: true }).click();
    await titleIs('Weekly plan');
    await page.locator('.notes-sidebar-header h2').click();
    await page.keyboard.press('Control+\\');
    await page.locator('.mindmap-viewport').waitFor();
    assert.equal(await button('Mind map view').getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator(`.mindmap-viewport [data-node-id="${noteId}"]`).getAttribute('class'), /selected/);
    await button('Notes view').click();
    await titleIs('Weekly plan');
    assert.equal((await getNote(idOf('Launch'))).content, 'Ship it?');
  });

  await t.test('a [[link]] to a note that does not exist yet adds it beside the open one', async () => {
    await tree.getByRole('button', { name: 'Launch', exact: true }).click();
    await titleIs('Launch');
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('\n[[Press kit]]\n');
    await page.locator('.cm-line', { hasText: 'Press kit' }).locator('.cm-md-wikilink, .cm-md-link').first().click();
    await titleIs('Press kit');
    await waitSaved();
    assert.equal((await getNote(await activeNoteId())).parent, rootId);
    await deleteNote(await activeNoteId());
    await page.reload();
    await tree.getByRole('button', { name: 'Launch', exact: true }).click();
    await titleIs('Launch');
  });

  await t.test('each project has its own notes; switching projects switches notes', async () => {
    const { map: side } = await api('POST', '/api/maps', { title: 'Side project', rootLabel: 'Side project' });
    const sideIdea = await addNote('Side idea', 'Only here', { project: side.id });
    await page.reload();
    await titleIs('Launch');
    const switcher = await openProjectSwitcher(page);
    assert.match(await switcher.getByRole('button', { name: 'Open project Side project', exact: true }).innerText(), /2 ideas$/);

    await openProject(page, 'Side project');
    await tree.getByRole('button', { name: 'Side idea', exact: true }).waitFor();
    assert.equal(await button('Notes view').getAttribute('aria-pressed'), 'true', 'Switching projects stays in notes');
    assert.equal(await tree.getByRole('button', { name: 'Launch', exact: true }).count(), 0, "Another project's notes are not listed");
    await tree.getByRole('button', { name: 'Side idea', exact: true }).click();
    await titleIs('Side idea');
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText(' and now');
    // Leaving the project saves its note on the way out.
    await openProject(page, mapTitle);
    await titleIs('Launch');
    assert.equal(await tree.getByRole('button', { name: 'Side idea', exact: true }).count(), 0);
    for (let attempt = 0; attempt < 50 && (await getNote(sideIdea.id, side.id)).content === 'Only here'; attempt += 1) await page.waitForTimeout(100);
    assert.equal((await getNote(sideIdea.id, side.id)).content, 'Only here and now');

    // Search covers only this project's notes; each project reopens its own last note.
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('only here');
    await page.getByRole('status').filter({ hasText: 'No notes match' }).waitFor();
    await page.getByRole('button', { name: 'Clear search' }).click();
    await openProject(page, 'Side project');
    await titleIs('Side idea');

    // Deleting a project deletes its notes, and says so first.
    await openProjectAction(page, 'Delete project');
    const confirm = page.getByRole('dialog', { name: 'Delete “Side project”?' });
    assert.match(await confirm.textContent(), /ideas, connections and notes/);
    await confirm.getByRole('button', { name: 'Delete project' }).click();
    await confirm.waitFor({ state: 'detached' });
    await titleIs('Launch');
    assert.equal(await activeNoteId(side.id), undefined, 'The deleted project’s last note is forgotten');
  });

  await t.test('on phones the note list slides over the note', async () => {
    const phone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await openNotesIn(phone, { newNoteView: 'live', noteView: 'live' });
    await phone.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const mobile = await phone.newPage();
    mobile.on('pageerror', (error) => errors.push(error.message));
    await mobile.goto('/');
    await mobile.locator('.mindmap-viewport').waitFor();
    // Phones show both views, Find and Settings in one row, in every view.
    const row = () => Promise.all([mobile.getByRole('group', { name: 'Workspace view', exact: true }),
      ...['Mind map view', 'Notes view', 'Find projects, ideas and notes', 'Settings and account']
        .map((name) => mobile.getByRole('button', { name, exact: true }))].map((control) => control.boundingBox()));
    const inMap = await row();
    assert.ok(inMap.every((box) => Math.abs(box.y + box.height / 2 - (inMap[0].y + inMap[0].height / 2)) < 1), 'One row of controls');
    assert.ok(inMap.every((box) => box.height >= 42 && box.width >= 40), `Touch-sized controls (${JSON.stringify(inMap)})`);
    await mobile.getByRole('button', { name: 'Notes view', exact: true }).click();
    assert.equal(await mobile.getByRole('button', { name: 'Notes view', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await row(), inMap, 'Notes keeps the same top bar on phones');
    await mobile.getByRole('button', { name: 'Show notes list' }).click();
    await mobile.getByRole('button', { name: 'Launch', exact: true }).click();
    await mobile.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Launch');
    assert.equal(await mobile.locator('.notes-sidebar').isVisible(), false, 'Opening a note hides the list');
    assert.ok(await mobile.locator('.note-last-edited time').isVisible(), 'The last edit time is visible on phones');
    await mobile.getByRole('button', { name: 'Show notes list' }).click();
    await mobile.locator('.notes-sidebar-backdrop').click({ position: { x: 340, y: 400 } });
    await mobile.locator('.notes-sidebar').waitFor({ state: 'hidden' });
    const width = await mobile.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 390, `No horizontal scroll (${width}px)`);
    if (process.env.TURBO_SCREENSHOT_DIR) await mobile.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, 'notes-mobile.png') });
    await phone.close();
  });

  assert.deepEqual(errors, []);
});
