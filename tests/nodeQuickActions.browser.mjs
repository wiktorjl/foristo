import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

test('node quick actions have one owner across pointer and keyboard navigation', { timeout: 60_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-node-quick-actions-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({
    baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 }
  });
  const signup = await context.request.post('/api/auth/signup', {
    data: { username: 'quick-actions', password: 'test-password' }
  });
  const { token } = await signup.json();
  const api = async (path, data) => {
    const response = await context.request.post(`/api${path}`, {
      data, headers: { Authorization: `Bearer ${token}` }
    });
    assert.ok(response.ok(), `${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('/maps', { title: 'Quick actions', rootLabel: 'Root' });
  const rootId = map.root_node_id;
  for (const [id, y] of [['a', -150], ['b', 150]]) {
    await api(`/maps/${map.id}/nodes`, { id, label: id.toUpperCase(), parentNodeId: rootId, x: 350, y });
  }
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const card = (id) => page.locator(`[data-node-id="${id}"]`);
  const viewport = page.getByRole('region', { name: 'Mind map canvas', exact: true });
  await card('b').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: 'Fit current view', exact: true }).click();
  await page.clock.install();
  const toolbars = page.locator('.node-quick-halo');
  const assertOwner = async (id) => {
    await page.waitForFunction((expected) => {
      const bars = document.querySelectorAll('.node-quick-halo');
      return bars.length === 1 && bars[0].closest('[data-node-id]').dataset.nodeId === expected;
    }, id);
    assert.equal(await toolbars.count(), 1, 'only one node toolbar may be mounted');
    assert.equal(await toolbars.evaluate((element) => element.closest('[data-node-id]').dataset.nodeId), id);
  };
  const leaveNodes = () => page.mouse.move(1430, 100);
  const selectedId = () => page.locator('.mindmap-node.selected').getAttribute('data-node-id');
  const focusWithKeyboard = async () => {
    // Start from the control before the canvas: Shift+Tab out of the canvas goes
    // elsewhere in WebKit, which starts from the last place clicked.
    await page.getByRole('button', { name: 'Settings and account', exact: true }).focus();
    await page.keyboard.press('Tab');
    assert.equal(await viewport.evaluate((element) => element.matches(':focus-visible')), true);
  };

  await t.test('hovering another node replaces the keyboard toolbar immediately', async () => {
    await card(rootId).locator('.node-label-text').click();
    await leaveNodes();
    await focusWithKeyboard();
    await viewport.press('ArrowRight');
    const selected = await selectedId();
    assert.notEqual(selected, rootId);
    await assertOwner(selected);
    await card(rootId).hover();
    await assertOwner(rootId);
  });

  await t.test('rapid hover changes replace the old toolbar and the last one expires', async () => {
    for (const id of ['a', 'b', rootId, 'b', 'a']) {
      await card(id).hover();
      await assertOwner(id);
    }
    await leaveNodes();
    await assertOwner('a');
    await page.clock.fastForward(2200);
    assert.match(await toolbars.getAttribute('class'), /fading-out/);
    await page.clock.fastForward(450);
    assert.equal(await toolbars.count(), 0);
  });

  await t.test('moving to another node or back onto its toolbar cancels the previous hide', async () => {
    await card('a').hover();
    await leaveNodes();
    await page.clock.fastForward(2000);
    await card('b').hover();
    await page.clock.fastForward(700);
    await assertOwner('b');
    assert.doesNotMatch(await toolbars.getAttribute('class'), /fading-out/);
    await leaveNodes();
    await page.clock.fastForward(1800);
    await toolbars.getByRole('button', { name: 'Rename', exact: true }).hover();
    await page.clock.fastForward(3000);
    await assertOwner('b');
    assert.doesNotMatch(await toolbars.getAttribute('class'), /fading-out/);
    await leaveNodes();
    await page.clock.fastForward(2200);
    await page.clock.fastForward(450);
    assert.equal(await toolbars.count(), 0);
  });

  await t.test('keyboard navigation takes ownership without inheriting a hover fade', async () => {
    await card(rootId).hover();
    await leaveNodes();
    await focusWithKeyboard();
    await viewport.press('ArrowRight');
    const selected = await selectedId();
    await assertOwner(selected);
    await page.clock.fastForward(2200);
    await assertOwner(selected);
    assert.doesNotMatch(await toolbars.getAttribute('class'), /fading-out/);
    await card(selected === rootId ? 'a' : rootId).hover();
    await assertOwner(selected === rootId ? 'a' : rootId);
  });
  assert.deepEqual(errors, []);
});
