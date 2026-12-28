import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { pasteFiles } from './helpers/input.mjs';
import { phones } from './helpers/phones.mjs';
import { openProject } from './helpers/projectActions.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { brand } from '../shared/branding.mjs';

const children = (graph, id) => graph.edges.filter((edge) => edge.kind === 'hierarchy' && edge.source_node_id === id)
  .sort((a, b) => a.sort_order - b.sort_order).map((edge) => graph.nodes.find((node) => node.id === edge.target_node_id));
const named = (graph, label) => graph.nodes.filter((node) => node.label === label);
// The project as nested labels, below its root.
const tree = (graph, id = graph.nodes.find((node) => node.is_root).id) =>
  children(graph, id).map((node) => { const inside = tree(graph, node.id); return inside.length ? [node.label, inside] : node.label; });

test('ideas are copied, cut, pasted and duplicated, and text becomes branches', { timeout: 300000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-clipboard-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await createRequire(import.meta.url)('../server/index').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const desktop = await browser.newContext({ baseURL, viewport: { width: 1400, height: 900 } });
  const { token } = await (await desktop.request.post('/turbo/api/auth/signup', { data: { username: 'clipboard', password: 'test-password' } })).json();
  const api = async (method, path, data, headers) => {
    const response = await desktop.request.fetch(`/turbo/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}`, ...headers } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const upload = async (mapId, name, buffer) => (await api('POST', `/maps/${mapId}/assets`, buffer,
    { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) })).asset.id;
  const png = await sharp({ create: { width: 60, height: 40, channels: 4, background: '#2299aa' } }).png().toBuffer();
  const graph = (map) => api('GET', `/maps/${map.id}`);
  const saved = (map, check, message) => waitFor(async () => { const now = await graph(map); return check(now) && now; }, { message });
  const treeIs = async (map, expected) => {
    let now;
    try { return await waitFor(async () => { now = await graph(map); return JSON.stringify(tree(now)) === JSON.stringify(expected) && now; }); }
    catch { assert.deepEqual(tree(now), expected); }
  };
  const errors = [];
  const openPage = async (context) => {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));
    return page;
  };
  const signIn = (context) => context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);

  // A trip with everything an idea can hold, beside an idea to paste under.
  let trips = 0;
  const createTrip = async () => {
    const { map } = await api('POST', '/maps', { title: `Trips ${++trips}` });
    const add = async (label, parentNodeId, x, y, fields = {}) => (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId, x, y, ...fields })).node;
    const [ticket, photo] = [await upload(map.id, 'ticket.txt', Buffer.from('Seat 4')), await upload(map.id, 'photo.png', png)];
    const trip = await add('Trip', map.root_node_id, 420, 0);
    await api('PUT', `/maps/${map.id}/nodes/${trip.id}`, { color: 'emerald', emphasis: 'strong', icon: 'goal',
      description: `Take the **train**.\n\n![Beach](turbo-asset://${photo})`, asset_ids: [ticket], attachment_labels: { [ticket]: 'Ticket' },
      task: { status: 'in_progress', priority: 'high', due_date: null, assignee: null } });
    const [book, pack] = [await add('Book', trip.id, 760, -80), await add('Pack', trip.id, 760, 80)];
    await api('POST', `/maps/${map.id}/edges`, { source_node_id: book.id, target_node_id: pack.id, kind: 'cross_link', label: 'before' });
    const other = await add('Other', map.root_node_id, 420, 300);
    return { map, trip, book, pack, other, ticket, photo };
  };
  const assertTrip = (now, map, files) => {
    const trip = now.nodes.find((node) => node.label === 'Trip' && node.id !== files?.not);
    assert.deepEqual([trip.color, trip.emphasis, trip.icon, trip.task.status, trip.task.priority], ['emerald', 'strong', 'goal', 'in_progress', 'high']);
    assert.match(trip.description, /^Take the \*\*train\*\*\.\n\n!\[Beach\]\(turbo-asset:\/\/asset_[a-f0-9]{32}\)$/);
    assert.deepEqual(Object.values(trip.attachment_labels), ['Ticket']);
    const [book, pack] = children(now, trip.id);
    assert.ok(now.edges.some((edge) => edge.kind === 'cross_link' && edge.source_node_id === book.id && edge.target_node_id === pack.id && edge.label === 'before'));
    return trip;
  };

  await signIn(desktop);
  const page = await openPage(desktop);
  const card = (node, on = page) => on.locator(`[data-node-id="${node.id}"]`);
  const select = async (node, on = page) => { await on.getByRole('button', { name: 'Fit map to overview', exact: true }).click(); await card(node, on).locator('.node-label-text').click(); await card(node, on).and(on.locator('.mindmap-node.selected')).waitFor(); };
  const toast = (text, on = page) => on.locator('.turbo-toast', { hasText: text }).waitFor();
  const key = (name) => page.keyboard.press(`ControlOrMeta+${name}`);
  const project = async (map, on = page) => { await openProject(on, map.title); await on.locator(`[data-node-id="${map.root_node_id}"]`).waitFor(); };

  const a = await createTrip();
  const { map: b } = await api('POST', '/maps', { title: 'Elsewhere' });
  await page.goto('/turbo/');
  await project(a.map);

  await t.test('copy and paste within a project, and one undo for the whole paste', async () => {
    await select(a.trip);
    await key('c');
    await toast('Copied “Trip” with 2 inside');
    await select(a.other);
    await key('v');
    const pasted = await treeIs(a.map, [['Trip', ['Book', 'Pack']], ['Other', [['Trip', ['Book', 'Pack']]]]]);
    const copy = assertTrip(pasted, a.map, { not: a.trip.id });
    assert.deepEqual(copy.asset_ids, [a.ticket], 'files in the same project are shared, not copied');
    await key('v');
    await treeIs(a.map, [['Trip', ['Book', 'Pack']], ['Other', [['Trip', ['Book', 'Pack']], ['Trip', ['Book', 'Pack']]]]]);
    await key('z');
    await key('z');
    await treeIs(a.map, [['Trip', ['Book', 'Pack']], 'Other']);
    await key('Shift+z');
    await treeIs(a.map, [['Trip', ['Book', 'Pack']], ['Other', [['Trip', ['Book', 'Pack']]]]]);
    await key('z');
    await treeIs(a.map, [['Trip', ['Book', 'Pack']], 'Other']);
  });

  await t.test('duplicate places a copy after the original', async () => {
    await select(a.trip);
    await key('d');
    const now = await treeIs(a.map, [['Trip', ['Book', 'Pack']], ['Trip', ['Book', 'Pack']], 'Other']);
    const [first, second] = named(now, 'Trip').map(({ x, y }) => [x, y]);
    assert.notDeepEqual(first, second);
    await key('z');
    await treeIs(a.map, [['Trip', ['Book', 'Pack']], 'Other']);
  });

  await t.test('cut and paste within a project moves the ideas themselves', async () => {
    await select(a.trip);
    await key('x');
    await page.locator('.cut-node').first().waitFor();
    assert.equal(await page.locator('.cut-node').count(), 3);
    await page.keyboard.press('Escape');
    await toast('The cut was cancelled');
    assert.equal(await page.locator('.cut-node').count(), 0);
    await key('x');
    await key('v');
    await toast('Select an idea outside the cut branch');
    await select(a.other);
    await key('v');
    const moved = await treeIs(a.map, [['Other', [['Trip', ['Book', 'Pack']]]]]);
    assert.deepEqual(moved.nodes.map(({ id }) => id).sort(), [a.map.root_node_id, a.trip.id, a.book.id, a.pack.id, a.other.id].sort());
    assert.equal(await page.locator('.cut-node').count(), 0);
    await key('z');
    const back = await treeIs(a.map, [['Trip', ['Book', 'Pack']], 'Other']);
    await waitFor(async () => { const node = (await graph(a.map)).nodes.find(({ id }) => id === a.trip.id); return node.x === 420 && node.y === 0; });
    assert.ok(back);
    await select({ id: a.map.root_node_id });
    await key('x');
    await toast('The root idea can be copied, but not cut.');
  });

  await t.test('paste into another project copies the files', async () => {
    await select(a.trip);
    await key('c');
    await project(b);
    await key('v');
    const now = await treeIs(b, [['Trip', ['Book', 'Pack']]]);
    const trip = assertTrip(now, b);
    const { assets } = await api('GET', `/maps/${b.id}/assets`);
    assert.equal(assets.length, 2);
    assert.ok(assets.some(({ id }) => id === trip.asset_ids[0]) && assets.some(({ id }) => trip.description.includes(id)));
    assert.ok(assets.every(({ id }) => ![a.ticket, a.photo].includes(id)));
    // Files that are already there are used again.
    await key('v');
    await treeIs(b, [['Trip', ['Book', 'Pack']], ['Trip', ['Book', 'Pack']]]);
    assert.equal((await api('GET', `/maps/${b.id}/assets`)).assets.length, 2);
    await key('z');
    await key('z');
    await treeIs(b, []);
    await project(a.map);
    assert.deepEqual(tree(await graph(a.map)), [['Trip', ['Book', 'Pack']], 'Other']);
  });

  await t.test('cut into another project removes the originals once the copies are saved, and one undo reverses both', async () => {
    const source = await createTrip();
    await page.reload();
    await project(source.map);
    await select(source.trip);
    await key('x');
    await project(b);
    await key('v');
    await toast('Moved “Trip” with 2 inside from “Trips 2”');
    assertTrip(await treeIs(b, [['Trip', ['Book', 'Pack']]]), b);
    await treeIs(source.map, ['Other']);
    await key('z');
    await treeIs(b, []);
    const restored = await treeIs(source.map, [['Trip', ['Book', 'Pack']], 'Other']);
    const trip = restored.nodes.find(({ id }) => id === source.trip.id);
    assert.deepEqual([trip.asset_ids, trip.attachment_labels], [[source.ticket], { [source.ticket]: 'Ticket' }]);
    await key('Shift+z');
    await treeIs(b, [['Trip', ['Book', 'Pack']]]);
    await treeIs(source.map, ['Other']);
    await key('z');
    await treeIs(b, []);
  });

  await t.test('originals that changed after the cut stay', async () => {
    const source = await createTrip();
    await page.reload();
    await project(source.map);
    await select(source.trip);
    await key('x');
    await project(b);
    await api('PUT', `/maps/${source.map.id}/nodes/${source.pack.id}`, { description: 'written elsewhere' });
    await key('v');
    await toast('The originals stay in “Trips 3”');
    await treeIs(b, [['Trip', ['Book', 'Pack']]]);
    assert.deepEqual(tree(await graph(source.map)), [['Trip', ['Book', 'Pack']], 'Other']);
    await key('z');
    await treeIs(b, []);
  });

  await t.test('nothing is lost when files cannot be copied or the copies cannot be saved', async () => {
    const source = await createTrip();
    await page.reload();
    await project(source.map);
    await select(source.trip);
    await key('x');
    await project(b);
    const copies = `**/api/maps/${b.id}/assets/copy`;
    await page.route(copies, (route) => route.fulfill({ status: 409, json: { error: 'This account has no room left.' } }));
    await key('v');
    await toast('Nothing was pasted. This account has no room left.');
    await page.unroute(copies);
    const creations = `**/api/maps/${b.id}/nodes`;
    await page.route(creations, (route) => route.fulfill({ status: 422, json: { error: 'Refused' } }));
    await key('v');
    await toast('it is not saved yet, so the originals stay');
    assert.deepEqual(tree(await graph(b)), []);
    assert.deepEqual(tree(await graph(source.map)), [['Trip', ['Book', 'Pack']], 'Other']);
    await page.unroute(creations);
    await page.getByRole('button', { name: 'Retry saving' }).first().click();
    await treeIs(b, [['Trip', ['Book', 'Pack']]]);
    assert.deepEqual(tree(await graph(source.map)), [['Trip', ['Book', 'Pack']], 'Other']);
    await page.getByRole('button', { name: 'Undo action' }).click();
    await treeIs(b, []);
  });

  await t.test('another tab can paste a cut, and the tab it was made in removes the originals', async () => {
    const source = await createTrip();
    await page.reload();
    await project(source.map);
    const second = await openPage(desktop);
    await second.goto('/turbo/');
    await project(b, second);
    await page.bringToFront();
    await select(source.trip);
    await key('x');
    await toast('Cut “Trip” with 2 inside');
    await second.bringToFront();
    await second.locator(`[data-node-id="${b.root_node_id}"] .node-label-text`).click();
    await second.keyboard.press('ControlOrMeta+v');
    await toast('Moved “Trip” with 2 inside', second);
    await treeIs(b, [['Trip', ['Book', 'Pack']]]);
    await treeIs(source.map, ['Other']);
    await page.bringToFront();
    await page.locator('#root').waitFor();
    await key('z');
    await treeIs(source.map, [['Trip', ['Book', 'Pack']], 'Other']);
    await second.bringToFront();
    await second.keyboard.press('ControlOrMeta+z');
    await treeIs(b, []);
    await second.close();
  });

  await t.test('files that are gone are named, and the rest is pasted', async () => {
    const source = await createTrip();
    await page.reload();
    await project(source.map);
    await select(source.trip);
    await key('c');
    await project(b);
    await api('DELETE', `/maps/${source.map.id}`);
    await key('v');
    await toast('2 files could not be copied, because they no longer exist');
    const now = await treeIs(b, [['Trip', ['Book', 'Pack']]]);
    assert.deepEqual(named(now, 'Trip')[0].asset_ids, []);
    await key('z');
    await treeIs(b, []);
  });

  await t.test('text becomes branches, and a long text is shown first', async () => {
    await page.reload();
    await project(b);
    const pasteText = async (text) => {
      await select({ id: b.root_node_id });
      await page.evaluate((value) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', value);
        const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData });
        if (!event.clipboardData?.types.length) Object.defineProperty(event, 'clipboardData', { value: clipboardData });
        document.activeElement.dispatchEvent(event);
      }, text);
    };
    await pasteText('Launch\n  - [x] Write **news**\n    for everyone\n  - Invite\n');
    const now = await treeIs(b, [['Launch', ['Write news', 'Invite']]]);
    const [news] = named(now, 'Write news');
    assert.deepEqual([news.task.status, news.description], ['done', 'for everyone']);
    await key('z');
    await treeIs(b, []);

    await pasteText(Array.from({ length: 60 }, (_, index) => `Line ${index}`).join('\n'));
    const dialog = page.getByRole('dialog', { name: 'Paste text as branches' });
    await dialog.getByText('60 ideas', { exact: true }).waitFor();
    assert.deepEqual(tree(await graph(b)), []);
    await dialog.getByLabel('Text to add').fill('# One\ntext\n## Two');
    await dialog.getByText('2 ideas in 2 levels').waitFor();
    assert.deepEqual(await dialog.getByRole('listitem').allTextContents(), ['Level 1: One', 'Level 2: Two']);
    await dialog.getByRole('button', { name: 'Add' }).click();
    await dialog.waitFor({ state: 'detached' });
    await treeIs(b, [['One', ['Two']]]);
    assert.ok(await page.getByRole('region', { name: 'Mind map canvas', exact: true }).evaluate((map) => map.contains(document.activeElement)), 'focus is back on the map');
    await key('z');
    await treeIs(b, []);

    await pasteText('x\n'.repeat(1_100_000));
    await toast('This text is too long to paste');
  });

  await t.test('text fields, selected text and pasted images work as before', async () => {
    await project(a.map);
    await select(a.other);
    await page.keyboard.press('e');
    const field = page.locator('input:focus, textarea:focus');
    await field.waitFor();
    await field.fill('Other');
    await key('a');
    await key('c');
    await page.keyboard.press('End');
    await key('v');
    assert.equal(await field.inputValue(), 'OtherOther');
    await page.keyboard.press('Escape');
    assert.equal(named(await graph(a.map), 'Trip').length, 1);
    await select(a.other);
    await pasteFiles(card(a.other), [{ name: 'pasted.png', type: 'image/png', bytes: png }]);
    await saved(a.map, (now) => now.nodes.find(({ id }) => id === a.other.id).images.length === 1, 'the pasted image was not saved');
    assert.deepEqual(tree(await graph(a.map)), [['Trip', ['Book', 'Pack']], 'Other']);
  });

  await t.test('the menu and the finder offer the same without the keyboard shortcuts', async () => {
    // Firefox has no such permissions: it asks, unless this site did the copying.
    if (browserName === 'chromium') await desktop.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
    await card(a.trip).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Copy(?! style)/ }).click();
    await toast('Copied “Trip” with 2 inside');
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^- \[\/\] Trip\n\n {2}Take the \*\*train\*\*/);
    await select(a.other);
    await key('k');
    await page.locator('input:focus').fill('Paste');
    await page.getByRole('button', { name: /^Paste(?! text| style)/ }).click();
    await treeIs(a.map, [['Trip', ['Book', 'Pack']], ['Other', [['Trip', ['Book', 'Pack']]]]]);
    await key('z');
    await treeIs(a.map, [['Trip', ['Book', 'Pack']], 'Other']);
  });

  await t.test('a phone copies, cuts and pastes from the menu when the clipboard cannot be read', async () => {
    const source = await createTrip();
    const { defaultBrowserType: _type, ...phone } = phones['iPhone 18 Pro'];
    const context = await browser.newContext({ baseURL, ...phone });
    await signIn(context);
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { write: async () => { throw new DOMException('', 'NotAllowedError'); }, read: async () => { throw new DOMException('', 'NotAllowedError'); } } });
      document.execCommand = () => false;
    });
    const mobile = await openPage(context);
    await mobile.goto('/turbo/');
    await project(source.map, mobile);
    const choose = async (name) => {
      await mobile.getByRole('button', { name: 'More actions' }).tap();
      await mobile.getByRole('menuitem', { name }).tap();
    };
    await card(source.trip, mobile).locator('.node-label-text').tap();
    await choose(/^Copy(?! style)/);
    await toast('You can paste it in this tab only', mobile);
    await project(b, mobile);
    await card({ id: b.root_node_id }, mobile).locator('.node-label-text').tap();
    await choose(/^Paste(?! text| style)/);
    await toast(`The browser did not let ${brand.name} read the clipboard`, mobile);
    assertTrip(await treeIs(b, [['Trip', ['Book', 'Pack']]]), b);
    await choose(/^Paste text as branches/);
    const dialog = mobile.getByRole('dialog', { name: 'Paste text as branches' });
    await dialog.getByLabel('Text to add').fill('Bags\n- Red');
    await dialog.getByRole('button', { name: 'Add' }).tap();
    await treeIs(b, [['Trip', ['Book', 'Pack', ['Bags', ['Red']]]]]);
    await context.close();
  });

  assert.deepEqual(errors, []);
});
