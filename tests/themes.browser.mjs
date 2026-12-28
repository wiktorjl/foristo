import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { THEMES } from '../src/themes.mjs';
import { brand } from '../shared/branding.mjs';

const require = createRequire(import.meta.url);
test('themes work across sign-in, workspace, browser tabs, storage failures and mobile', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-themes-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const openWorkspaceThemes = async (keyboard = false) => {
    await button('Settings and account').click();
    if (keyboard) await button('Choose a theme').press('Enter');
    else await button('Choose a theme').click();
  };
  const dialog = () => page.getByRole('dialog', { name: 'Choose a theme', exact: true });
  const expectTheme = async (id, target = page) => target.waitForFunction((id) => document.documentElement.dataset.theme === id, id);
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `themes-${name}.png`), animations: 'disabled' });
  };

  await t.test('sign-in exposes searchable, filterable previews and restores a saved legacy preference', async () => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Username', exact: true }).waitFor();
    await page.evaluate(() => localStorage.setItem('turbo_theme', 'light'));
    await page.reload();
    await expectTheme('light');
    await button('Choose a theme').click();
    await dialog().getByRole('searchbox', { name: 'Search themes' }).waitFor();
    assert.equal(await page.locator('.theme-card').count(), THEMES.length);
    assert.equal(await button(`${brand.name} Light`).getAttribute('aria-pressed'), 'true');
    const search = page.getByRole('searchbox', { name: 'Search themes' });
    const headerBefore = await page.locator('.theme-picker-header').boundingBox();
    const dialogBefore = await dialog().boundingBox();
    await search.fill('rose pine');
    assert.equal(await page.locator('.theme-card').count(), 2);
    await search.fill('no such palette');
    await page.getByText('No themes match your search.', { exact: true }).waitFor();
    assert.deepEqual(await page.locator('.theme-picker-header').boundingBox(), headerBefore, 'Filtering to no results keeps the heading anchored');
    assert.deepEqual(await dialog().boundingBox(), dialogBefore, 'Filtering does not recenter or resize the theme browser');
    await button('Show all themes').click();
    await page.getByRole('group', { name: 'Theme categories' }).getByRole('button', { name: 'Cyberpunk', exact: true }).click();
    assert.equal(await page.locator('.theme-card').count(), 3);
    await page.getByRole('group', { name: 'Theme categories' }).getByRole('button', { name: 'Nature', exact: true }).click();
    assert.deepEqual(await page.locator('.theme-card').evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label'))),
      ['Fern Glade', 'Rainforest', 'Redwood']);
    await page.getByRole('group', { name: 'Theme categories' }).getByRole('button', { name: 'Cyberpunk', exact: true }).click();
    await button('Synthwave').click();
    await expectTheme('synthwave');
    await button('Done').click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Choose a theme');
    await page.reload();
    await expectTheme('synthwave');
    await screenshot('sign-in-synthwave');
    await page.evaluate(() => localStorage.setItem('turbo_theme', 'unknown-palette'));
    await page.reload();
    await expectTheme('dark');
  });

  const { token } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'themes-test', password: 'test-password' }
  })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const { map } = await (await context.request.post('/api/maps', {
    headers, data: { title: 'Theme testing', rootLabel: 'Our next adventure' }
  })).json();
  // Default formatting follows the theme; explicit named accents are content.
  const reset = await context.request.put(`/api/maps/${map.id}/nodes/${map.root_node_id}`, { headers, data: { color: 'default' } });
  assert.equal(reset.status(), 200);
  await context.request.post(`/api/maps/${map.id}/nodes`, {
    headers, data: { label: 'A bright idea', parentNodeId: map.root_node_id, x: 350, y: 0 }
  });
  const graph = async () => (await context.request.get(`/api/maps/${map.id}`, { headers })).json();
  const before = await graph();
  await page.evaluate((token) => localStorage.setItem('turbo_auth_token', token), token);
  await page.reload();
  await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();

  await t.test('all selections update semantic colors and native controls without changing map content', async () => {
    const rootNode = page.locator(`[data-node-id="${map.root_node_id}"]`);
    await page.evaluate(() => document.fonts.ready);
    const initialBounds = await rootNode.boundingBox();
    await openWorkspaceThemes();
    await screenshot('picker-dark');
    for (const theme of THEMES) {
      await dialog().getByRole('group', { name: 'Color themes', exact: true }).getByRole('button', { name: theme.name, exact: true }).click();
      await expectTheme(theme.id);
      // Existing inputs animate their background; inspect the settled color.
      const inputColor = `rgb(${theme.tokens['--bg-input'].slice(1).match(/../g).map((part) => parseInt(part, 16)).join(', ')})`;
      await page.waitForFunction((color) => getComputedStyle(document.querySelector('.workspace-view-switch')).backgroundColor === color, inputColor);
      const applied = await page.evaluate(() => {
        const root = document.documentElement;
        const style = getComputedStyle(root);
        const color = (value) => { const probe = document.createElement('span'); probe.style.color = value;
          document.body.append(probe); const result = getComputedStyle(probe).color; probe.remove(); return result; };
        return {
          scheme: style.colorScheme,
          tokens: Object.fromEntries([...root.style].filter((key) => key.startsWith('--')).map((key) => [key, root.style.getPropertyValue(key)])),
          node: getComputedStyle(document.querySelector('.root-node')).backgroundColor,
          expectedNode: color(style.getPropertyValue('--bg-node-root')),
          input: getComputedStyle(document.querySelector('.workspace-view-switch')).backgroundColor,
          expectedInput: color(style.getPropertyValue('--bg-input')),
          saved: localStorage.getItem('turbo_theme'),
        };
      });
      assert.deepEqual(applied.tokens, theme.tokens, theme.id);
      assert.equal(applied.scheme, theme.mode);
      assert.equal(applied.node, applied.expectedNode);
      assert.equal(applied.input, applied.expectedInput);
      assert.equal(applied.saved, theme.id);
      assert.equal(await page.locator('.theme-card[aria-pressed="true"]').count(), 1);
    }
    await button('Done').click();
    assert.deepEqual(await rootNode.boundingBox(), initialBounds, 'Appearance must preserve the camera and node geometry');
    const after = await graph();
    assert.equal(after.map.version, before.map.version);
    assert.deepEqual(after.nodes, before.nodes);
    assert.deepEqual(after.edges, before.edges);
    await page.reload();
    await expectTheme(THEMES.at(-1).id);
    await openWorkspaceThemes();
    await button(`${brand.name} Light`).click();
    await screenshot('picker-light');
    await button('Done').click();
    await screenshot('workspace-light');
  });

  await t.test('keyboard trapping and dismissal preserve focus and isolate map shortcuts', async () => {
    await openWorkspaceThemes(true);
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Search themes');
    await button('Close theme picker').focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await button('Done').evaluate((element) => element === document.activeElement), true);
    await page.keyboard.press('Tab');
    assert.equal(await button('Close theme picker').evaluate((element) => element === document.activeElement), true);
    await button('Nord').focus();
    await page.keyboard.press('Space');
    await expectTheme('nord');
    await page.keyboard.press('b');
    await page.keyboard.press('Control+k');
    assert.equal(await page.getByRole('dialog').count(), 1);
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'hidden' });
    assert.equal(await button('Settings and account').evaluate((element) => element === document.activeElement), true);
    await openWorkspaceThemes();
    await page.locator('.theme-picker-backdrop').click({ position: { x: 2, y: 2 } });
    await dialog().waitFor({ state: 'hidden' });
  });

  await t.test('other tabs receive changes and clearing the preference restores the default', async () => {
    const other = await context.newPage();
    await other.goto('/');
    await expectTheme('nord', other);
    await openWorkspaceThemes();
    await button('Dracula').click();
    await expectTheme('dracula', other);
    await other.evaluate(() => localStorage.removeItem('turbo_theme'));
    await expectTheme('dark');
    assert.equal(await button(`${brand.name} Dark`).getAttribute('aria-pressed'), 'true');
    await button('Done').click();
    await other.close();
  });

  await t.test('compact layouts expose Appearance in Settings and keep every theme reachable', async () => {
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await button('Settings and account').click();
      await page.locator('.settings-popover').getByRole('button', { name: 'Choose a theme', exact: true }).click();
      const bounds = await dialog().boundingBox();
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= size.width && bounds.y + bounds.height <= size.height);
      assert.equal(await dialog().evaluate((element) => element.scrollWidth > element.clientWidth), false);
      assert.equal(await page.locator('.theme-card').evaluateAll((cards) => cards.some((card) => card.scrollWidth > card.clientWidth)), false);
      const header = await page.locator('.theme-picker-header').boundingBox();
      await dialog().getByRole('searchbox', { name: 'Search themes' }).fill('no matching theme');
      await page.getByText('No themes match your search.', { exact: true }).waitFor();
      assert.deepEqual(await page.locator('.theme-picker-header').boundingBox(), header, 'Compact filtering preserves the header position');
      await button('Show all themes').click();
      await button('Andromeda').click();
      await expectTheme('andromeda');
      await screenshot(`picker-${size.width}`);
      await button('Done').click();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Settings and account');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
  });

  await t.test('denied theme storage still allows selection and explains its limited persistence', async () => {
    const restricted = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await restricted.addInitScript(() => {
      for (const method of ['getItem', 'setItem']) {
        const original = Storage.prototype[method];
        Storage.prototype[method] = function (key, ...args) {
          if (key === 'turbo_theme') throw new DOMException('Storage blocked', 'SecurityError');
          return original.call(this, key, ...args);
        };
      }
    });
    const mobile = await restricted.newPage();
    mobile.on('pageerror', (error) => errors.push(error.message));
    await mobile.goto('/');
    await expectTheme('dark', mobile);
    await mobile.getByRole('button', { name: 'Choose a theme', exact: true }).tap();
    await mobile.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Close theme picker');
    await mobile.getByRole('button', { name: `${brand.name} Light`, exact: true }).tap();
    await expectTheme('light', mobile);
    await mobile.getByText('Applied for this visit. Your browser could not save this preference.', { exact: true }).waitFor();
    await mobile.getByRole('button', { name: 'Done', exact: true }).tap();
    await restricted.close();
  });
  assert.deepEqual(errors, []);
});
