import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openProjectAction } from './helpers/projectActions.mjs';
import { phones } from './helpers/phones.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);

// Selecting, formatting, boundaries, the clipboard, layouts, templates and export
// each have tests of their own. Here one feature's result goes through the others.
test('ideas keep their look and boundaries through copying, arranging, templates and export', { timeout: 180000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-integration-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', PORT: '0', VITE_DEV: 'false' });
  const { createDatabase, databasePath } = require('../server/db');
  const db = createDatabase(databasePath());
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer({ db });
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const { request } = await browser.newContext({ baseURL });
  const { token } = await (await request.post('/api/auth/signup', { data: { username: 'integrator', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const errors = [];
  const open = async (options) => {
    const context = await browser.newContext({ baseURL, ...options });
    await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    return page;
  };
  const { map } = await api('POST', '/maps', { title: 'Source' });
  const { map: other } = await api('POST', '/maps', { title: 'Target' });
  const add = async (label, parentNodeId, x, y) => (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId, x, y })).node.id;
  const team = await add('Team', map.root_node_id, 320, 0);
  const people = [await add('Ann', team, 640, -120), await add('Ben', team, 640, 0), await add('Cleo', team, 640, 120)];
  const read = async (id) => (await api('GET', `/maps/${id}`)).nodes;
  const named = (nodes, label) => nodes.find((node) => node.label === label);

  const page = await open({ viewport: { width: 1400, height: 900 } });
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  const switchTo = (title) => openProjectAction(page, `Open project ${title}`);
  await switchTo('Source');
  await card(people[0]).waitFor();

  await t.test('several ideas are formatted and enclosed together', async () => {
    await card(people[0]).locator('.node-label-text').click();
    await card(people[1]).locator('.node-label-text').click({ modifiers: ['Shift'] });
    await page.getByRole('group', { name: 'Selected ideas' }).getByRole('button', { name: 'Format' }).click();
    await page.getByRole('button', { name: /^Shape:/ }).click();
    await page.getByRole('group', { name: 'Shape' }).getByRole('button', { name: 'Hexagon' }).click();
    await waitFor(async () => (await read(map.id)).filter((node) => node.style.shape === 'hexagon').length === 2, { message: 'Not reached: both ideas are formatted' });
    await page.keyboard.press('Escape');
    await card(people[1]).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add boundary' }).click();
    await page.getByRole('textbox', { name: 'Boundary label' }).fill('Core group');
    await page.keyboard.press('Enter');
    await waitFor(async () => named(await read(map.id), 'Team').groups[0]?.label === 'Core group', { message: 'Not reached: the boundary holds both ideas' });
    assert.deepEqual(named(await read(map.id), 'Team').groups[0].node_ids, people.slice(0, 2));
    await page.keyboard.press('Escape');
  });

  await t.test('a branch pasted into another project brings its look and boundary along', async () => {
    await card(team).locator('.node-label-text').click();
    await page.keyboard.press('Control+c');
    await switchTo('Target');
    await card(other.root_node_id).locator('.node-label-text').click();
    await page.keyboard.press('Control+v');
    await waitFor(async () => (await read(other.id)).length === 5, { message: 'Not reached: the branch is pasted' });
    const nodes = await read(other.id);
    assert.equal(named(nodes, 'Ann').style.shape, 'hexagon');
    const [group] = named(nodes, 'Team').groups;
    assert.equal(group.label, 'Core group');
    assert.deepEqual(group.node_ids, ['Ann', 'Ben'].map((label) => named(nodes, label).id));
  });

  await t.test('a layout and the exported picture show both', async () => {
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill('organization');
    await page.getByRole('button', { name: 'Arrange map: Organization chart' }).click();
    await waitFor(async () => { const nodes = await read(other.id); return named(nodes, 'Ann').y === named(nodes, 'Ben').y; }, { message: 'Not reached: the children form a row' });
    await openProjectAction(page, 'Export image or PDF');
    const dialog = page.getByRole('dialog', { name: 'Export image or PDF' });
    await dialog.getByRole('radio', { name: 'SVG', exact: true }).check();
    const waiting = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download SVG' }).click();
    const svg = readFileSync(await (await waiting).path(), 'utf8');
    for (const text of ['Core group', 'Ann', 'Ben', 'Cleo']) assert.ok(svg.includes(`>${text}</text>`), text);
    await dialog.waitFor({ state: 'detached' });
  });

  await t.test('a personal template keeps them too', async () => {
    await card(named(await read(other.id), 'Team').id).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /template/i }).last().click();
    const save = page.getByRole('dialog');
    await save.getByRole('button', { name: /^Save/ }).click();
    await waitFor(async () => (await api('GET', '/templates')).templates.length === 1, { message: 'Not reached: the template is saved' });
    const [{ id }] = (await api('GET', '/templates')).templates;
    const stored = JSON.stringify(await api('GET', `/templates/${id}`));
    assert.ok(stored.includes('Core group') && stored.includes('hexagon'));
  });

  await t.test('on a phone, the menu of every idea fits the screen and reaches its last action', async () => {
    const { defaultBrowserType: _type, ...phone } = phones['iPhone 18 Pro'];
    const mobile = await open(phone);
    await openProjectAction(mobile, 'Open project Source');
    await mobile.locator(`[data-node-id="${people[2]}"] .node-label-text`).tap();
    await mobile.getByRole('button', { name: 'More actions' }).tap();
    const menu = mobile.getByRole('menu');
    const { y, height } = await menu.boundingBox();
    assert.ok(y >= 0 && y + height <= mobile.viewportSize().height);
    await menu.getByRole('menuitem', { name: 'Add summary' }).tap();
    await mobile.getByRole('textbox', { name: 'Summary label' }).fill('Also helps');
    await mobile.keyboard.press('Enter');
    await waitFor(async () => named(await read(map.id), 'Cleo').groups[0]?.label === 'Also helps', { message: 'Not reached: the summary is saved' });
  });

  assert.deepEqual(errors, []);
});
