import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { phones } from './helpers/phones.mjs';
import { gesture, swipe } from './helpers/touch.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { largeMapFixture, seedLargeMap } from './fixtures/largeMap.mjs';

const require = createRequire(import.meta.url);

// A server with one account, and pages of it in any kind of device.
async function start(t) {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-multi-select-'));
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
  const { token, user } = await (await request.post('/api/auth/signup', { data: { username: 'selector', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const errors = [];
  const open = async (options = { viewport: { width: 1400, height: 900 } }) => {
    const context = await browser.newContext({ baseURL, ...options });
    await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    return page;
  };
  return { api, open, db, user, errors };
}

// Root with Alpha (Alpha 1, Alpha 2), Beta (Beta 1), Gamma and Delta.
async function project(api) {
  const { map } = await api('POST', '/maps', { title: 'Several' });
  const root = (await api('GET', `/maps/${map.id}`)).nodes[0].label;
  const ids = { Root: map.root_node_id };
  for (const [label, parent, x, y] of [['Alpha', 'Root', 300, -200], ['Beta', 'Root', 300, 0], ['Gamma', 'Root', 300, 120], ['Delta', 'Root', 300, 240],
    ['Alpha 1', 'Alpha', 560, -240], ['Alpha 2', 'Alpha', 560, -160], ['Beta 1', 'Beta', 560, 0]]) {
    ids[label] = (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId: ids[parent], x, y })).node.id;
  }
  const read = async () => {
    const graph = await api('GET', `/maps/${map.id}`);
    const label = Object.fromEntries(graph.nodes.map((node) => [node.id, node.label]));
    return { version: graph.map.version, labels: graph.nodes.map((node) => node.label).sort(),
      node: Object.fromEntries(graph.nodes.map((node) => [node.label, node])),
      below: (parent) => graph.edges.filter((edge) => edge.kind === 'hierarchy' && label[edge.source_node_id] === parent)
        .sort((a, b) => a.sort_order - b.sort_order).map((edge) => label[edge.target_node_id]) };
  };
  return { map, ids, read, root };
}

const helpers = (page, ids) => {
  const card = (label) => page.locator(`[data-node-id="${ids[label]}"]`);
  const selected = async () => {
    const chosen = await page.locator('.mindmap-node.selected').evaluateAll((cards) => cards.map((item) => item.dataset.nodeId));
    return Object.keys(ids).filter((label) => chosen.includes(ids[label])).sort();
  };
  const expectSelected = async (...labels) => {
    try { await waitFor(async () => (await selected()).join() === labels.sort().join(), { timeout: 4000 }); }
    catch { assert.deepEqual(await selected(), labels); }
  };
  const middle = async (label) => {
    const box = await card(label).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
  };
  return { card, expectSelected, middle, drag, toolbar: page.getByRole('group', { name: 'Selected ideas' }) };
};

test('ideas are selected by click, area and keyboard, then moved, aligned, starred, reparented and deleted together', { timeout: 120000 }, async (t) => {
  const { api, open, errors } = await start(t);
  const { map, ids, read, root } = await project(api);
  const page = await open();
  const { card, expectSelected, middle, drag, toolbar } = helpers(page, ids);
  const saved = (check, message) => waitFor(async () => check(await read()), { message });
  await card('Beta').click();
  await expectSelected('Beta');
  assert.equal(await toolbar.count(), 0);

  // Clicks.
  await card('Gamma').click({ modifiers: ['Shift'] });
  await card('Delta').click({ modifiers: ['ControlOrMeta'] });
  await expectSelected('Beta', 'Delta', 'Gamma');
  assert.match(await toolbar.innerText(), /3\s*selected/);
  assert.equal(await page.getByRole('button', { name: /^Add child/ }).and(page.locator('[data-node-id] *, .mindmap-canvas *')).count(), 0, 'no quick actions for several');
  await page.getByRole('group', { name: 'Gamma, selected' }).waitFor();
  assert.match(await page.getByRole('region', { name: 'Mind map canvas', exact: true }).getByRole('status').first().textContent(), /3 ideas selected\. Delta/);
  await card('Delta').click({ modifiers: ['Shift'] });
  await expectSelected('Beta', 'Gamma');
  await page.keyboard.press('Escape');
  await expectSelected('Gamma');

  // Keyboard.
  await page.keyboard.press('Shift+ArrowDown');
  await expectSelected('Delta', 'Gamma');
  await page.keyboard.press('Shift+ArrowUp');
  await expectSelected('Gamma');
  await page.keyboard.press('ControlOrMeta+a');
  await expectSelected(...Object.keys(ids));
  await card('Beta').click();
  await expectSelected('Beta');

  // A click on the empty map deselects one idea or several; panning does not.
  const empty = async () => {
    const box = await card('Delta').boundingBox();
    return { x: box.x, y: box.y + box.height + 110 };
  };
  let spot = await empty();
  await drag(spot, { x: spot.x + 30, y: spot.y + 10 });
  await expectSelected('Beta');
  spot = await empty();
  await page.mouse.click(spot.x, spot.y);
  await expectSelected();
  await card('Beta').click();
  await card('Gamma').click({ modifiers: ['Shift'] });
  await expectSelected('Beta', 'Gamma');
  await page.mouse.click(spot.x, spot.y);
  await expectSelected();
  await toolbar.waitFor({ state: 'detached' });

  // While a parent is being chosen the click only cancels that, and open details stay.
  await card('Beta').click();
  await page.keyboard.press('p');
  await page.getByText('Choose a different parent for “Beta”.').waitFor();
  await page.mouse.click(spot.x, spot.y);
  await page.getByText('Choose a different parent for “Beta”.').waitFor({ state: 'detached' });
  await expectSelected('Beta');
  await page.keyboard.press('Space');
  await page.locator('.detail-drawer').waitFor();
  spot = await empty();
  await page.mouse.click(spot.x, spot.y);
  await expectSelected();
  assert.equal(await page.locator('#detail-node-label').inputValue(), 'Beta');
  await page.keyboard.press('Escape');
  await page.locator('.detail-drawer').waitFor({ state: 'detached' });
  await card('Beta').click();
  await expectSelected('Beta');

  // The map has stopped gliding to the ideas the arrow keys reached.
  let last = null;
  await waitFor(async () => { const now = await middle('Beta'); const still = last && now.x === last.x && now.y === last.y; last = now; return still; }, { interval: 150 });

  // An area, drawn from beside the quick actions of Beta; Escape while drawing leaves things alone.
  const beta = await card('Beta').boundingBox(), delta = await card('Delta').boundingBox();
  const from = { x: beta.x + beta.width + 160, y: beta.y + beta.height + 30 }, to = { x: beta.x + 100, y: delta.y + 5 };
  await page.keyboard.down('Shift');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await expectSelected('Delta', 'Gamma');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expectSelected('Beta');
  await drag(from, to);
  await page.keyboard.up('Shift');
  await expectSelected('Delta', 'Gamma');

  // Dragging one moves the others too, each with its branch, once.
  await card('Alpha').click({ modifiers: ['Shift'] });
  await card('Alpha 1').click({ modifiers: ['Shift'] });
  await expectSelected('Alpha', 'Alpha 1', 'Delta', 'Gamma');
  const before = await read();
  const grip = await middle('Gamma');
  await drag(grip, { x: grip.x + 60, y: grip.y + 40 });
  await expectSelected('Alpha', 'Alpha 1', 'Delta', 'Gamma');
  const shift = (state, label) => [state.node[label].x - before.node[label].x, state.node[label].y - before.node[label].y];
  await saved((state) => shift(state, 'Gamma')[0] > 50, 'the drag was not saved');
  let now = await read();
  for (const label of ['Alpha', 'Alpha 1', 'Alpha 2', 'Delta']) assert.deepEqual(shift(now, label), shift(now, 'Gamma'), label);
  assert.deepEqual(shift(now, 'Beta'), [0, 0]);
  await page.keyboard.press('ControlOrMeta+z');
  await saved((state) => ['Alpha', 'Alpha 1', 'Alpha 2', 'Delta', 'Gamma'].every((label) => !shift(state, label)[0]), 'one undo must take the whole drag back');

  // With Shift held a drag still moves only that idea.
  const alone = await middle('Beta');
  await page.keyboard.down('Shift');
  await drag(alone, { x: alone.x - 40, y: alone.y });
  await page.keyboard.up('Shift');
  await saved((state) => shift(state, 'Beta')[0] < -30, 'the single drag was not saved');
  assert.deepEqual(shift(await read(), 'Beta 1'), [0, 0]);
  await expectSelected('Beta');

  // Star and align from the toolbar and menus.
  await card('Gamma').click({ modifiers: ['Shift'] });
  await toolbar.getByRole('button', { name: 'Star or remove star' }).click();
  await saved((state) => state.node.Beta.is_starred && state.node.Gamma.is_starred && !state.node.Delta.is_starred, 'stars were not saved');
  await card('Gamma').click({ button: 'right' });
  await expectSelected('Beta', 'Gamma');
  await page.getByRole('menu', { name: 'Actions for 2 ideas' }).getByRole('menuitem', { name: 'Align…' }).click();
  await page.getByRole('menu', { name: 'Align and distribute' }).getByRole('menuitem', { name: 'Align left edges' }).click();
  await waitFor(async () => Math.abs((await card('Beta').boundingBox()).x - (await card('Gamma').boundingBox()).x) < 1.5, { message: 'left edges must line up' });

  // Move to…, from the keyboard: the branch being moved is not on offer.
  await card('Alpha 1').click();
  await card('Beta').click({ modifiers: ['Shift'] });
  await toolbar.getByRole('button', { name: 'Move to…' }).click();
  const picker = page.getByRole('dialog', { name: 'Move 2 ideas to' });
  await picker.waitFor();
  assert.deepEqual(await picker.getByRole('option').allInnerTexts(), [root, 'Alpha', 'Alpha 2', 'Gamma', 'Delta']);
  await picker.getByRole('combobox').fill('gam');
  await page.keyboard.press('Enter');
  await picker.waitFor({ state: 'detached' });
  await saved((state) => state.below('Gamma').join() === 'Alpha 1,Beta', 'the move was not saved');
  now = await read();
  assert.deepEqual([now.below('Beta'), now.below('Alpha')], [['Beta 1'], ['Alpha 2']]);
  await expectSelected('Alpha 1', 'Beta');
  await page.keyboard.press('ControlOrMeta+z');
  await saved((state) => !state.below('Gamma').length && state.below('Alpha').join() === 'Alpha 1,Alpha 2', 'one undo must take the move back');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await saved((state) => state.below('Gamma').join() === 'Alpha 1,Beta', 'the move was not redone');
  const { versions } = await api('GET', `/maps/${map.id}/versions`);
  assert.equal(versions.filter((version) => version.summary === 'Moved 2 ideas into “Gamma”').length, 1);

  // P moves all of them as well, onto the idea clicked.
  await page.keyboard.press('p');
  await page.getByText('Choose a different parent for 2 ideas.').waitFor();
  await page.keyboard.press('Escape');
  await expectSelected('Alpha 1', 'Beta');
  await page.keyboard.press('p');
  await card('Delta').click();
  await saved((state) => state.below('Delta').join() === 'Alpha 1,Beta', 'the reparent was not saved');

  // Related ideas, by palette.
  await card('Alpha').click();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByLabel('Search projects, ideas and notes').fill('select branch');
  await page.getByRole('button', { name: 'Select branch' }).click();
  await expectSelected('Alpha', 'Alpha 2');

  // Delete: what is inside stays unless ticked, the root always does.
  await card('Beta').click();
  await card('Gamma').click({ modifiers: ['Shift'] });
  await card('Root').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  const confirm = page.getByRole('dialog', { name: 'Delete 2 ideas?' });
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /root idea is selected too\. It cannot be deleted/);
  await confirm.getByRole('button', { name: 'Delete 2 ideas' }).click();
  await saved((state) => !state.labels.includes('Beta') && !state.labels.includes('Gamma') && state.labels.includes('Beta 1'), 'the deletion was not saved');
  await page.keyboard.press('ControlOrMeta+z');
  await saved((state) => state.labels.length === 8 && state.below('Beta').join() === 'Beta 1' && state.below('Delta').join() === 'Alpha 1,Beta', 'one undo must bring them back');
  await card('Alpha').click();
  await card('Beta').click({ modifiers: ['Shift'] });
  await toolbar.getByRole('button', { name: 'Delete selected ideas' }).click();
  await confirm.getByRole('checkbox').check();
  await confirm.getByRole('button', { name: 'Delete 4 ideas' }).click();
  await saved((state) => state.labels.length === 4, 'the branches were not deleted');
  await page.reload();
  await card('Delta').waitFor();
  assert.equal(await page.locator('[data-node-id]').count(), 4);
  assert.deepEqual(errors, []);
});

test('related ideas are selected, tidied and moved, whatever is collapsed or fails to save', { timeout: 90000 }, async (t) => {
  const { api, open, errors } = await start(t);
  const { ids, read } = await project(api);
  const page = await open();
  const { card, expectSelected, middle, drag, toolbar } = helpers(page, ids);
  const choose = async (label, item) => {
    await card(label).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item }).click();
  };
  await card('Beta').click();
  await page.waitForTimeout(400);
  await choose('Beta', 'Select siblings');
  await expectSelected('Alpha', 'Beta', 'Delta', 'Gamma');
  await choose('Beta', 'Select children');
  await expectSelected('Alpha 1', 'Alpha 2', 'Beta 1');

  // An area drawn with Ctrl or ⌘ as well adds to the selection.
  const delta = await card('Delta').boundingBox();
  await page.keyboard.down('Shift');
  await page.keyboard.down('ControlOrMeta');
  await drag({ x: delta.x + delta.width + 40, y: delta.y + delta.height + 30 }, { x: delta.x + 30, y: delta.y + 10 });
  await page.keyboard.up('ControlOrMeta');
  await page.keyboard.up('Shift');
  await expectSelected('Alpha 1', 'Alpha 2', 'Beta 1', 'Delta');

  // Collapsing a branch takes what it hides out of the selection.
  await page.getByRole('button', { name: /^Collapse.*Beta/ }).first().click();
  await expectSelected('Alpha 1', 'Alpha 2', 'Delta');
  await card('Beta').click();
  await card('Alpha').click({ modifiers: ['Shift'] });
  await toolbar.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Select branches' }).click();
  await expectSelected('Alpha', 'Alpha 1', 'Alpha 2', 'Beta', 'Beta 1');

  // Tidy arranges the ideas below the selected ones and leaves the others alone.
  const from = await middle('Alpha 1');
  await page.keyboard.press('Escape');
  await card('Alpha 1').click();
  await drag(from, { x: from.x + 120, y: from.y + 230 });
  await waitFor(async () => (await read()).node['Alpha 1'].y > -100, { message: 'the drag was not saved' });
  const messy = await read();
  await card('Alpha').click();
  await card('Beta').click({ modifiers: ['Shift'] });
  await toolbar.getByRole('button', { name: 'Align and distribute' }).click();
  await page.getByRole('menuitem', { name: 'Tidy branches' }).click();
  await waitFor(async () => (await read()).node['Alpha 1'].y < messy.node['Alpha 1'].y - 50, { message: 'the branch was not tidied' });
  const tidy = await read();
  for (const label of ['Alpha', 'Beta', 'Gamma', 'Delta']) assert.deepEqual([tidy.node[label].x, tidy.node[label].y], [messy.node[label].x, messy.node[label].y], label);

  // A move the server cannot take yet is kept and sent again.
  let refused = 0;
  await page.route('**/branch-moves', (route) => (refused++ ? route.fallback() : route.fulfill({ status: 503, body: '{"error":"Busy"}', contentType: 'application/json' })));
  await toolbar.getByRole('button', { name: 'Move to…' }).click();
  await page.getByRole('option', { name: 'Gamma' }).click();
  await waitFor(() => refused > 0);
  await retrySaving(page);
  await waitFor(async () => (await read()).below('Gamma').join() === 'Alpha,Beta', { message: 'the move was lost' });
  assert.deepEqual((await read()).below('Alpha'), ['Alpha 1', 'Alpha 2']);
  assert.deepEqual(errors, []);
});

test('on a phone, Select in the dock makes taps add ideas until Done', { timeout: 90000 }, async (t) => {
  const { api, open, errors } = await start(t);
  const { ids, read } = await project(api);
  const page = await open(phones['Galaxy S26']);
  const { card, expectSelected, middle, toolbar } = helpers(page, ids);
  await card('Beta').waitFor();
  const tap = async (label) => gesture(page, [[await middle(label)]]);
  const select = page.getByRole('button', { name: 'Select several ideas' });
  await select.tap();
  assert.match(await toolbar.innerText(), /Tap ideas/);
  await tap('Beta');
  await tap('Gamma');
  await expectSelected('Beta', 'Gamma');
  // A second tap takes an idea out rather than opening its details.
  await tap('Gamma');
  await expectSelected('Beta');
  await tap('Alpha 2');
  await expectSelected('Beta', 'Alpha 2');
  const [bar, dock] = [await toolbar.boundingBox(), await page.locator('.mobile-bottom-dock').boundingBox()];
  assert.ok(bar.y + bar.height <= dock.y && bar.x >= 0 && bar.x + bar.width <= 360, 'the toolbar fits above the dock');
  for (const button of await toolbar.getByRole('button').all()) assert.ok((await button.boundingBox()).width >= 34, 'every button can be tapped');

  const before = await read();
  const grip = await middle('Alpha 2');
  await swipe(page, grip, { x: grip.x, y: grip.y + 40 });
  await waitFor(async () => (await read()).node.Beta.y > before.node.Beta.y + 10, { message: 'a drag must move both' });
  await expectSelected('Beta', 'Alpha 2');
  // Chromium can send no click for a tap in the same instant as a swipe's end.
  await page.waitForTimeout(500);
  await toolbar.getByRole('button', { name: 'Move to…' }).tap();
  await page.getByRole('option', { name: 'Gamma' }).tap();
  await waitFor(async () => (await read()).below('Gamma').join() === 'Alpha 2,Beta', { message: 'the move was not saved' });
  await toolbar.getByRole('button', { name: 'Done selecting' }).tap();
  await toolbar.waitFor({ state: 'detached' });
  await tap('Alpha');
  await expectSelected('Alpha');

  // A tap on a connection keeps the idea selected; one on the empty map does not.
  const line = await page.locator('.edge-group[data-edge-kind="hierarchy"] .edge-hit-target').evaluateAll((paths) => {
    for (const path of paths) for (const part of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const at = path.getPointAtLength(path.getTotalLength() * part).matrixTransform(path.getScreenCTM());
      if (document.elementFromPoint(at.x, at.y) === path) return { x: at.x, y: at.y };
    }
    return null;
  });
  assert.ok(line, 'a connection can be tapped');
  await gesture(page, [[line]]);
  await page.waitForTimeout(400);
  await expectSelected('Alpha');
  const spot = await page.evaluate(() => {
    const map = document.querySelector('.mindmap-viewport').getBoundingClientRect();
    for (let y = map.top + 120; y < map.bottom - 120; y += 20) for (let x = map.left + 30; x < map.right - 30; x += 20) {
      if (document.elementFromPoint(x, y)?.matches('.mindmap-viewport, .canvas-grid-backdrop, .mindmap-world')) return { x, y };
    }
    return null;
  });
  await gesture(page, [[spot]]);
  await expectSelected();
  assert.deepEqual(errors, []);
});

test('in a map of 1,000 ideas an area and a drag reach ideas that are not drawn', { timeout: 120000 }, async (t) => {
  const { api, open, db, user, errors } = await start(t);
  db.prepare('DELETE FROM maps WHERE user_id = ?').run(user.id);
  const fixture = largeMapFixture(1000);
  seedLargeMap(db, user.id, fixture);
  const page = await open();
  await page.locator(`[data-node-id="${fixture.rootId}"]`).waitFor();
  const { toolbar } = helpers(page, {});
  await page.getByRole('button', { name: 'Center root', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.hud-zoom-readout')?.textContent === '100%');
  await page.keyboard.press('ControlOrMeta+a');
  await toolbar.getByText('1000').waitFor();
  const box = await page.locator(`[data-node-id="${fixture.rootId}"]`).boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await waitFor(async () => await page.locator('[data-node-id]').count() < 400, { message: 'most ideas must not be drawn' });
  await page.evaluate(() => {
    window.testFrames = [];
    let last = performance.now();
    const step = (now) => { window.testFrames.push(now - last); last = now; requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 80, at.y + 30, { steps: 30 });
  await page.mouse.up();
  const frames = await page.evaluate(() => window.testFrames.sort((a, b) => a - b));
  t.diagnostic(`dragging 1,000 ideas: median frame ${frames[Math.floor(frames.length / 2)].toFixed(1)} ms, slowest ${frames.at(-1).toFixed(1)} ms`);
  const before = new Map(fixture.nodes.map((node) => [node.id, node]));
  await waitFor(async () => (await api('GET', `/maps/${fixture.id}`)).nodes.every((node) => node.x !== before.get(node.id).x), { message: 'every idea must move' });

  // Zoomed out, then an area drawn while the view moves away from its corner.
  await page.keyboard.press('Escape');
  await page.keyboard.down('Shift');
  await page.mouse.move(40, 860);
  await page.mouse.down();
  await page.mouse.move(700, 300, { steps: 5 });
  const small = await page.locator('.mindmap-node.selected').count();
  await page.keyboard.up('Shift');
  await page.keyboard.down('Control');
  for (let step = 0; step < 6; step += 1) await page.mouse.wheel(0, 240);
  await page.keyboard.up('Control');
  await page.mouse.move(705, 305);
  await page.mouse.up();
  await waitFor(async () => Number((await toolbar.innerText()).match(/\d+/)?.[0]) >= small, { message: 'the area must stay selected' });
  assert.deepEqual(errors, []);
});
