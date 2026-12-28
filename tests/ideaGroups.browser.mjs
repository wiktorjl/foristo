import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { phones } from './helpers/phones.mjs';
import { swipe } from './helpers/touch.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { largeMapFixture, seedLargeMap } from './fixtures/largeMap.mjs';

const require = createRequire(import.meta.url);

test('boundaries and summaries: create, edit, undo, drag, collapse, delete, culling and phones', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-idea-groups-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', PORT: '0', VITE_DEV: 'false' });
  let server, browser, db;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    db?.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const { createDatabase, databasePath } = require('../server/db.js');
  db = createDatabase(databasePath());
  server = await require('../server/index.js').startServer({ db });
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1400, height: 900 } });
  const { token, user } = await (await context.request.post('/api/auth/signup', { data: { username: 'groups', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Groups', rootLabel: 'Plan' });
  const add = async (label, x, y, parentNodeId = map.root_node_id) => (await api('POST', `/maps/${map.id}/nodes`, { label, x, y, parentNodeId })).node;
  const alpha = await add('Alpha', 330, -160);
  const alphaOne = await add('Alpha one', 640, -200, alpha.id);
  const alphaTwo = await add('Alpha two', 640, -120, alpha.id);
  const beta = await add('Beta', 330, 40);
  await add('Gamma', -330, 0);

  const saved = async () => (await api('GET', `/maps/${map.id}`));
  // Every saved group as [label of its owner, kind, label, color, labels of its members].
  const groups = async () => {
    const { nodes } = await saved();
    const names = new Map(nodes.map((node) => [node.id, node.label]));
    return nodes.flatMap((node) => node.groups.map((group) => [node.label, group.kind, group.label, group.color, group.node_ids.map((id) => names.get(id) ?? 'gone').sort().join()]));
  };
  const expectGroups = async (expected) => {
    let last;
    await waitFor(async () => { last = await groups(); return JSON.stringify(last) === JSON.stringify(expected); }).catch(() => {});
    assert.deepEqual(last, expected);
  };
  const open = async (target) => {
    await target.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const page = await target.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await page.locator('.mindmap-node').first().waitFor();
    return page;
  };
  const errors = [];
  const page = await open(context);
  const card = (node, on = page) => on.locator(`[data-node-id="${node.id}"]`);
  const label = (name, on = page) => on.getByRole('button', { name, exact: true });
  const outline = (on = page) => on.locator('.idea-group.boundary .idea-group-line');
  const popover = (name, on = page) => on.getByRole('dialog', { name, exact: true });
  const canvas = page.getByRole('region', { name: 'Mind map canvas', exact: true });
  const menu = async (node, item) => {
    await card(node).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item }).click();
  };
  const around = async (shape, cards) => {
    const box = await shape.boundingBox();
    for (const node of cards) {
      const inner = await card(node).boundingBox();
      if (!(box.x < inner.x && box.y < inner.y && box.x + box.width > inner.x + inner.width && box.y + box.height > inner.y + inner.height)) return false;
    }
    return true;
  };
  const undo = () => page.getByTestId('hud-undo-btn').click();
  const redo = () => page.getByTestId('hud-redo-btn').click();
  const screenshot = async (name, on = page) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await on.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `groups-${name}.png`), animations: 'disabled' });
  };

  await t.test('the menu adds a boundary around a branch and its label is written at once', async () => {
    const { map: { version } } = await saved();
    await menu(alpha, 'Add boundary');
    const editor = page.getByRole('textbox', { name: 'Boundary label' });
    await editor.waitFor();
    assert.equal(await editor.evaluate((element) => element === document.activeElement), true);
    await page.keyboard.type('First phase');
    await page.keyboard.press('Enter');
    await label('Boundary “First phase”, 3 ideas').waitFor();
    assert.equal(await canvas.evaluate((element) => element === document.activeElement), true, 'the keyboard is back on the map');
    assert.ok(await around(outline(), [alpha, alphaOne, alphaTwo]));
    await expectGroups([['Alpha', 'boundary', 'First phase', 'default', 'Alpha']]);
    // Edits to one idea in quick succession are saved together, as one version.
    const versions = (await saved()).map.version - version;
    assert.ok(versions === 1 || versions === 2, `at most one version for the boundary and one for its label, not ${versions}`);
    await undo();
    await undo();
    await outline().waitFor({ state: 'detached' });
    await redo();
    await redo();
    await label('Boundary “First phase”, 3 ideas').waitFor();
    assert.match(await page.locator('#canvas-keyboard-help + [role="status"]').textContent(), /In Boundary “First phase”/);
  });

  await t.test('the line opens the settings; the inside pans the map and keeps cards usable', async () => {
    const box = await outline().boundingBox();
    const world = () => page.locator('.mindmap-world').getAttribute('style');
    const inside = { x: box.x + box.width * 0.6, y: box.y + 14 };
    const start = await world();
    await page.mouse.move(inside.x, inside.y);
    await page.mouse.down();
    await page.mouse.move(inside.x + 40, inside.y + 30, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await world(), start, 'a drag inside pans');
    assert.equal(await popover('Boundary “First phase”').count(), 0);
    const moved = await outline().boundingBox();
    const edge = { x: moved.x + moved.width / 2, y: moved.y + moved.height - 1 };
    await page.mouse.move(edge.x, edge.y);
    await page.mouse.down();
    await page.mouse.move(edge.x - 40, edge.y - 30, { steps: 4 });
    await page.mouse.up();
    assert.equal(await popover('Boundary “First phase”').count(), 0, 'a pan that starts on the line does not open it');
    await page.mouse.click(edge.x - 40, edge.y - 30);
    await popover('Boundary “First phase”').waitFor();
    await screenshot('popover');
    await card(alphaOne).click();
    await popover('Boundary “First phase”').waitFor({ state: 'detached' });
  });

  await t.test('settings recolor, rename, convert and add the selected idea, each with undo', async () => {
    await card(beta).click();
    await label('Boundary “First phase”, 3 ideas').click();
    const dialog = popover('Boundary “First phase”');
    await dialog.getByRole('button', { name: 'Emerald' }).click();
    await expectGroups([['Alpha', 'boundary', 'First phase', 'emerald', 'Alpha']]);
    await dialog.getByRole('button', { name: 'Add selected idea' }).click();
    await label('Boundary “First phase”, 4 ideas').waitFor();
    assert.ok(await around(outline(), [alpha, alphaOne, alphaTwo, beta]));
    await expectGroups([['Plan', 'boundary', 'First phase', 'emerald', 'Alpha,Beta']]);
    await dialog.getByRole('textbox', { name: 'Label' }).fill('Launch');
    await page.keyboard.press('Enter');
    const renamed = popover('Boundary “Launch”');
    await renamed.getByRole('button', { name: 'Summary', exact: true }).click();
    await label('Summary “Launch”, 4 ideas').waitFor();
    await expectGroups([['Plan', 'summary', 'Launch', 'emerald', 'Alpha,Beta']]);
    await popover('Summary “Launch”').getByRole('button', { name: 'Emerald' }).focus();
    await page.keyboard.press('Control+z');
    await label('Boundary “Launch”, 4 ideas').waitFor();
    await renamed.getByText('2 ideas and everything below them').click();
    await renamed.getByRole('button', { name: 'Remove Alpha' }).click();
    await expectGroups([['Beta', 'boundary', 'Launch', 'emerald', 'Beta']]);
    await undo();
    await expectGroups([['Plan', 'boundary', 'Launch', 'emerald', 'Alpha,Beta']]);
    await renamed.getByRole('button', { name: 'Select ideas inside' }).click();
    assert.equal(await page.locator('.mindmap-node.selected').count(), 4);
    // Several ideas selected: the menu acts on all of them.
    await card(beta).click({ button: 'right' });
    await page.getByRole('menu', { name: 'Actions for 4 ideas' }).getByRole('menuitem', { name: 'Add summary' }).click();
    await page.getByRole('textbox', { name: 'Summary label' }).fill('Everything we need to do before the launch in spring');
    await page.keyboard.press('Enter');
    await expectGroups([['Plan', 'boundary', 'Launch', 'emerald', 'Alpha,Beta'], ['Plan', 'summary', 'Everything we need to do before the launch in spring', 'default', 'Alpha,Beta']]);
    await screenshot('both');
  });

  await t.test('the keyboard reaches, renames and deletes a group, and the finder offers the actions', async () => {
    await card(alphaOne).click();
    await canvas.focus();
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Edit Boundary “Launch”…' }).press('Enter');
    await popover('Boundary “Launch”').waitFor();
    assert.equal(await popover('Boundary “Launch”').evaluate((element) => element === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await canvas.evaluate((element) => element === document.activeElement), true);
    await label('Boundary “Launch”, 4 ideas').focus();
    await page.keyboard.press('Enter');
    await popover('Boundary “Launch”').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await label('Boundary “Launch”, 4 ideas').evaluate((element) => element === document.activeElement), true, 'focus returns to the label');
    await page.keyboard.press('F2');
    await page.getByRole('textbox', { name: 'Boundary label' }).press('Escape');
    await canvas.focus();
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('add summ');
    await page.getByRole('button', { name: 'Add summary' }).waitFor();
    await page.keyboard.press('Enter');
    await page.getByRole('textbox', { name: 'Summary label' }).fill('Detail');
    await page.keyboard.press('Enter');
    await waitFor(async () => (await groups()).some(([, , name]) => name === 'Detail'), { message: 'the summary to be saved' });
    await label('Summary “Detail”, 1 idea').focus();
    await page.keyboard.press('Enter');
    await label('Summary “Detail”, 1 idea').focus();
    await page.keyboard.press('Delete');
    await label('Summary “Detail”, 1 idea').waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('dialog').count(), 0, 'the selected idea is not up for deletion');
    await waitFor(async () => !(await groups()).some(([, , name]) => name === 'Detail'), { message: 'the deletion to be saved' });
  });

  await t.test('the outline follows a drag, a collapsed branch and a reload', async () => {
    const from = await card(beta).boundingBox();
    const before = await outline().boundingBox();
    await page.mouse.move(from.x + 75, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(from.x + 75, from.y + 130, { steps: 6 });
    await waitFor(async () => (await outline().boundingBox()).height > before.height + 100, { message: 'the outline to grow during the drag' });
    await page.mouse.up();
    await card(alpha).getByRole('button', { name: /^Collapse branch/ }).click();
    await waitFor(async () => (await outline().boundingBox()).width < before.width - 100, { message: 'the outline to leave the hidden ideas' });
    assert.ok(await around(outline(), [alpha, beta]));
    await card(alpha).getByRole('button', { name: /^Expand branch/ }).click();
    await page.reload();
    await label('Boundary “Launch”, 4 ideas').waitFor();
    assert.ok(await around(outline(), [alpha, alphaOne, alphaTwo, beta]));
  });

  await t.test('deleting the idea that holds a group moves the group, in one undo step', async () => {
    await api('PUT', `/maps/${map.id}/nodes/${alpha.id}`, { groups: [{ id: 'pair', kind: 'boundary', label: 'Pair', color: 'sky', node_ids: [alphaOne.id, alphaTwo.id] }] });
    await page.reload();
    await label('Boundary “Pair”, 2 ideas').waitFor();
    const kept = await groups();
    await card(alpha).click({ position: { x: 75, y: 8 } });
    await page.keyboard.press('Delete');
    await page.getByTestId('confirm-delete-node-btn').click();
    await card(alpha).waitFor({ state: 'detached' });
    await label('Boundary “Pair”, 2 ideas').waitFor();
    await label('Boundary “Launch”, 3 ideas').waitFor();
    const moved = await waitFor(async () => { const now = await groups(); return now.some(([owner, , name]) => name === 'Pair' && owner === 'Alpha one') && now; }, { message: 'the group to be saved elsewhere' });
    assert.deepEqual(moved.find(([, , name]) => name === 'Launch'), ['Plan', 'boundary', 'Launch', 'emerald', 'Alpha one,Alpha two,Beta']);
    await undo();
    await card(alpha).waitFor();
    await label('Boundary “Launch”, 4 ideas').waitFor();
    await waitFor(async () => JSON.stringify((await groups()).sort()) === JSON.stringify(kept.sort()), { message: 'undo to restore every group' });
    // Deleting it with everything inside takes the group along; undo returns it.
    await card(alpha).click({ position: { x: 75, y: 8 } });
    await page.keyboard.press('Delete');
    await page.getByRole('checkbox', { name: /Also delete/ }).check();
    await page.getByTestId('confirm-delete-node-btn').click();
    await label('Boundary “Launch”, 1 idea').waitFor();
    assert.equal(await label('Boundary “Pair”, 2 ideas').count(), 0);
    await undo();
    await label('Boundary “Pair”, 2 ideas').waitFor();
    await label('Boundary “Launch”, 4 ideas').waitFor();
  });

  await t.test('nested groups stay readable after Balanced tree', async () => {
    await page.getByRole('button', { name: 'Arrange map', exact: true }).click();
    await page.getByRole('button', { name: 'Balanced tree' }).click();
    await waitFor(async () => around(page.locator('.idea-group.boundary').first().locator('.idea-group-line'), [alpha, beta]), { message: 'the layout' });
    const boxes = await Promise.all((await page.locator('.idea-group-label').all()).map((item) => item.boundingBox()));
    for (const [index, a] of boxes.entries()) for (const b of boxes.slice(index + 1)) {
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, 'labels do not cover each other');
    }
    await screenshot('dark');
  });

  await t.test('starred highlighting dims other groups, separate trees are explained, and Notes still opens', async () => {
    const star = (node, value) => api('PUT', `/maps/${map.id}/nodes/${node.id}`, { is_starred: value });
    const dimmed = async (name) => {
      await page.reload();
      await label(name).waitFor();
      await page.getByRole('button', { name: 'Projects', exact: true }).click();
      await page.getByRole('button', { name: /^Highlight starred ideas/ }).click();
      await page.keyboard.press('Escape');
      return label(name).evaluate((element) => element.classList.contains('dimmed'));
    };
    await star(beta, true);
    assert.equal(await dimmed('Boundary “Pair”, 2 ideas'), true);
    await star(alphaOne, true);
    assert.equal(await dimmed('Boundary “Pair”, 2 ideas'), false);

    // Members can come to be in separate trees when a connection is removed.
    const { edges } = await saved();
    const cut = edges.find((edge) => edge.target_node_id === alphaTwo.id);
    await api('DELETE', `/maps/${map.id}/edges/${cut.id}`);
    await page.reload();
    await label('Boundary “Pair”, 2 ideas').click();
    await popover('Boundary “Pair”').getByRole('button', { name: 'Select ideas inside' }).click();
    const before = await groups();
    await menu(alphaOne, 'Add boundary');
    await page.getByText(/separate trees/).first().waitFor();
    assert.deepEqual(await groups(), before);

    await page.getByRole('button', { name: 'Notes view', exact: true }).click();
    await canvas.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Mind map view', exact: true }).click();
    await label('Boundary “Pair”, 2 ideas').waitFor();
    await api('POST', `/maps/${map.id}/edges`, { source_node_id: alpha.id, target_node_id: alphaTwo.id, kind: 'hierarchy' });
    await star(alphaOne, false);
    await star(beta, false);
  });

  await t.test('a phone adds, opens and deletes a boundary by touch', async (t) => {
    const { defaultBrowserType: _unused, ...device } = phones['iPhone SE'];
    const phone = await browser.newContext({ baseURL, ...device });
    t.after(() => phone.close());
    const on = await open(phone);
    await on.locator('.mindmap-node').filter({ hasText: 'Gamma' }).waitFor();
    await on.getByRole('button', { name: 'Fit map to overview' }).tap();
    await on.waitForTimeout(400);
    await screenshot('phone-map', on);
    await on.locator('.mindmap-node').filter({ hasText: 'Gamma' }).tap();
    await on.getByRole('button', { name: 'More actions', exact: true }).tap();
    await screenshot('phone-menu', on);
    await on.keyboard.press('Escape');
    await on.setViewportSize({ width: 320, height: 568 });
    for (const button of await on.locator('.mobile-dock-btn:visible').all()) {
      const size = await button.boundingBox();
      assert.ok(size.x >= 0 && size.x + size.width <= 320.5 && size.width >= 32, `${await button.textContent()} fits: ${JSON.stringify(size)}`);
    }
    await screenshot('phone-320', on);
    await on.setViewportSize({ width: 375, height: 667 });
    await on.getByRole('button', { name: 'More actions', exact: true }).tap();
    await on.getByRole('menuitem', { name: 'Add boundary' }).tap();
    const editor = on.getByRole('textbox', { name: 'Boundary label' });
    await editor.waitFor();
    const box = await editor.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 375 && box.height >= 24, `the editor is on the screen (${JSON.stringify(box)})`);
    await screenshot('phone-editor', on);
    await editor.fill('Later');
    await editor.press('Enter');
    const line = on.locator('.idea-group.boundary').filter({ has: on.locator('title', { hasText: 'Later' }) }).locator('.idea-group-line');
    const bounds = await line.boundingBox();
    const edge = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height - 1 };
    await swipe(on, edge, { x: edge.x + 30, y: edge.y + 40 });
    assert.equal(await on.getByRole('dialog').count(), 0, 'panning from the line does not open it');
    const panned = await line.boundingBox();
    assert.ok(panned.y > bounds.y + 20, 'it pans the map');
    // Chromium can send no click for a tap in the same instant as a swipe's end.
    await on.waitForTimeout(500);
    await on.touchscreen.tap(panned.x + panned.width / 2, panned.y + panned.height - 1);
    const dialog = popover('Boundary “Later”', on);
    await dialog.waitFor();
    await screenshot('phone-popover', on);
    for (const button of await dialog.getByRole('button').all()) {
      const size = await button.boundingBox();
      assert.ok(size.x >= 0 && size.x + size.width <= 375 && size.height >= 32, `${await button.textContent()} fits: ${JSON.stringify(size)}`);
    }
    await dialog.getByRole('button', { name: 'Delete', exact: true }).tap();
    await dialog.waitFor({ state: 'detached' });
    await waitFor(async () => !(await groups()).some(([, , name]) => name === 'Later'), { message: 'the deletion to be saved' });
  });

  await t.test('on a large map, a boundary stays drawn while all its cards are far away', async () => {
    const fixture = largeMapFixture(400);
    const [first, last] = [fixture.nodes[5], fixture.nodes[300]];
    // Both far outside the screen and its margin, on either side of the root.
    Object.assign(first, { x: -4000, y: -3000 });
    Object.assign(last, { x: 4000, y: 3000 });
    const ids = new Set([first.id, last.id]);
    fixture.edges = fixture.edges.filter((edge) => !ids.has(edge.source_node_id));
    seedLargeMap(db, user.id, fixture);
    db.prepare('UPDATE nodes SET groups = ? WHERE id = ?').run(JSON.stringify([
      { id: 'huge', kind: 'boundary', label: 'Huge', color: 'violet', node_ids: [...ids] },
      { id: 'away', kind: 'boundary', label: 'Away', color: 'violet', node_ids: [last.id] }]), fixture.rootId);
    await page.goto('/');
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: 'Open project Large map 400', exact: true }).click();
    await card({ id: fixture.rootId }).waitFor();
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    await waitFor(async () => await card(last).count() === 0 && await card(first).count() === 0, { message: 'the members to be culled' });
    assert.equal(await page.locator('[data-group-id="huge"]').count(), 1);
    assert.equal(await page.locator('[data-group-id="away"]').count(), 0, 'a boundary out of sight is not mounted');
    await card({ id: fixture.rootId }).click();
    await menu({ id: fixture.rootId }, 'Add summary');
    const editor = page.getByRole('textbox', { name: 'Summary label' });
    await editor.waitFor();
    const box = await editor.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 1400, 'the map moves to show the label being written');
  });

  assert.deepEqual(errors, []);
});
