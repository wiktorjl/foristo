import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { openProjectAction } from './helpers/projectActions.mjs';
import { largeMapFixture, seedLargeMap } from './fixtures/largeMap.mjs';

const require = createRequire(import.meta.url);
const pdfPages = (bytes) => bytes.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)?.length || 0;

test('maps and branches export as PNG, SVG and PDF and print, under a base path and offline', { timeout: 240000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-visual-export-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  let server, browser, db;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    db?.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const { createDatabase, databasePath } = require('../server/db');
  db = createDatabase(databasePath());
  server = await require('../server/index').startServer({ db });
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1400, height: 900 }, locale: 'en-GB' });
  const { token, user } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'visual-export', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const large = largeMapFixture(1500);
  seedLargeMap(db, user.id, large);
  const { map } = await api('POST', '/maps', { title: 'Plan: A/B' });
  const upload = await context.request.post(`/turbo/api/maps/${map.id}/assets`, { headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'red.png' },
    data: await sharp({ create: { width: 400, height: 240, channels: 3, background: '#ff0000' } }).png().toBuffer() });
  const { asset } = await upload.json();
  const add = async (label, x, y, parentNodeId = map.root_node_id, extra = {}) => (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId, x, y, ...extra })).node;
  const alpha = await add('Alpha <b>&amp;', 400, -200, undefined, { style: { fill: '#00ff00' } });
  const inner = await add('Inner idea', 750, -260, alpha.id);
  await add('שלום עולם', 750, -160, alpha.id);
  const pictured = await add('Pictured 東京 🎉', 400, 200, undefined, { asset_ids: [asset.id], images: [{ asset_id: asset.id, alt: '' }] });
  await api('POST', `/maps/${map.id}/edges`, { source_node_id: pictured.id, target_node_id: inner.id, kind: 'cross_link', label: 'supports & needs' });
  const labels = ['Plan: A/B', 'Alpha <b>&amp;', 'Inner idea', 'שלום עולם', 'Pictured 東京 🎉', 'supports & needs'];

  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content.Security.Policy/i.test(message.text())) errors.push(message.text()); });
  await page.goto('/turbo/');
  const switchTo = (title) => openProjectAction(page, `Open project ${title}`);
  await switchTo('Plan: A/B');
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  await card(alpha.id).waitFor();

  const dialog = page.getByRole('dialog', { name: 'Export image or PDF' });
  const open = async () => { await openProjectAction(page, 'Export image or PDF'); await dialog.waitFor(); };
  const format = (name) => dialog.getByRole('radio', { name, exact: true }).check();
  const download = async (name) => {
    const waiting = page.waitForEvent('download');
    await dialog.getByRole('button', { name: `Download ${name}` }).click();
    const file = await waiting;
    return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
  };
  // What a browser reads from the file: every text, and anything it would fetch.
  const readSvg = (bytes) => page.evaluate((source) => {
    const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
    return { valid: !parsed.querySelector('parsererror') && parsed.documentElement.localName === 'svg', foreign: parsed.querySelectorAll('foreignObject, script, b').length,
      texts: [...parsed.querySelectorAll('text')].map((text) => text.textContent), fonts: (source.match(/@font-face/g) || []).length,
      links: [...parsed.querySelectorAll('*')].flatMap((element) => [...element.attributes]).filter((item) => /href$/.test(item.name) && !item.value.startsWith('data:')).length };
  }, bytes.toString('utf8'));

  await t.test('PNG, with the theme behind it or nothing', async () => {
    await open();
    await page.waitForFunction(() => document.activeElement?.value === 'png');
    await dialog.getByText('5 ideas').waitFor();
    const { name, bytes } = await download('PNG');
    assert.equal(name, 'Plan_ A_B.png');
    await dialog.waitFor({ state: 'detached' });
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x + 1) * info.channels)];
    assert.deepEqual(at(0, 0).slice(0, 3), [0x0b, 0x0d, 0x12]);
    const has = (red, green, blue) => { for (let i = 0; i < data.length; i += info.channels) if (data[i] === red && data[i + 1] === green && data[i + 2] === blue) return true; return false; };
    assert.ok(has(0, 255, 0), 'the custom fill is drawn');
    assert.ok(has(254, 0, 0) || has(255, 0, 0), 'the thumbnail is drawn');

    await open();
    await dialog.getByLabel('Background', { exact: true }).selectOption('transparent');
    await dialog.getByLabel('Size', { exact: true }).selectOption('1');
    const clear = await sharp((await download('PNG')).bytes).raw().toBuffer({ resolveWithObject: true });
    assert.equal(clear.info.width, Math.round(info.width / 2));
    assert.equal(clear.info.channels, 4);
    assert.equal(clear.data[3], 0, 'the corner is transparent');
    assert.ok(clear.data.some((value, index) => index % 4 === 3 && value === 255), 'the cards are not');
    await dialog.waitFor({ state: 'detached' });
  });

  await t.test('SVG holds every label as text, its fonts and images, and nothing to fetch; it works offline', async () => {
    await open();
    await format('SVG');
    await context.setOffline(true);
    const { name, bytes } = await download('SVG');
    await context.setOffline(false);
    assert.equal(name, 'Plan_ A_B.svg');
    const svg = await readSvg(bytes);
    assert.ok(svg.valid);
    assert.equal(svg.foreign, 0);
    assert.equal(svg.links, 0);
    assert.ok(svg.fonts >= 2);
    for (const label of labels) assert.ok(svg.texts.includes(label), `${label} in ${JSON.stringify(svg.texts)}`);
    await sharp(bytes).png().toBuffer();
  });

  await t.test('a branch from its menu, and the finder\'s action', async () => {
    await card(alpha.id).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Export branch…' }).click();
    await dialog.waitFor();
    assert.ok(await dialog.getByRole('radio', { name: 'Branch “Alpha <b>&amp;”' }).isChecked());
    await dialog.getByText('3 ideas').waitFor();
    await format('SVG');
    const { name, bytes } = await download('SVG');
    assert.equal(name, 'Alpha _b_&amp;.svg');
    assert.deepEqual((await readSvg(bytes)).texts.sort(), ['Alpha <b>&amp;', 'Inner idea', 'שלום עולם'].sort());
    await dialog.waitFor({ state: 'detached' });

    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill('export pdf');
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  });

  await t.test('collapsed branches are left out unless asked for, and it says so', async () => {
    await card(alpha.id).getByRole('button', { name: /^Collapse branch/ }).click();
    await card(inner.id).waitFor({ state: 'detached' });
    await open();
    await dialog.getByText('2 ideas hidden on the map will be left out.').waitFor();
    await format('SVG');
    const without = await readSvg((await download('SVG')).bytes);
    assert.ok(without.texts.includes('+2') && !without.texts.includes('Inner idea'));
    await dialog.waitFor({ state: 'detached' });
    await open();
    await dialog.getByRole('checkbox', { name: /Include collapsed branches/ }).check();
    await format('SVG');
    const all = await readSvg((await download('SVG')).bytes);
    assert.ok(all.texts.includes('Inner idea') && !all.texts.includes('+2'));
    await dialog.waitFor({ state: 'detached' });
    await card(alpha.id).getByRole('button', { name: /^Expand branch/ }).click();
  });

  await t.test('PDF on one page or several, and print sheets', async () => {
    await open();
    await format('PDF');
    assert.equal(await dialog.getByLabel('Theme', { exact: true }).inputValue(), 'light', 'paper gets dark ink');
    assert.equal(await dialog.getByLabel('Paper', { exact: true }).inputValue(), 'a4');
    await dialog.getByText(/1 page, A4 landscape/).waitFor();
    const one = await download('PDF');
    assert.equal(one.name, 'Plan_ A_B.pdf');
    assert.ok(one.bytes.toString('latin1').startsWith('%PDF-1.5') && one.bytes.toString('latin1').endsWith('%%EOF\n'));
    assert.equal(pdfPages(one.bytes), 1);
    assert.match(one.bytes.toString('latin1'), /\/MediaBox \[0 0 841\.89 595\.276\].*\/Width 3507 \/Height 2480/s);
    await dialog.waitFor({ state: 'detached' });

    await open();
    await format('PDF');
    await dialog.getByLabel('Paper', { exact: true }).selectOption('legal');
    await dialog.getByLabel('Orientation', { exact: true }).selectOption('portrait');
    await dialog.getByLabel('Pages', { exact: true }).selectOption('split');
    const shown = Number(/(\d+) pages, Legal portrait/.exec(await dialog.locator('.visual-export-summary').textContent())[1]);
    assert.ok(shown > 1);
    assert.equal(await dialog.locator('.visual-export-page').count(), shown);
    assert.equal(pdfPages((await download('PDF')).bytes), shown);
    await dialog.waitFor({ state: 'detached' });

    await open();
    await format('Print');
    await dialog.getByLabel('Pages', { exact: true }).selectOption('split');
    const sheets = await dialog.locator('.visual-export-page').count();
    await page.evaluate(() => { window.print = () => { window.printedTitle = document.title; }; });
    await dialog.getByRole('button', { name: 'Print…' }).click();
    await page.waitForFunction(() => window.printedTitle);
    assert.equal(await page.evaluate(() => window.printedTitle), 'Plan: A/B');
    assert.equal(await page.locator('#turbo-print-sheets > svg').count(), sheets);
    assert.equal(await page.locator('#turbo-print-sheets').isVisible(), false);
    // Only Chromium can print to a file here: one page for each sheet, no more.
    if (browserName === 'chromium') {
      const paper = await page.pdf({ preferCSSPageSize: true, printBackground: true });
      assert.equal(pdfPages(paper), sheets);
    }
    await dialog.getByRole('button', { name: 'Close' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.locator('#turbo-print-sheets').count(), 0);
    assert.notEqual(await page.title(), 'Plan: A/B');
  });

  await t.test('an image that cannot be loaded is named, and the export still works', async () => {
    const thumbnails = '**/assets/*/thumbnail';
    await page.route(thumbnails, (route) => route.fulfill({ status: 503, json: { error: 'Busy' } }));
    await open();
    await format('SVG');
    const { bytes } = await download('SVG');
    assert.ok((await readSvg(bytes)).texts.includes('Image unavailable'));
    await dialog.getByText(/^Exported\. 1 image could not be loaded/).waitFor();
    await page.unroute(thumbnails);
    await dialog.getByRole('button', { name: 'Close' }).click();
  });

  await t.test('a large map exports ideas that are not on screen, keeps to the canvas limits and can be canceled', async () => {
    await switchTo('Large map 1500');
    await card(large.rootId).waitFor();
    assert.ok(await page.locator('[data-node-id]').count() < 1500, 'the map itself is culled');
    await open();
    await dialog.getByText('1,500 ideas').waitFor();
    await dialog.getByLabel('Size', { exact: true }).selectOption('4');
    await dialog.getByText(/^This map is too large for 4×/).waitFor();
    const { bytes } = await download('PNG');
    const { width, height } = await sharp(bytes, { limitInputPixels: false }).metadata();
    assert.ok(width <= 16384 && height <= 16384 && width * height <= 8000 * 8000 && width * height > 30e6, `${width} × ${height}`);
    await dialog.waitFor({ state: 'detached' });

    await open();
    await format('SVG');
    const svg = await readSvg((await download('SVG')).bytes);
    for (const node of large.nodes) assert.ok(svg.texts.includes(node.label), node.label);
    await dialog.waitFor({ state: 'detached' });

    await open();
    await format('PDF');
    await dialog.getByLabel('Pages', { exact: true }).selectOption('split');
    await dialog.getByLabel('Map size', { exact: true }).selectOption('2');
    await dialog.getByRole('alert').getByText(/more than 100 pages/).waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Download PDF' }).isDisabled());
    await dialog.getByLabel('Map size', { exact: true }).selectOption('1');
    let downloads = 0;
    page.on('download', () => { downloads++; });
    await dialog.getByRole('button', { name: 'Download PDF' }).click();
    await dialog.getByText(/^Drawing page [2-9] of \d+…$/).waitFor();
    await dialog.getByRole('button', { name: 'Cancel export' }).click();
    await dialog.getByText('Export canceled.').waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Download PDF' }).isEnabled());
    assert.equal(downloads, 0);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  });
  assert.deepEqual(errors, []);
});

test('the export fits a phone and is reached without a mouse or keyboard', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-visual-phone-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'), TURBO_BASE_PATH: '/' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 390, height: 800 }, hasTouch: true });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'visual-phone', password: 'test-password' } })).json();
  await context.request.post('/api/maps', { data: { title: 'Pocket plan' }, headers: { Authorization: `Bearer ${token}` } });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Projects', exact: true }).tap();
  await page.getByRole('button', { name: 'Export image or PDF' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Export image or PDF' });
  await dialog.waitFor();
  assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= innerWidth));
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download PNG' }).tap();
  assert.equal((await waiting).suggestedFilename(), 'Pocket plan.png');
});
