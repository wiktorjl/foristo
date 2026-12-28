import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { detailNotesEditor, fillDetailNotes, getDetailNotesSelection, setDetailNotesSelection } from './helpers/detailTools.mjs';
import { brand } from '../shared/branding.mjs';

const require = createRequire(import.meta.url);

test('compact workspace preserves project context, reachable actions, and notes first', { timeout: 60_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-workspace-design-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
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
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`,
    viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  const { token, user } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'design-review', password: 'test-password' }
  })).json();
  db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(user.id);
  const { map } = await (await context.request.post('/api/maps', {
    headers: { Authorization: `Bearer ${token}` }, data: { title: 'Trip ideas', rootLabel: 'Travel plans' }
  })).json();
  await context.request.post(`/api/maps/${map.id}/nodes`, { headers: { Authorization: `Bearer ${token}` },
    data: { label: 'Kyoto', parentNodeId: map.root_node_id, x: 320, y: 0, is_starred: true } });
  await context.addInitScript((token) => {
    localStorage.setItem('turbo_auth_token', token);
  }, token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const card = page.locator(`[data-node-id="${map.root_node_id}"]`);
  await card.waitFor();
  const settings = page.getByRole('button', { name: 'Settings and account', exact: true });
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `design-${name}.png`), animations: 'disabled' });
  };
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const title = await page.locator('.project-current-name').evaluate((element) => ({ width: element.clientWidth, contentWidth: element.scrollWidth }));
    assert.ok(title.width >= title.contentWidth, 'A short project name must remain readable beside compact controls');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await screenshot(`canvas-${width}`);
    for (const name of ['Presentation tour', 'Version history']) {
      await page.getByRole('button', { name: 'Projects', exact: true }).press('Enter');
      const action = page.getByRole('button', { name, exact: true });
      await action.press('Enter');
      const dialog = page.getByRole('dialog', { name, exact: true });
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Projects');
    }
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    const star = page.getByRole('button', { name: 'Highlight starred ideas (1)', exact: true });
    await star.click();
    assert.equal(await star.getAttribute('aria-pressed'), 'true');
    await star.click();
    await page.keyboard.press('Escape');
  }
  assert.equal(await page.locator('.workspace-navigation, .quick-capture, .branch-focus-bar').count(), 0,
    'Focus on branch and Capture an idea widgets are removed from the mind map');
  await settings.click();
  assert.equal(await page.locator('#workspace-settings-popover').getByRole('button', { name: 'Version history', exact: true }).count(), 0);
  const adminToggle = page.getByRole('button', { name: 'Allow new accounts', exact: true });
  const toggleBounds = await adminToggle.boundingBox();
  assert.ok(toggleBounds.width >= 44 && toggleBounds.height >= 44, 'The administration switch has a real touch target');
  await page.keyboard.press('Escape');
  for (const width of [960, 961, 997]) {
    await page.setViewportSize({ width, height: 448 });
    const trigger = page.getByRole('button', { name: 'Projects', exact: true });
    await trigger.click();
    const firstProject = page.locator('#project-switcher').getByRole('button', { name: 'Open project Trip ideas', exact: true });
    assert.equal(await firstProject.evaluate((element) => {
      element.scrollIntoView({ block: 'center' });
      const bounds = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
    }), true, 'Map navigation must not cover the landscape project sheet');
    await page.keyboard.press('Escape');
  }
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).click();
    await card.getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await page.getByTestId('view-mode-source').click();
    const notes = detailNotesEditor(page);
    const detail = page.locator('.detail-drawer');
    await notes.waitFor();
    const bounds = await page.locator('.detail-drawer-body').boundingBox();
    const drawer = await detail.boundingBox();
    assert.ok(bounds.height > drawer.height - 260, 'The document retains the space below its title and navigation');
    assert.ok(Math.abs(bounds.y + bounds.height - drawer.y - drawer.height) <= 2, 'The document fills the remaining height');
    assert.equal(await page.getByRole('region', { name: 'Node formatting' }).isVisible(), false);
    assert.equal(await page.getByRole('region', { name: 'Node images', exact: true }).isVisible(), false);
    assert.equal(await detail.getByRole('button', { name: 'Delete idea', exact: true }).isVisible(), false);
    await fillDetailNotes(page, 'A clear plan for the trip.');
    await setDetailNotesSelection(page, 2, 9);
    for (const name of ['Style', 'Files', 'Links']) {
      const trigger = detail.getByRole('tab', { name: new RegExp(`^${name}(?: |$)`) });
      await trigger.click();
      const panel = detail.getByRole('tabpanel', { name: new RegExp(`^${name}(?: |$)`) });
      await panel.waitFor();
      assert.equal(await trigger.getAttribute('aria-selected'), 'true');
      assert.equal(await notes.isVisible(), false, 'The selected tool owns the body');
      assert.equal(await panel.evaluate((element) => element.scrollWidth > element.clientWidth), false);
      assert.ok((await panel.boundingBox()).width >= drawer.width - 4, 'Tool body uses the inspector width');
      await screenshot(`tools-${name.toLowerCase()}-${size.width}`);
      await detail.getByRole('tab', { name: 'Notes', exact: true }).click();
      await panel.waitFor({ state: 'hidden' });
      const selection = await getDetailNotesSelection(page);
      assert.equal(selection.value, 'A clear plan for the trip.');
      assert.deepEqual([selection.from, selection.to], [2, 9], 'Tool changes preserve the editing selection');
    }
    const more = detail.getByRole('button', { name: 'More idea actions', exact: true });
    await more.click();
    await detail.locator('#detail-idea-actions').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await more.evaluate((element) => document.activeElement === element), true);
    assert.equal(await detail.evaluate((element) => element.scrollWidth > element.clientWidth), false);
    await screenshot(`notes-${size.width}`);
    await fillDetailNotes(page, 'A clear plan for the trip.');
    if (size.width === 1440) {
      await page.getByTestId('detail-maximize-btn').click();
      const maximized = await detail.boundingBox();
      assert.ok((await page.locator('.detail-drawer-body').boundingBox()).height > maximized.height - 280);
      await screenshot('notes-maximized');
    }
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  }
  const assertCrossLinkContrast = async () => {
    await card.locator('.node-label-text').click();
    const crossLink = page.getByRole('button', { name: 'Cross-link', exact: true });
    await crossLink.click();
    const colors = await crossLink.evaluate((element) => ({ foreground: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }));
    assert.notEqual(colors.foreground, colors.background, 'Active Cross-link remains readable');
    await page.keyboard.press('Escape');
  };
  await assertCrossLinkContrast();
  await settings.click();
  await page.getByRole('button', { name: 'Choose a theme', exact: true }).click();
  await page.getByRole('button', { name: `${brand.name} Light`, exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.workspace-view-switch')).backgroundColor === 'rgb(248, 250, 252)');
  await screenshot('desktop-light');
  await assertCrossLinkContrast();
  assert.deepEqual(errors, []);
});
