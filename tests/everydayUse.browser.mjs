import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openProjectAction, openProjectExport, openProjectImport } from './helpers/projectActions.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const localDay = (days = 0) => { const date = new Date(); date.setDate(date.getDate() + days); return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-'); };

test('everyday use: tasks, presenting, going back, pictures and phones', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-everyday-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'assets'), TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1366, height: 768 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'everyday', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const { map } = await (await context.request.post('/api/maps', { headers, data: { title: 'Summit', rootLabel: 'Summit' } })).json();
  const add = async (label, parentNodeId = map.root_node_id, description = '', x = 320, y = 0) =>
    (await (await context.request.post(`/api/maps/${map.id}/nodes`, { headers, data: { label, parentNodeId, description, x, y } })).json()).node;
  const speakers = await add('Speakers', undefined, 'Who talks, and when.', 320, -160);
  const keynote = await add('Keynote', speakers.id, 'See [[Venue#Main hall]].\n\n- **Progress:** 50%', 640, -160);
  const venue = await add('Venue', undefined, '# Main hall\n\nSeats 300.', 320, 160);
  const graph = async () => (await context.request.get(`/api/maps/${map.id}`, { headers })).json();
  const taskOf = async (id) => (await graph()).nodes.find((node) => node.id === id).task;

  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const errors = [];
  const open = async (target = context) => {
    const page = await target.newPage();
    page.setDefaultTimeout(Number(process.env.STEP_TIMEOUT) || 8_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await page.locator('.project-menu-trigger').click();
    await page.getByRole('button', { name: 'Open project Summit' }).click();
    await card(page, keynote.id).waitFor();
    return page;
  };
  const card = (page, id) => page.locator(`[data-node-id="${id}"]`);
  const selected = (page, id) => page.locator(`.mindmap-node.selected[data-node-id="${id}"]`).waitFor();
  const find = async (page, text, name = `Open idea ${text}`) => {
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill(text);
    await page.getByRole('button', { name }).first().click();
  };
  const page = await open();

  await t.test('a task gets a person and a date in details, shows on the card and can be undone', async () => {
    await card(page, keynote.id).dblclick();
    await page.getByRole('tab', { name: 'Task' }).click();
    await page.getByLabel('Person', { exact: true }).fill('Priya Nair');
    await page.getByLabel('Due date').fill(localDay(-2));
    await page.getByText(/^Late: /).first().waitFor();
    await waitFor(async () => { const task = await taskOf(keynote.id); return task?.assignee === 'Priya Nair' && task.due_date === localDay(-2) && task.status === 'todo'; });
    await page.getByRole('button', { name: 'All tasks in this project' }).click();
    const dialog = page.getByRole('dialog', { name: 'Tasks' });
    await dialog.getByText('1 late · 0 due this week').waitFor();
    await dialog.getByText('Summit › Speakers').waitFor();
    await dialog.getByLabel('Status of Keynote').selectOption('done');
    await dialog.getByText('0 late · 0 due this week').waitFor();
    await waitFor(async () => (await taskOf(keynote.id)).status === 'done');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.detail-drawer').getByRole('button', { name: /^Close/ }).first().click();
    assert.equal(await card(page, keynote.id).locator('.micro-badge.task').innerText(), 'Done');
    await page.keyboard.press('Control+z');
    await waitFor(async () => (await taskOf(keynote.id)).status === 'todo');
    assert.match(await card(page, keynote.id).locator('.micro-badge.task').innerText(), /Priya Nair · Late/i);
  });

  await t.test('Find names where an idea sits, and Back returns from it', async () => {
    await card(page, venue.id).click();
    await selected(page, venue.id);
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('keynote');
    await page.getByRole('button', { name: 'Open idea Keynote in Summit' }).filter({ hasText: 'Speakers' }).click();
    await selected(page, keynote.id);
    await page.goBack();
    await selected(page, venue.id);
    await page.goForward();
    await selected(page, keynote.id);
    await page.keyboard.press('Alt+ArrowLeft');
    await selected(page, venue.id);
  });

  await t.test('Back returns through the notes that were open, and then to the map', async () => {
    await page.getByRole('button', { name: 'Notes view' }).click();
    const title = page.getByLabel('Note title');
    await waitFor(async () => await title.inputValue() === 'Venue');
    assert.match(await page.locator('.note-backlinks').innerText(), /Keynote to Main hall/, 'a link to a heading names it');
    await page.locator('.note-backlink-chip').click();
    await waitFor(async () => await title.inputValue() === 'Keynote');
    await page.getByRole('button', { name: 'Add voice note' }).waitFor();
    await page.goBack();
    await waitFor(async () => await title.inputValue() === 'Venue');
    await page.goBack();
    await card(page, venue.id).waitFor();
    await selected(page, venue.id);
  });

  await t.test('presenting a tour never shows its notes and ends on the map', async () => {
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: 'Presentation tour' }).click();
    const editor = page.getByRole('dialog', { name: /tour/i });
    await editor.getByRole('button', { name: 'Add stop' }).click();
    await editor.getByLabel(/speaker notes/i).first().fill('SECRET reminder');
    await editor.getByRole('button', { name: 'Present', exact: true }).click();
    const stage = page.getByRole('dialog', { name: 'Presentation' });
    await stage.waitFor();
    await editor.waitFor({ state: 'hidden' });
    assert.equal((await page.locator('body').innerText()).includes('SECRET'), false);
    assert.equal(await page.locator('textarea').count(), 0);
    await page.keyboard.press('Escape');
    await stage.waitFor({ state: 'hidden' });
    await card(page, venue.id).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0, 'the editor with the notes stays closed');
  });

  await t.test('a picture in a note opens over the window', async () => {
    const upload = await context.request.post(`/api/maps/${map.id}/assets`, { headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'hall.png' }, data: PNG });
    if (!upload.ok()) { t.diagnostic(`upload: ${upload.status()} ${await upload.text()}`); }
    const { asset } = await upload.json();
    await context.request.put(`/api/maps/${map.id}/nodes/${venue.id}`, { headers, data: { description: `# Main hall\n\n![The hall](turbo-asset://${asset.id})` } });
    await page.reload();
    await card(page, venue.id).dblclick();
    await page.getByRole('button', { name: 'The hall' }).click();
    const viewer = page.getByRole('dialog', { name: 'Image: The hall' });
    await viewer.getByRole('button', { name: 'Actual size' }).click();
    await viewer.getByRole('button', { name: 'Fit to screen' }).waitFor();
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'hidden' });
    await page.locator('.detail-drawer').waitFor();
  });

  await t.test('an idea far away is linked by finding it, and a move offers to tidy up', async () => {
    await page.getByRole('button', { name: 'Close detail view' }).click();
    await card(page, keynote.id).click();
    await selected(page, keynote.id);
    await card(page, keynote.id).getByTitle(/add a cross-link/).click();
    const help = page.locator('.canvas-reconnect-help');
    await help.getByRole('button', { name: 'Find…' }).click();
    await page.getByRole('searchbox').fill('Venue');
    await page.getByRole('button', { name: 'Open idea Venue in Summit' }).click();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/link.png` });
    await help.getByRole('button', { name: 'Link to “Venue”' }).click();
    await waitFor(async () => (await graph()).edges.some((edge) => edge.kind === 'cross_link' && edge.source_node_id === keynote.id && edge.target_node_id === venue.id));
    await page.locator('[data-edge-kind="cross_link"] .edge-arrow').waitFor({ state: 'attached' });

    await card(page, keynote.id).click();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('p');
    await help.getByRole('button', { name: 'Find…' }).click();
    await page.getByRole('searchbox').fill('Venue');
    await page.getByRole('button', { name: 'Open idea Venue in Summit' }).click();
    await help.getByRole('button', { name: 'Move into “Venue”' }).click();
    const before = (await graph()).nodes.find((node) => node.id === keynote.id);
    await page.getByRole('button', { name: 'Tidy up' }).click();
    await waitFor(async () => (await graph()).nodes.find((node) => node.id === keynote.id).y !== before.y);
    for (let step = 0; step < 3; step++) await page.keyboard.press('Control+z');
    await waitFor(async () => (await graph()).edges.some((edge) => edge.source_node_id === speakers.id && edge.target_node_id === keynote.id));
  });

  await t.test('links written in notes are drawn on the map, in one step to undo', async () => {
    const lines = async () => (await graph()).edges.filter((edge) => edge.kind === 'cross_link');
    assert.equal((await lines()).length, 0);
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('draw links');
    await page.getByRole('button', { name: /Draw links between notes/ }).click();
    await page.getByText('Drew 1 link from the notes on the map').waitFor();
    assert.deepEqual((await lines()).map((edge) => [edge.source_node_id, edge.target_node_id]), [[keynote.id, venue.id]]);
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Control+z');
    await waitFor(async () => !(await lines()).length);
  });

  await t.test('one main branch is exported on its own, and the preview opens larger', async () => {
    await openProjectAction(page, 'Export image or PDF');
    const dialog = page.getByRole('dialog', { name: 'Export image or PDF' });
    await dialog.getByRole('radio', { name: /^One main branch/ }).check();
    await dialog.getByLabel('Main branch', { exact: true }).selectOption('Speakers');
    await dialog.getByText(/^2 ideas/).waitFor();
    await dialog.getByRole('button', { name: 'View larger' }).click();
    const viewer = page.getByRole('dialog', { name: 'Image: Preview of Speakers' });
    await viewer.waitFor();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/larger.png` });
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'hidden' });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/export.png` });
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download PNG' }).click()]);
    assert.equal(download.suggestedFilename(), 'Speakers.png');
    await dialog.waitFor({ state: 'hidden' });
  });

  await t.test('dated tasks go to a calendar with reminders', async () => {
    await context.request.put(`/api/maps/${map.id}/nodes/${speakers.id}`, { headers, data: { task: { status: 'todo', due_date: localDay(3), assignee: 'Ann' } } });
    await page.reload();
    await card(page, speakers.id).waitFor();
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('show tasks');
    await page.getByRole('button', { name: /Show tasks/ }).click();
    const tasks = page.getByRole('dialog', { name: 'Tasks' });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tasks.png` });
    const [download] = await Promise.all([page.waitForEvent('download'), tasks.getByRole('button', { name: 'Reminders in calendar' }).click()]);
    assert.equal(download.suggestedFilename(), 'Summit.ics');
    const file = join(temp, 'tasks.ics');
    await download.saveAs(file);
    assert.match(readFileSync(file, 'utf8'), new RegExp(`DTSTART;VALUE=DATE:${localDay(3).replaceAll('-', '')}\\r\\nDTEND`));
    await page.keyboard.press('Escape');
    await tasks.waitFor({ state: 'hidden' });
  });

  await t.test('Shift+Enter adds an idea above, in that place in the order', async () => {
    await card(page, venue.id).click();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('Budget');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Tidy up' }).waitFor();
    await waitFor(async () => {
      const { nodes, edges } = await graph();
      const order = edges.filter((edge) => edge.source_node_id === map.root_node_id && edge.kind === 'hierarchy').sort((a, b) => a.sort_order - b.sort_order)
        .map((edge) => nodes.find((node) => node.id === edge.target_node_id).label);
      return order.indexOf('Budget') >= 0 && order.indexOf('Budget') === order.indexOf('Venue') - 1;
    });
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Control+z');
    await waitFor(async () => !(await graph()).nodes.some((node) => node.label === 'Budget'));
  });

  await t.test('one deleted branch comes back from an earlier version, and newer work stays', async () => {
    const { map: { version } } = await graph();
    await context.request.delete(`/api/maps/${map.id}/nodes/${speakers.id}`, { headers, data: { insideIds: [keynote.id] } });
    const dinner = await add('Dinner', undefined, '', 320, 400);
    await page.reload();
    await card(page, dinner.id).waitFor();
    await openProjectAction(page, 'Version history');
    const dialog = page.getByRole('dialog', { name: 'Version history' });
    await dialog.getByRole('button', { name: `Select version ${version}`, exact: true }).click();
    await dialog.getByRole('region', { name: 'Is removed' }).getByText('Dinner').waitFor();
    await dialog.getByRole('region', { name: 'Comes back' }).getByRole('checkbox', { name: /Speakers and 1 idea inside/ }).check();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/versions.png` });
    // React renders from a message, so on a busy computer the next frame can come
    // before the dialog is gone. The map must get the keyboard then as well.
    await page.evaluate(() => {
      const { postMessage } = MessagePort.prototype;
      MessagePort.prototype.postMessage = function late(...message) { setTimeout(() => postMessage.apply(this, message), 100); };
      window.renderOnTime = () => { MessagePort.prototype.postMessage = postMessage; };
    });
    await dialog.getByRole('button', { name: 'Restore only the one ticked' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => window.renderOnTime());
    await selected(page, speakers.id);
    await card(page, keynote.id).waitFor();
    await card(page, dinner.id).waitFor();
    assert.match((await graph()).nodes.find((node) => node.id === keynote.id).description, /Main hall/);
    await page.locator('.mindmap-viewport:focus').waitFor();
    await page.keyboard.press('Control+z');
    await card(page, speakers.id).waitFor({ state: 'detached' });
    await card(page, dinner.id).waitFor();
    await page.keyboard.press('Control+Shift+z');
    await card(page, keynote.id).waitFor();
  });

  await t.test('a project leaves as a folder of notes and a folder of notes becomes a project', async () => {
    await openProjectExport(page);
    const exporting = page.getByRole('dialog', { name: 'Export project' });
    await exporting.getByRole('radio', { name: /Folder of notes/ }).check();
    const [download] = await Promise.all([page.waitForEvent('download'), exporting.getByRole('button', { name: /^Download/ }).click()]);
    assert.match(download.suggestedFilename(), /\.zip$/);
    const zip = join(temp, 'notes.zip');
    await download.saveAs(zip);
    assert.equal(readFileSync(zip).subarray(0, 2).toString(), 'PK');
    await page.keyboard.press('Escape');

    const importing = page.getByRole('dialog', { name: 'Import project' });
    const bring = async (input, chosen) => {
      if (!(await importing.isVisible())) await openProjectImport(page);
      await importing.getByLabel(input).setInputFiles(chosen);
    };
    await bring(/^Xmind, MindManager/, zip);
    await importing.getByRole('treeitem', { name: 'Keynote' }).waitFor();

    const folder = join(temp, 'Research');
    mkdirSync(join(folder, 'Interviews'), { recursive: true });
    writeFileSync(join(folder, 'Plan.md'), 'Read [[Ann]] first.');
    writeFileSync(join(folder, 'Interviews', 'Ann.md'), '# Ann\n\nLikes maps.');
    await bring('Folder of Markdown files', folder);
    await importing.getByRole('treeitem', { name: 'Ann' }).waitFor();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/folder.png` });
    await importing.getByRole('button', { name: /^Import/ }).click();
    await importing.waitFor({ state: 'hidden' });
    const { maps } = await (await context.request.get('/api/maps', { headers })).json();
    const research = await (await context.request.get(`/api/maps/${maps.find((item) => item.title === 'Research').id}`, { headers })).json();
    assert.deepEqual(research.nodes.map((node) => node.label).sort(), ['Ann', 'Interviews', 'Plan', 'Research']);
    await openProjectAction(page, 'Open project Summit');
    await card(page, venue.id).waitFor();
  });

  await t.test('on a phone every main button has a name, the note is one tap away and Back closes it', async () => {
    const phoneContext = await browser.newContext({ baseURL, viewport: { width: 360, height: 680 }, hasTouch: true, isMobile: true });
    await phoneContext.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const phone = await open(phoneContext);
    assert.deepEqual((await phone.locator('header button:not(.project-menu-trigger)').allInnerTexts()).map((name) => name.toLowerCase()), ['map', 'notes', 'find', 'settings']);
    await phone.locator('header').getByText(/Saved/).waitFor();
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await find(phone, 'Speakers');
    await selected(phone, speakers.id);
    await phone.getByRole('button', { name: 'Read the note of Speakers' }).tap();
    await phone.locator('.detail-drawer').getByText('Who talks, and when.').waitFor();
    await phone.goBack();
    await phone.locator('.detail-drawer').waitFor({ state: 'hidden' });
    await selected(phone, speakers.id);
    await phoneContext.close();
  });

  assert.deepEqual(errors, []);
});
