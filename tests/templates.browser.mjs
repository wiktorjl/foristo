import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { phones } from './helpers/phones.mjs';
import { openProjectAction } from './helpers/projectActions.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('templates start projects, keep branches and go into other projects', { timeout: 240000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-templates-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/apps/turbo/', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await createRequire(import.meta.url)('../server/index').startServer();
  browser = await launchBrowser();
  const origin = `http://localhost:${server.address().port}/apps/turbo/`;
  const errors = [];
  let api, token;
  const open = async (options) => {
    const context = await browser.newContext({ baseURL: origin, ...options });
    if (!token) ({ token } = await (await context.request.post('api/auth/signup', { data: { username: 'template-browser', password: 'test-password' } })).json());
    api = async (method, path, data) => {
      const response = await context.request.fetch(`api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
      assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
      return response.json();
    };
    await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => errors.push(error.message));
    return page;
  };
  const page = await open({ viewport: { width: 1400, height: 900 } });
  for (const { id } of (await api('GET', '/maps?view=metadata')).maps) await api('DELETE', `/maps/${id}`);
  await page.goto('');
  const dialog = page.getByRole('dialog');
  const card = (label) => page.locator('[data-node-id]').filter({ hasText: label }).first();
  const projects = async () => (await api('GET', '/maps?view=metadata')).maps;
  const project = async (title) => api('GET', `/maps/${(await projects()).find((map) => map.title === title).id}`);
  const menuOf = async (label, item) => {
    await card(label).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item }).click();
  };

  await t.test('from the empty workspace, by keyboard', async () => {
    await page.getByRole('button', { name: 'Start from a template' }).click();
    const gallery = page.getByRole('dialog', { name: 'New project from a template' });
    await gallery.getByRole('radio', { name: /^Project plan/ }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.type), 'search');
    await page.keyboard.type('pros and cons');
    assert.equal(await gallery.getByRole('radio').count(), 1);
    await gallery.getByRole('list', { name: 'Ideas in Decision' }).getByText('Option A').waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await gallery.waitFor({ state: 'detached' });
    await card('Option A').waitFor();
    const { map, nodes } = await project('Decision');
    assert.equal(nodes.find((node) => node.is_root).label, 'Decision');
    assert.equal((await api('GET', `/maps/${map.id}/versions`)).versions.length, 1);
    await waitFor(() => page.evaluate(() => Boolean(document.activeElement.closest('.turbo-workspace'))), { message: 'focus on the map' });
  });

  await t.test('from the project menu, with a name, after a lost reply', async () => {
    await openProjectAction(page, 'New project from a template');
    await dialog.getByText('Meeting notes', { exact: true }).click();
    await dialog.getByLabel('Project name').fill('Team meeting');
    // The first attempt is saved, but its reply never arrives; nor do the client's own retries.
    let lost = 0;
    await page.route('**/api/maps', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      if (!lost++) await route.fetch();
      return route.abort();
    });
    await dialog.getByRole('button', { name: 'Create project' }).click();
    await dialog.getByRole('alert').waitFor();
    await page.unroute('**/api/maps');
    await dialog.getByRole('button', { name: 'Create project' }).click();
    await dialog.waitFor({ state: 'detached' });
    await card('Action items').waitFor();
    assert.equal((await projects()).filter((map) => map.title === 'Team meeting').length, 1);
  });

  await t.test('a branch becomes a template with its files, says what is left out, and goes into another project', async () => {
    const { map, nodes } = await project('Team meeting');
    const items = nodes.find((node) => node.label === 'Action items');
    const uploaded = await page.request.post(`api/maps/${map.id}/assets`, { data: PNG, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'board.png' } });
    const { asset } = await uploaded.json();
    await api('PUT', `/maps/${map.id}/nodes/${items.id}`, { description: `![Board](turbo-asset://${asset.id})`, style: { shape: 'pill' },
      asset_ids: [asset.id], images: [{ asset_id: asset.id, alt: 'Board' }] });
    await api('PUT', `/maps/${map.id}/nodes/${map.root_node_id}`, { groups: [{ id: 'around', kind: 'boundary', node_ids: [items.id] }] });
    await api('PUT', `/maps/${map.id}/nodes/${nodes.find((node) => node.label === 'Action 2').id}`, { task: { status: 'done' } });
    await page.reload();
    await menuOf('Action items', 'Save branch as template…');
    const save = page.getByRole('dialog', { name: 'Save branch as template' });
    assert.equal(await save.getByLabel('Name').inputValue(), 'Action items');
    const keep = save.getByRole('checkbox', { name: /Keep the attached file or image/ });
    assert.equal(await keep.isChecked(), true);
    await keep.uncheck();
    await save.getByText('an image is replaced by its description').waitFor();
    await keep.check();
    await save.getByText('A boundary or summary around these ideas is left out').waitFor();
    assert.equal(await save.getByRole('checkbox', { name: /Clear task progress/ }).isChecked(), true);
    await save.getByLabel('Name').fill('Follow-ups');
    await save.getByRole('button', { name: 'Save template' }).click();
    await save.waitFor({ state: 'detached' });
    const [template] = (await api('GET', '/templates')).templates;
    assert.deepEqual([template.name, template.idea_count, template.file_count], ['Follow-ups', 3, 1]);
    // The template does not need the project's file.
    await api('PUT', `/maps/${map.id}/nodes/${items.id}`, { description: '', asset_ids: [], images: [] });

    await openProjectAction(page, 'Open project Decision');
    await card('Option A').waitFor();
    const before = await project('Decision');
    await menuOf('Option A', 'Insert template…');
    const insert = page.getByRole('dialog', { name: 'Insert a template' });
    await insert.getByText('Follow-ups').first().click();
    await insert.getByText('3 ideas · 1 file · Your template').waitFor();
    await insert.getByText('It is added inside “Option A”').waitFor();
    await insert.getByRole('button', { name: 'Insert', exact: true }).click();
    await insert.waitFor({ state: 'detached' });
    await card('Action items').waitFor();
    const after = await waitFor(async () => { const next = await project('Decision'); return next.nodes.length === before.nodes.length + 3 && next; }, { message: 'the saved branch' });
    const added = after.nodes.find((node) => node.label === 'Action items');
    const optionA = after.nodes.find((node) => node.label === 'Option A');
    assert.equal(after.edges.find((edge) => edge.target_node_id === added.id).source_node_id, optionA.id);
    const { assets } = await api('GET', `/maps/${after.map.id}/assets`);
    assert.deepEqual(assets.map(({ name }) => name), ['board.png']);
    assert.notEqual(assets[0].id, asset.id);
    assert.deepEqual([added.description, added.asset_ids, added.images, added.style], [`![Board](turbo-asset://${assets[0].id})`, [assets[0].id], [{ asset_id: assets[0].id, alt: 'Board' }], { shape: 'pill' }]);
    await page.locator(`[data-node-id="${added.id}"] img`).first().waitFor();
    assert.equal(after.nodes.find((node) => node.label === 'Action 2').task.status, 'todo');
    assert.equal((await api('GET', `/maps/${after.map.id}/versions`)).versions.length, 2, 'one version for the whole branch');
    await page.locator(`[data-node-id="${added.id}"].selected`).waitFor();

    await page.keyboard.press('Control+z');
    await card('Action items').waitFor({ state: 'detached' });
    await waitFor(async () => (await project('Decision')).nodes.length === before.nodes.length, { message: 'the undo to be saved' });
    await page.keyboard.press('Control+y');
    await card('Action items').waitFor();
    await waitFor(async () => (await project('Decision')).nodes.length === before.nodes.length + 3, { message: 'the redo to be saved' });
  });

  await t.test('a template is replaced, renamed and deleted', async () => {
    await openProjectAction(page, 'Save project as template');
    const save = page.getByRole('dialog', { name: 'Save project as template' });
    await save.getByLabel('Name').fill('follow-ups');
    await save.getByText('Saving replaces its ideas').waitFor();
    await save.getByRole('button', { name: 'Replace template' }).click();
    await save.waitFor({ state: 'detached' });
    const { templates } = await api('GET', '/templates');
    assert.equal(templates.length, 1);
    assert.equal(templates[0].idea_count, (await project('Decision')).nodes.length);

    await page.getByRole('button', { name: 'Find projects, ideas and notes' }).click();
    await page.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill('from a template');
    await page.keyboard.press('Enter');
    const gallery = page.getByRole('dialog', { name: 'New project from a template' });
    await gallery.getByRole('button', { name: 'Rename' }).click();
    await dialog.getByLabel('Name').fill('Choices');
    await page.keyboard.press('Enter');
    await gallery.getByRole('radio', { name: /^Choices/ }).waitFor();
    await gallery.getByRole('button', { name: 'Delete' }).click();
    await page.keyboard.press('Escape');
    await gallery.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Delete template' }).click();
    await gallery.getByText('Your own templates appear here').waitFor();
    assert.equal((await api('GET', '/templates')).templates.length, 0);
    await page.keyboard.press('Escape');
    await gallery.waitFor({ state: 'detached' });
  });

  await t.test('built-in templates work when the account\'s own cannot be loaded', async () => {
    await page.route('**/api/templates', (route) => route.fulfill({ status: 500, json: { error: 'Broken.' } }));
    await openProjectAction(page, 'New project from a template');
    await dialog.getByRole('alert').filter({ hasText: 'could not be loaded' }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Create project' }).isEnabled(), true);
    await page.unroute('**/api/templates');
    await dialog.getByRole('button', { name: 'Retry' }).click();
    await dialog.getByText('Your own templates appear here').waitFor();
    await dialog.getByRole('button', { name: 'Close templates' }).click();
  });
  await page.context().close();

  await t.test('on a phone, by touch alone', async () => {
    const phone = await open(phones['iPhone SE']);
    await phone.goto('');
    await phone.getByRole('button', { name: 'Projects', exact: true }).tap();
    await phone.getByRole('button', { name: 'New project from a template' }).tap();
    const gallery = phone.getByRole('dialog', { name: 'New project from a template' });
    assert.notEqual(await phone.evaluate(() => document.activeElement.tagName), 'INPUT', { message: 'the keyboard stays closed' });
    await gallery.getByText('Brainstorm', { exact: true }).tap();
    await gallery.getByRole('list', { name: 'Ideas in Brainstorm' }).waitFor();
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await gallery.getByRole('button', { name: 'Create project' }).tap();
    await gallery.waitFor({ state: 'detached' });
    await waitFor(async () => (await projects()).some((map) => map.title === 'Brainstorm'), { message: 'the project' });
    // The new project's root is selected: insert below it through the finder.
    await phone.getByRole('button', { name: 'Find projects, ideas and notes' }).tap();
    await phone.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill('template');
    await phone.getByRole('button', { name: /^Insert template/ }).tap();
    const insert = phone.getByRole('dialog', { name: 'Insert a template' });
    await insert.getByText('It is added inside “Brainstorm”').waitFor();
    await insert.getByText('Study notes', { exact: true }).tap();
    await insert.getByRole('button', { name: 'Insert', exact: true }).tap();
    await waitFor(async () => (await project('Brainstorm')).nodes.some((node) => node.label === 'Test yourself'), { message: 'the inserted branch' });
  });
  assert.deepEqual(errors, []);
});
