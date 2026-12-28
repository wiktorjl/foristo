import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

// Work that must not grow with the size of a map or note. These count what the
// app does, not how long it takes, so a busy machine cannot fail them.
test('maps and notes with a lot in them only do the work a change needs', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-large-content-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'uploads'), TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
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

  // Opens a project with these ideas under its root, for a new account.
  const openMap = async (t, name, rootDescription, ideas) => {
    const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
    t.after(() => context.close());
    const { token } = await (await context.request.post('/api/auth/signup', { data: { username: name, password: 'test-password' } })).json();
    const api = async (method, path, options) => {
      const response = await context.request.fetch(`/api${path}`, { method, ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } });
      assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
      return response.json();
    };
    const { map } = await api('POST', '/maps', { data: { title: name, rootLabel: 'Root' } });
    const path = `/maps/${map.id}`;
    db.prepare('UPDATE nodes SET description = ? WHERE id = ?').run(rootDescription, map.root_node_id);
    for (const { description = '', ...idea } of await ideas({ api, path })) {
      await api('POST', `${path}/nodes`, { data: { parentNodeId: map.root_node_id, ...idea } });
      db.prepare('UPDATE nodes SET description = ? WHERE id = ?').run(description, idea.id);
    }
    await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    return { page, api, path, root: page.locator(`[data-node-id="${map.root_node_id}"]`), open: async () => {
      await page.goto('/');
      await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();
      await page.evaluate(() => document.fonts.ready);
    } };
  };

  await t.test('typing in idea details leaves the rendered blocks of the note alone', async (t) => {
    const { page, root, open } = await openMap(t, 'blocks',
      'Start here.\n\n> [!note]- Fold me\n> inside\n\n| a | b |\n| - | - |\n| see [[Alpha]] | [[Missing]] |\n\nEnd',
      () => [{ id: 'alpha', label: 'Alpha', x: 400, y: 200 }]);
    await open();
    await root.getByRole('button', { name: 'Open node detail view' }).click();
    await page.getByTestId('view-mode-live').click();
    const callout = page.locator('.cm-md-callout-widget details');
    await page.locator('.cm-line', { hasText: 'Start here.' }).click();
    await page.keyboard.press('End');
    await page.locator('.cm-md-callout-widget summary').click();
    await waitFor(() => callout.evaluate((element) => element.open));
    await page.evaluate(() => {
      window.blocks = [...document.querySelectorAll('.cm-md-block')];
      window.blocksKept = () => window.blocks.length === 2 && window.blocks.every((block) => block.isConnected);
    });
    await page.keyboard.type(' More text, and [[Alpha]] and [[Another]].', { delay: 25 });
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.blocksKept()), true, 'typing rebuilt the table or the callout');
    assert.equal(await callout.evaluate((element) => element.open), true, 'the opened callout stays open');

    // Renaming keeps them too, until a link in the note finds an idea.
    const title = page.getByRole('textbox', { name: 'Node label' });
    await title.fill('Renamed root');
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.blocksKept()), true, 'renaming the idea rebuilt the blocks');
    assert.equal(await page.locator('.cm-md-table-widget .md-wikilink.unresolved').count(), 1);
    await title.fill('Missing');
    await waitFor(async () => await page.locator('.cm-md-table-widget .md-wikilink.unresolved').count() === 0);
  });

  await t.test('renaming an idea does not render its long note again', async (t) => {
    const { page, root, open } = await openMap(t, 'reading', 'Some **bold** words.\n\n- [ ] one\n- two\n\n'.repeat(400), () => []);
    await open();
    await root.getByRole('button', { name: 'Open node detail view' }).click();
    await page.getByTestId('view-mode-reading').click();
    await page.locator('[data-testid="detail-markdown-view"] .md-rendered-content').waitFor();
    // Reading the text of every line goes through String.replace; count those calls.
    await page.evaluate(() => {
      const replace = String.prototype.replace;
      window.replaced = 0;
      String.prototype.replace = function counted(...args) { window.replaced++; return replace.apply(this, args); };
    });
    await page.getByRole('textbox', { name: 'Node label' }).fill('A new name');
    await page.waitForTimeout(700);
    const renaming = await page.evaluate(() => window.replaced);
    assert.ok(renaming < 1000, `renaming made ${renaming} replacements`);
    await page.locator('[data-testid="detail-markdown-view"] input[type="checkbox"]').first().click();
    await page.locator('[data-testid="detail-markdown-view"] input[type="checkbox"]:checked').waitFor();
    assert.ok(await page.evaluate(() => window.replaced) > 1000, 'the counter sees the note being rendered');
  });

  await t.test('cross-links spanning a large map stay solid to keep panning responsive', async (t) => {
    const { page, open, api, path } = await openMap(t, 'long-links', '',
      () => [{ id: 'from', label: 'From', x: -30000, y: 200 }, { id: 'to', label: 'To', x: 30000, y: 200 }]);
    await api('POST', `${path}/edges`, { data: { id: 'long', source_node_id: 'from', target_node_id: 'to', kind: 'cross_link' } });
    await open();
    const stroke = page.locator('[data-edge-id="long"] .edge-branch-path:not(.edge-arrow)');
    assert.equal(await stroke.evaluate((line) => getComputedStyle(line).strokeDasharray), 'none');
  });

  await t.test('cross-link labels are placed on their line without measuring it in the page', async (t) => {
    const { page, root, open, api, path } = await openMap(t, 'labels', '',
      () => [{ id: 'left', label: 'Left', x: -420, y: 260 }, { id: 'right', label: 'Right', x: 420, y: 380 }]);
    await api('POST', `${path}/edges`, { data: { id: 'link', source_node_id: 'left', target_node_id: 'right', kind: 'cross_link', label: 'supports' } });
    await page.addInitScript(() => {
      window.measured = 0;
      for (const name of ['getPointAtLength', 'getTotalLength']) {
        const original = SVGPathElement.prototype[name];
        SVGPathElement.prototype[name] = function counted(...args) { window.measured++; return original.apply(this, args); };
      }
    });
    await open();
    await root.waitFor();
    const label = page.locator('[data-edge-label-id="link"]');
    await label.waitFor();
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    assert.equal(await page.evaluate(() => window.measured), 0);
    const distance = await page.evaluate(() => {
      const path = document.querySelector('[data-edge-id="link"] .edge-branch-path');
      const line = document.querySelector('.edge-label-leaders line');
      const middle = path.getPointAtLength(path.getTotalLength() / 2);
      return Math.hypot(middle.x - line.x1.baseVal.value, middle.y - line.y1.baseVal.value);
    });
    assert.ok(distance < 2, `the label is anchored ${distance} units from the middle of its line`);
  });

  await t.test('images in notes load as they come into view and never break while they are shown', async (t) => {
    const count = 120;
    const { page, open } = await openMap(t, 'images', '', async ({ api, path }) => {
      const ideas = [];
      for (let i = 0; i < count; i++) {
        const image = await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: i * 2, g: 90, b: 200 } } }).png().toBuffer();
        const { asset } = await api('POST', `${path}/assets`, { data: image, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': `p${i}.png` } });
        ideas.push({ id: `image-${i}`, label: `Image ${i}`, x: (i % 4) * 340 - 500, y: 300 + Math.floor(i / 4) * 300, width: 260, height: 220,
          description: `![photo ${i}](turbo-asset://${asset.id})` });
      }
      return ideas;
    });
    let requested = 0, active = 0, most = 0;
    const isImage = (request) => /\/assets\/asset_/.test(request.url());
    page.on('request', (request) => { if (isImage(request)) { requested++; most = Math.max(most, ++active); } });
    for (const event of ['requestfinished', 'requestfailed']) page.on(event, (request) => { if (isImage(request)) active--; });
    await open();
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    const shown = () => page.evaluate(() => {
      const near = [...document.querySelectorAll('[data-node-id^="image-"]')].filter((card) => {
        const box = card.getBoundingClientRect();
        return box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight;
      });
      return { cards: near.length, ready: near.filter((card) => card.querySelector('img')?.naturalWidth > 0).length };
    });
    await waitFor(async () => { const { cards, ready } = await shown(); return cards > 0 && ready === cards; });
    // The map first opened fitted to the screen, which shows about 40 of them.
    assert.ok(requested < 60, `${requested} of ${count} images were requested before looking at the map`);
    // Pan down past every image; each one shown must have loaded.
    for (let step = 0; step < 24; step++) {
      await page.evaluate(() => {
        const viewport = document.querySelector('.mindmap-viewport');
        viewport.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 60, clientY: 900 }));
        for (const [target, type] of [[window, 'mousemove'], [window, 'mouseup']]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 60, clientY: 500 }));
      });
      await waitFor(async () => { const { cards, ready } = await shown(); return ready === cards; });
    }
    assert.equal(requested, count, 'every image was requested once');
    assert.ok(most <= 4, `${most} downloads at once`);
    const images = page.locator('[data-node-id^="image-"] img');
    assert.equal(await images.count(), count);
    // An image that was loaded can still be drawn from its URL.
    const broken = await images.evaluateAll(async (elements) => (await Promise.all(elements.map((element) => new Promise((resolve) => {
      const copy = new Image();
      copy.onload = () => resolve(false);
      copy.onerror = () => resolve(true);
      copy.src = element.src;
    })))).filter(Boolean).length);
    assert.equal(broken, 0, `${broken} images point at a revoked URL`);
  });
});
