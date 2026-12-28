import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const LAYOUTS = ['Logic chart', 'Organization chart', 'Vertical tree', 'Fishbone', 'Timeline'];

test('structured layouts are applied, undone, saved and joined by new ideas, on desktop and phone', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-layouts-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await createRequire(import.meta.url)('../server/index').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1400, height: 900 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'layouts-browser', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Layouts', rootLabel: 'Launch' });
  const add = (id, parentNodeId, index, extra = {}) => api('POST', `/maps/${map.id}/nodes`, { id, label: id, parentNodeId, x: 300 + index * 11, y: index * 90, ...extra });
  let count = 0;
  for (const main of ['Research', 'Design', 'Build', 'Marketing']) {
    await add(main, map.root_node_id, count++);
    for (const child of ['one', 'two', 'three']) await add(`${main}-${child}`, main, count++, child === 'two' ? { width: 300, height: 160 } : {});
  }
  await add('Deeper', 'Build-one', count++);
  await add('Deepest', 'Deeper', count);

  const positions = async () => Object.fromEntries((await api('GET', `/maps/${map.id}`)).nodes.map(({ id, x, y }) => [id, `${x},${y}`]));
  const until = async (check, message) => {
    const deadline = Date.now() + 15_000;
    while (!(await check())) {
      if (Date.now() > deadline) assert.fail(message);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const start = async (options) => {
    const target = options ? await browser.newContext({ baseURL, ...options }) : context;
    await target.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
    const page = await target.newPage();
    page.setDefaultTimeout(15_000);
    page.problems = [];
    page.on('pageerror', (error) => page.problems.push(error.message));
    await page.goto('/');
    await page.locator('[data-node-id="Research"]').waitFor();
    return page;
  };
  const arrange = async (page, name) => {
    await page.getByRole('button', { name: 'Arrange map', exact: true }).filter({ visible: true }).click();
    await page.getByRole('dialog', { name: 'Map layout' }).getByRole('button', { name, exact: true }).click();
    await page.getByRole('status').filter({ hasText: `Applied ${name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())} Layout` }).waitFor();
  };
  // Cards as they are drawn, in screen pixels.
  const cards = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-node-id]')].map((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return [element.dataset.nodeId, { left, right, top, bottom }];
  })));
  const assertApart = (all, name) => {
    const list = Object.entries(all);
    list.forEach(([a, first], index) => list.slice(index + 1).forEach(([b, second]) => assert.ok(
      first.right <= second.left || second.right <= first.left || first.bottom <= second.top || second.bottom <= first.top, `${name}: ${a} covers ${b}`)));
  };

  const page = await start();
  for (const name of LAYOUTS) {
    await t.test(name, async () => {
      const before = await positions();
      await arrange(page, name);
      await until(async () => !same(await positions(), before), 'the layout was not saved');
      const drawn = await cards(page);
      assert.equal(Object.keys(drawn).length, 19);
      assertApart(drawn, name);
      const [root, first, second, inside] = [map.root_node_id, 'Research', 'Design', 'Research-one'].map((id) => drawn[id]);
      const middle = (card) => (card.left + card.right) / 2;
      if (name === 'Logic chart') assert.ok(first.left > root.right && second.top > first.bottom && inside.left > first.right);
      if (name === 'Organization chart') assert.ok(first.top > root.bottom && second.left > first.right && inside.top > first.bottom);
      if (name === 'Vertical tree') assert.ok(first.left > middle(root) && first.top > root.bottom && second.top > drawn['Research-three'].bottom);
      if (name === 'Fishbone') assert.ok(first.bottom < root.top && second.top > root.bottom && inside.top > first.bottom && inside.bottom < root.bottom);
      if (name === 'Timeline') assert.ok(first.left > root.right && second.left > first.right && inside.bottom < first.top && drawn['Design-one'].top > second.bottom);
      for (const style of ['metro', 'organic', 'bundled']) {
        await page.getByLabel('Edge routing mode').selectOption(style);
        assert.equal(await page.locator('.edge-branch-path').count(), 18, `every connection is drawn in ${style}`);
        assert.equal(await page.locator('.edge-branch-path[d*="NaN"]').count(), 0);
      }
      const applied = await positions();
      await page.getByRole('button', { name: 'Undo action', exact: true }).click();
      await until(async () => same(await positions(), before), 'one undo restores every position');
      await page.getByRole('button', { name: 'Redo action', exact: true }).click();
      await until(async () => same(await positions(), applied), 'redo applies the layout again');
      await page.reload();
      await page.locator('[data-node-id="Research"]').waitFor();
      assert.deepEqual(await positions(), applied);
      assert.match(await page.locator('[data-node-id="Research"]').getAttribute('style'), new RegExp(`translate3d\\(${applied.Research.replace(',', 'px, ')}px`));
    });
  }

  await t.test('the finder arranges the map, and a new idea joins the row', async () => {
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill('organization');
    await page.getByRole('button', { name: 'Arrange map: Organization chart' }).waitFor();
    await page.keyboard.press('Enter');
    await page.getByRole('status').filter({ hasText: 'Applied Organization Chart Layout' }).waitFor();
    await page.locator('[data-node-id="Design"] .node-label-text').click();
    await page.keyboard.press('ArrowRight');
    await page.locator('[data-node-id="Build"].selected').waitFor();
    await page.locator('[data-node-id="Marketing"] .node-label-text').click();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Afterwards');
    await page.keyboard.press('Enter');
    let saved;
    await until(async () => (saved = (await api('GET', `/maps/${map.id}`)).nodes.find((node) => node.label === 'Afterwards')), 'the new idea was not saved');
    const drawn = await cards(page);
    assertApart(drawn, 'new idea');
    assert.ok(Math.abs(drawn[saved.id].top - drawn.Marketing.top) < 3 && drawn[saved.id].left > drawn.Marketing.right);
    assert.deepEqual(page.problems, []);
  });

  await t.test('a phone offers every layout in reach of a finger', async () => {
    const phone = await start({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    await phone.getByRole('button', { name: 'Arrange map', exact: true }).filter({ visible: true }).tap();
    const dialog = phone.getByRole('dialog', { name: 'Map layout' });
    for (const name of LAYOUTS) {
      const area = await dialog.getByRole('button', { name, exact: true }).boundingBox();
      assert.ok(area.height >= 44 && area.x >= 0 && area.x + area.width <= 360 && area.y >= 0 && area.y + area.height <= 740, name);
    }
    const before = await positions();
    await dialog.getByRole('button', { name: 'Vertical tree', exact: true }).tap();
    await until(async () => !same(await positions(), before), 'the layout was not saved');
    assertApart(await cards(phone), 'phone');
    assert.deepEqual(phone.problems, []);
  });
});
