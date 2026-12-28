import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { detailNotesEditor, fillDetailNotes, getDetailNotesValue } from './helpers/detailTools.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);

test('toolbar shortcuts preserve editing context, surface priority, and platform hints', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-topbar-shortcuts-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'assets'),
    TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const setup = await browser.newContext({ baseURL });
  const signup = await setup.request.post('/api/auth/signup', { data: { username: 'toolbar-shortcuts', password: 'test-password' } });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await setup.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Trip ideas', rootLabel: 'Travel plans' });
  const nodeId = 'shortcut-branch';
  await api('POST', `/maps/${map.id}/nodes`, { id: nodeId, label: 'Packing list', parentNodeId: map.root_node_id,
    edgeId: 'shortcut-edge', x: 320, y: 80 });
  const graph = () => api('GET', `/maps/${map.id}`);
  const openPage = async (t, platform = 'Linux') => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
    t.after(() => context.close());
    await context.addInitScript(({ token, platform }) => {
      localStorage.setItem('turbo_auth_token', token);
      Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
      Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { platform } });
    }, { token, platform });
    const page = await context.newPage();
    page.setDefaultTimeout(6_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    await page.goto('/');
    await page.locator(`[data-node-id="${map.root_node_id}"]`).waitFor();
    return page;
  };
  const control = (page, name) => page.getByRole('button', { name, exact: true });
  const settings = (page) => control(page, 'Settings and account');
  const mapView = (page) => control(page, 'Mind map view');
  const notesView = (page) => control(page, 'Notes view');
  const settle = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const dispatch = async (page, key, modifiers = {}) => {
    await page.evaluate(({ key, modifiers }) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
      key, code: key === '\\' ? 'Backslash' : 'Comma', bubbles: true, cancelable: true, ...modifiers
    })), { key, modifiers });
    await settle(page);
  };
  const focused = (locator) => locator.evaluate((element) => element === document.activeElement);
  const screenshot = async (page, name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.getByRole('banner', { name: 'Workspace toolbar' }).screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `toolbar-${name}.png`) });
  };

  await t.test('Ctrl and Meta toggle views, transfer focus, and retain selection', async (t) => {
    const page = await openPage(t);
    const canvas = page.locator('.mindmap-viewport');
    const card = page.locator(`[data-node-id="${nodeId}"]`);
    await card.locator('.node-label-text').click();
    await canvas.focus();
    await settle(page);
    for (const modifier of ['Control', 'Meta']) {
      await page.keyboard.press(`${modifier}+Backslash`);
      const title = page.getByRole('textbox', { name: 'Note title', exact: true });
      await title.waitFor();
      assert.equal(await title.inputValue(), 'Packing list');
      assert.equal(await notesView(page).getAttribute('aria-pressed'), 'true');
      assert.equal(await notesView(page).getAttribute('aria-keyshortcuts'), null);
      assert.equal(await mapView(page).getAttribute('aria-keyshortcuts'), 'Control+\\ Meta+\\');
      await page.keyboard.press(`${modifier}+Backslash`);
      await canvas.waitFor();
      assert.equal(await mapView(page).getAttribute('aria-pressed'), 'true');
      assert.equal(await focused(canvas), true);
      assert.match(await card.getAttribute('class'), /\bselected\b/);
    }
  });

  await t.test('Settings opens from typing, focuses its first action, and closes by combo or Escape', async (t) => {
    const page = await openPage(t);
    await page.locator(`[data-node-id="${nodeId}"] .node-label-text`).dblclick();
    await page.getByTestId('view-mode-source').click();
    for (const modifier of ['Control', 'Meta']) {
      await fillDetailNotes(page, 'Keep this unfinished note');
      await page.keyboard.press(`${modifier}+Comma`);
      await page.locator('#workspace-settings-popover').waitFor();
      assert.equal(await focused(control(page, 'Choose a theme')), true);
      assert.equal(await getDetailNotesValue(page), 'Keep this unfinished note');
      await page.keyboard.press(`${modifier}+Backslash`);
      assert.equal(await mapView(page).getAttribute('aria-pressed'), 'true');
      assert.equal(await settings(page).getAttribute('aria-expanded'), 'true');
      await page.keyboard.press(`${modifier}+Comma`);
      await page.locator('#workspace-settings-popover').waitFor({ state: 'detached' });
      assert.equal(await focused(settings(page)), true);
      await page.keyboard.press(`${modifier}+Comma`);
      await page.keyboard.press('Escape');
      assert.equal(await settings(page).getAttribute('aria-expanded'), 'false');
      assert.equal(await focused(settings(page)), true);
    }
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    // Inline node editors stop bubbling keydown; Settings must still be reachable.
    await page.locator(`[data-node-id="${nodeId}"] .node-label-text`).click();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('F2');
    const editor = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await editor.fill('Packing list edited');
    await page.keyboard.press('Control+Comma');
    await page.locator('#workspace-settings-popover').waitFor();
    assert.equal(await focused(control(page, 'Choose a theme')), true);
    assert.equal(await mapView(page).getAttribute('aria-pressed'), 'true');
    await waitFor(async () => (await graph()).nodes.find((node) => node.id === nodeId).label === 'Packing list edited');
    await page.keyboard.press('Escape');
    assert.equal(await focused(settings(page)), true);
  });

  await t.test('extra modifiers, composition, and repeats cannot trigger either command', async (t) => {
    const page = await openPage(t);
    await page.locator('.mindmap-viewport').focus();
    for (const key of ['\\', ',']) {
      for (const modifiers of [
        {}, { ctrlKey: true, metaKey: true }, { ctrlKey: true, altKey: true }, { metaKey: true, shiftKey: true },
        { ctrlKey: true, shiftKey: true }, { metaKey: true, altKey: true },
        { ctrlKey: true, isComposing: true }, { metaKey: true, keyCode: 229 }, { ctrlKey: true, repeat: true },
      ]) {
        await dispatch(page, key, modifiers);
        assert.equal(await mapView(page).getAttribute('aria-pressed'), 'true', `${key} ${JSON.stringify(modifiers)} must not switch views`);
        assert.equal(await settings(page).getAttribute('aria-expanded'), 'false', `${key} ${JSON.stringify(modifiers)} must not open Settings`);
      }
    }
    await page.keyboard.press('Control+Backslash');
    await notesView(page).waitFor();
    await dispatch(page, '\\', { ctrlKey: true, repeat: true });
    assert.equal(await notesView(page).getAttribute('aria-pressed'), 'true', 'A held view shortcut toggles once');
    await page.keyboard.press('Control+Backslash');
    await mapView(page).waitFor();
    await page.keyboard.press('Control+Comma');
    await dispatch(page, ',', { ctrlKey: true, repeat: true });
    assert.equal(await settings(page).getAttribute('aria-expanded'), 'true', 'A held Settings shortcut does not close its menu');
    await page.keyboard.press('Escape');
  });

  await t.test('view shortcut protects focused input, new canvas drafts, and notes edits', async (t) => {
    const page = await openPage(t);
    await page.locator(`[data-node-id="${nodeId}"] .node-label-text`).dblclick();
    await page.getByTestId('view-mode-source').click();
    const notes = detailNotesEditor(page);
    await fillDetailNotes(page, 'Unfinished detail note');
    await page.keyboard.press('Control+Backslash');
    assert.equal(await mapView(page).getAttribute('aria-pressed'), 'true');
    assert.equal(await focused(notes), true);
    assert.equal(await getDetailNotesValue(page), 'Unfinished detail note');
    await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
    const canvas = page.locator('.mindmap-viewport');
    await page.locator(`[data-node-id="${nodeId}"] .node-label-text`).click();
    await canvas.focus();
    const beforeCount = (await graph()).nodes.length;
    await page.keyboard.press('Tab');
    const draft = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await draft.fill('Uncommitted child');
    const draftId = await draft.evaluate((element) => element.closest('[data-node-id]').dataset.nodeId);
    await page.keyboard.press('Meta+Backslash');
    assert.equal(await mapView(page).getAttribute('aria-pressed'), 'true');
    assert.equal(await focused(draft), true);
    assert.equal(await draft.inputValue(), 'Uncommitted child');
    assert.equal((await graph()).nodes.length, beforeCount, 'Blocked view changes do not commit a draft');
    await draft.press('Escape');
    await page.locator(`[data-node-id="${draftId}"]`).waitFor({ state: 'detached' });
    await canvas.focus();
    await page.keyboard.press('Control+Backslash');
    const noteTitle = page.getByRole('textbox', { name: 'Note title', exact: true });
    await noteTitle.waitFor();
    await noteTitle.fill('An incomplete note rename');
    await page.keyboard.press('Control+Backslash');
    assert.equal(await notesView(page).getAttribute('aria-pressed'), 'true');
    assert.equal(await focused(noteTitle), true);
    assert.equal(await noteTitle.inputValue(), 'An incomplete note rename');
  });

  await t.test('dialogs and other popovers retain keyboard ownership', async (t) => {
    const page = await openPage(t);
    const checkBlocked = async (surface, expectedView) => {
      for (const key of ['Control+Backslash', 'Meta+Backslash', 'Control+Comma', 'Meta+Comma']) {
        await page.keyboard.press(key);
        assert.equal(await surface.isVisible(), true);
        assert.equal(await mapView(page).getAttribute('aria-pressed'), expectedView === 'mindmap' ? 'true' : 'false');
        assert.equal(await settings(page).getAttribute('aria-expanded'), 'false');
      }
    };
    await control(page, 'Find projects, ideas and notes').click();
    const finder = page.getByRole('dialog', { name: 'Find projects, ideas and notes', exact: true });
    await finder.waitFor();
    await checkBlocked(finder, 'mindmap');
    assert.equal(await focused(page.getByRole('searchbox', { name: 'Search projects, ideas and notes', exact: true })), true);
    await page.keyboard.press('Escape');
    await control(page, 'Projects').click();
    await checkBlocked(page.locator('#project-switcher'), 'mindmap');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Backslash');
    await notesView(page).waitFor();
    assert.equal(await notesView(page).getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Control+Comma');
    await control(page, 'Commands & shortcuts').click();
    const guide = page.getByRole('dialog', { name: 'Commands & shortcuts', exact: true });
    assert.equal(await guide.getByText('Toggle mind map / notes (outside text fields)', { exact: true }).isVisible(), true);
    assert.equal(await guide.getByText('Open or close Settings', { exact: true }).isVisible(), true);
    await checkBlocked(guide, 'notes');
    await page.keyboard.press('Escape');
  });

  await t.test('overview can be hidden from its header and restored after reload', async (t) => {
    const page = await openPage(t);
    const toggle = control(page, 'Toggle minimap');
    await control(page, 'Hide map overview').press('Enter');
    assert.equal(await page.locator('.minimap-card').count(), 0);
    assert.equal(await focused(toggle), true);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await page.reload();
    await toggle.waitFor();
    assert.equal(await page.locator('.minimap-card').count(), 0);
    await toggle.click();
    await page.locator('.minimap-card').waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    const header = page.locator('.minimap-header');
    assert.equal(await header.evaluate((element) => element.scrollWidth > element.clientWidth), false);
    await control(page, 'Hide map overview').click();
    await toggle.click();
    await page.locator('.minimap-card').waitFor();
  });

  for (const platform of ['Linux', 'MacIntel']) {
    await t.test(`${platform} hints share badge styling and toolbar sizing stays aligned on desktop and phone`, async (t) => {
      const page = await openPage(t, platform);
      await page.evaluate(() => document.fonts.ready);
      const prefix = platform === 'MacIntel' ? '⌘' : 'Ctrl+';
      // Find and Settings show their shortcut as a badge; the views name theirs in the tooltip.
      for (const [name, key] of [['Mind map view', '\\'], ['Notes view', '\\']]) {
        assert.ok((await control(page, name).getAttribute('title')).includes(`${prefix}${key}`));
      }
      assert.equal(await control(page, 'Mind map view').getAttribute('aria-keyshortcuts'), null);
      assert.equal(await control(page, 'Notes view').getAttribute('aria-keyshortcuts'), 'Control+\\ Meta+\\');
      const entries = [
        ['Find projects, ideas and notes', 'K', 'Control+K Meta+K'], ['Settings and account', ',', 'Control+, Meta+,'],
      ];
      const styles = [];
      for (const [name, key, aria] of entries) {
        const button = control(page, name);
        const badge = button.locator('kbd.kbd-mini');
        assert.equal(await badge.innerText(), `${prefix}${key}`);
        assert.equal(await badge.isVisible(), true);
        assert.ok((await button.getAttribute('title')).includes(`${prefix}${key}`));
        assert.equal(await button.getAttribute('aria-keyshortcuts'), aria);
        styles.push(await badge.evaluate((element) => {
          const s = getComputedStyle(element);
          return [s.fontFamily, s.fontSize, s.fontWeight, s.padding, s.borderRadius, s.borderWidth, s.lineHeight];
        }));
      }
      styles.forEach((style) => assert.deepEqual(style, styles[0], 'All shortcut hints use the same badge treatment'));
      const views = page.getByRole('group', { name: 'Workspace view', exact: true });
      for (const width of [1440, 1024, 901, 900, 769, 320]) {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 1000 });
        await settle(page);
        const size = width <= 900 ? 44 : 36;
        // Find has a CSS transition; measure the final responsive size, not an animation frame.
        await page.waitForFunction((height) => [...document.querySelectorAll('.hud-right-cluster .toolbar-control')].every((element) => {
          const bounds = element.getBoundingClientRect();
          return Math.abs(bounds.height - height) < 0.01 && (height !== 44 || Math.abs(bounds.width - 44) < 0.01);
        }), size);
        const boxes = await Promise.all([...entries.map(([name]) => control(page, name)), views].map((element) => element.boundingBox()));
        assert.ok(boxes.every((box) => Math.abs(box.height - size) < 0.01), 'The views are as tall as Find and Settings');
        assert.ok(boxes.every((box) => Math.abs(box.y - boxes[0].y) < 1), 'The views, Find and Settings share the same top edge');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        if (width > 900) {
          const bar = await page.getByRole('banner', { name: 'Workspace toolbar' }).boundingBox();
          const viewsBox = boxes.at(-1);
          assert.ok(Math.abs(viewsBox.x + viewsBox.width / 2 - (bar.x + bar.width / 2)) < 2, 'The views sit in the middle of the window');
          assert.equal(await control(page, 'Mind map view').locator('span').first().isVisible(), true, 'Desktop views are named');
        } else {
          assert.ok(boxes.slice(0, 2).every((box) => box.width === 44));
          for (const [name] of entries) assert.equal(await control(page, name).locator('kbd.kbd-mini').isVisible(), false);
          assert.equal(await control(page, 'Mind map view').locator('.hide-mobile').isVisible(), false, 'Phone views have short names');
        }
        if (width === 320) {
          const title = await page.locator('.project-current-name').evaluate((element) => [element.clientWidth, element.scrollWidth]);
          assert.ok(title[0] >= title[1], 'A short project name remains readable beside the controls');
        }
        await screenshot(page, `${platform}-${width}`);
      }
    });
  }
});
