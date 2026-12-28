import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openProject, openProjectAction, openProjectSwitcher } from './helpers/projectActions.mjs';
import { detailNotesEditor, fillDetailNotes, getDetailNotesValue } from './helpers/detailTools.mjs';
import { brand } from '../shared/branding.mjs';

const require = createRequire(import.meta.url);

test('project management, node labels, notes, and responsive navigation', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-workspace-test-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  const { startServer } = require('../server/index.js');
  let server;
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await startServer();
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'workspace-test', password: 'test-password' } });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, headers, data });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
    return response.json();
  };
  const starter = (await api('GET', '/maps')).maps[0];
  const { map } = await api('POST', '/maps', { title: 'Clinic', rootLabel: 'Medicine' });
  const labels = ['Medicine', 'WWW', 'Pneumonoultramicroscopicsilicovolcanoconiosis', 'A longer label with several words'];
  const ideas = [];
  for (const [index, label] of labels.entries()) {
    const result = await api('POST', `/maps/${map.id}/nodes`, {
      label, description: index === 1 ? '   ' : '', x: 380, y: index * 100 - 150, parentNodeId: map.root_node_id
    });
    ideas.push(result.node);
  }
  await context.addInitScript(({ token, nodeId }) => {
    localStorage.setItem('turbo_auth_token', token);
    localStorage.setItem('turbo_node_view_modes', JSON.stringify({ [nodeId]: 'markdown' }));
  }, { token, nodeId: ideas[0].id });
  // Start with a narrower fallback, then load Inter after cards have rendered.
  // This makes stale text measurements reproducible across runner font sets.
  const fallbackFont = readdirSync(new URL('../dist/assets/', import.meta.url))
    .find((name) => /^inter-latin-400-normal-.*\.woff2$/.test(name));
  assert.ok(fallbackFont, 'the build includes the bundled fallback font');
  await page.addInitScript((url) => {
    const fallback = new FontFace('-apple-system', `url(${url})`, { weight: '500', sizeAdjust: '80%' });
    window.workspaceFallbackReady = fallback.load().then((loaded) => document.fonts.add(loaded));
  }, `/assets/${fallbackFont}`);
  let releaseFonts;
  const heldFonts = new Promise((resolve) => { releaseFonts = resolve; });
  t.after(() => releaseFonts());
  await page.route(/\/assets\/inter-.*-500-normal-.*\.woff2$/, async (route) => {
    await heldFonts;
    await route.continue();
  });
  await page.route('**/assets/*.js', async (route) => {
    await page.evaluate(() => window.workspaceFallbackReady);
    await route.continue();
  });
  await page.goto('/');
  await page.locator('.mindmap-node').first().waitFor();
  releaseFonts();
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Font readiness precedes React's dimension update and the resulting paint.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const switcher = page.locator('#project-switcher');
  const projectTrigger = page.getByRole('button', { name: 'Projects', exact: true });
  const currentProject = (title) => page.waitForFunction((title) =>
    document.querySelector('header .project-current-name')?.textContent === title, title);
  const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `${name}.png`) });
  };
  const openDetails = async (id) => {
    await page.locator(`[data-node-id="${id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
  };
  const closeDetails = () => page.getByRole('button', { name: 'Close detail view', exact: true }).click();

  await t.test('single words fit on one line; multiword labels wrap within the node', async () => {
    const sizes = await page.locator('.node-label-text').evaluateAll((labels) => labels.map((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const row = label.closest('.node-main-row').getBoundingClientRect();
      return {
        label: label.textContent, lines: range.getClientRects().length,
        overflow: label.scrollWidth > label.clientWidth + 1,
        controlsFit: [...label.parentElement.children].every((child) => {
          const bounds = child.getBoundingClientRect();
          return bounds.left >= row.left - 1 && bounds.right <= row.right + 1;
        })
      };
    }));
    for (const size of sizes) {
      if (!/\s/.test(size.label)) assert.equal(size.lines, 1, size.label);
      assert.equal(size.overflow, false, `${size.label} overflow`);
      assert.equal(size.controlsFit, true, `${size.label} controls`);
    }
    assert.equal(await page.locator('header .project-switcher-btn, header .last-edited-jump-btn').count(), 0);
    await screenshot('desktop-dark');
    // The project switcher is the only project navigation: no sidebar remains.
    assert.equal(await page.locator('.projects-rail, .rail-collapsed-trigger').count(), 0);
    const jump = (await openProjectSwitcher(page)).getByRole('region', { name: 'Jump to', exact: true });
    assert.equal(await jump.getByRole('button', { name: /^Last edited: / }).count(), 1);
    await screenshot('project-switcher');
    await page.keyboard.press('Escape');
    await switcher.waitFor({ state: 'hidden' });
  });

  await t.test('empty notes open in Live preview, notes with text in Reading, and writing keeps its view', async () => {
    await openDetails(ideas[0].id);
    assert.equal(await page.getByTestId('view-mode-live').getAttribute('aria-checked'), 'true');
    await page.getByTestId('view-mode-reading').click();
    await closeDetails();
    await openDetails(ideas[0].id);
    await fillDetailNotes(page, 'Useful **medical** notes with [reference](https://example.test) and `dosage`.\n- [x] Confirm follow-up.');
    assert.equal(await page.getByTestId('view-mode-live').getAttribute('aria-checked'), 'true');
    await page.getByTestId('view-mode-reading').click();
    await closeDetails();
    await openDetails(ideas[0].id);
    await page.getByTestId('detail-markdown-view').waitFor();
    assert.match(await page.getByTestId('detail-markdown-view').innerText(), /medical/);
    await closeDetails();
    await openDetails(ideas[1].id);
    await detailNotesEditor(page).waitFor();
    await closeDetails();
    await openDetails(map.root_node_id);
    await page.getByTestId('detail-markdown-view').waitFor();
    await closeDetails();
  });

  await t.test('Finder excerpts show readable notes without Markdown syntax', async () => {
    await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    const finder = page.getByRole('dialog', { name: 'Find projects, ideas and notes', exact: true });
    await finder.getByRole('searchbox', { name: 'Search projects, ideas and notes', exact: true }).fill('medical');
    const snippet = finder.locator('.cmd-node-snippet').filter({ hasText: 'Useful medical' });
    await snippet.waitFor();
    assert.equal(await snippet.innerText(), 'Useful medical notes with reference and dosage. Confirm follow-up.');
    await page.keyboard.press('Escape');
    await finder.waitFor({ state: 'hidden' });
  });

  await t.test('M maximizes and restores focused details without interfering with text or other dialogs', async () => {
    await openDetails(map.root_node_id);
    const maximized = page.getByRole('dialog', { name: 'Node Detail View', exact: true });
    const drawer = page.getByRole('complementary', { name: 'Node Detail View', exact: true });
    const close = page.getByRole('button', { name: 'Close detail view', exact: true });
    assert.equal(await close.evaluate((button) => button === document.activeElement), true);
    await page.keyboard.press('m');
    await maximized.waitFor();
    await page.keyboard.press('m');
    await drawer.waitFor();
    await page.keyboard.press('Shift+D');
    await maximized.waitFor();
    await page.keyboard.press('Shift+D');
    await drawer.waitFor();
    await page.keyboard.press('Control+m');
    await maximized.waitFor();
    await page.keyboard.press('Control+m');
    await drawer.waitFor();

    await page.getByTestId('detail-markdown-view').click();
    await page.keyboard.press('m');
    await maximized.waitFor();
    assert.equal(await page.getByTestId('detail-markdown-view').evaluate((element) => document.activeElement === element), true,
      'Maximizing preserves keyboard focus on the readable document');
    await page.keyboard.press('m');
    await drawer.waitFor();

    await page.getByTestId('view-mode-source').click();
    const notes = detailNotesEditor(page);
    const originalNotes = await getDetailNotesValue(page);
    await fillDetailNotes(page, '');
    await notes.press('m');
    assert.equal(await getDetailNotesValue(page), 'm');
    assert.equal(await maximized.count(), 0);
    await notes.press('Control+m');
    await maximized.waitFor();
    await notes.press('m');
    assert.equal(await getDetailNotesValue(page), 'mm');
    assert.equal(await maximized.isVisible(), true);
    await notes.press('Control+m');
    await drawer.waitFor();
    await fillDetailNotes(page, originalNotes);
    await page.getByTestId('view-mode-reading').click();

    await page.getByRole('button', { name: 'Open command legend', exact: true }).click();
    const legend = page.getByRole('dialog', { name: 'Commands & shortcuts', exact: true });
    await page.keyboard.press('m');
    assert.equal(await legend.isVisible(), true);
    assert.equal(await maximized.count(), 0);
    await page.keyboard.press('Escape');
    await closeDetails();
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('m');
    await maximized.waitFor();
    await page.keyboard.press('Escape');
    await drawer.waitFor();
    await closeDetails();
  });

  await t.test('deletion can be canceled, surfaces failures, and removes only the chosen project', async () => {
    // Searching narrows the list, and Enter opens the first match.
    const search = (await openProjectSwitcher(page)).getByRole('searchbox', { name: 'Find or create a project', exact: true });
    await search.fill('first mind');
    const matches = switcher.getByRole('button', { name: /^Open project / });
    assert.equal(await matches.count(), 1);
    assert.equal(await matches.getAttribute('aria-label'), `Open project ${starter.title}`);
    await search.press('Enter');
    await currentProject(starter.title);
    await switcher.waitFor({ state: 'hidden' });
    // Wait past the moment a loaded project would otherwise focus its map.
    await page.waitForTimeout(150);
    assert.equal(await focusedLabel(), 'Projects', 'Opening a project returns focus to the switcher button');
    await openProjectAction(page, 'Delete project');
    const dialog = page.getByRole('dialog', { name: `Delete “${starter.title}”?` });
    await dialog.getByRole('button', { name: 'Keep project' }).press('Enter');
    assert.equal(await (await openProjectSwitcher(page)).getByRole('button', { name: `Open project ${starter.title}`, exact: true }).count(), 1);
    await switcher.getByRole('button', { name: 'Delete project', exact: true }).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.route(`**/api/maps/${starter.id}`, (route) => route.request().method() === 'DELETE'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Test deletion failure' }) })
      : route.continue());
    await openProjectAction(page, 'Delete project');
    await dialog.getByRole('button', { name: 'Delete project', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /Test deletion failure/);
    assert.equal((await api('GET', '/maps')).maps.length, 2);
    await page.unroute(`**/api/maps/${starter.id}`);
    await screenshot('delete-confirmation');
    await dialog.getByRole('button', { name: 'Delete project', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await currentProject('Clinic');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Projects');
    const result = await api('GET', '/maps');
    assert.deepEqual(result.maps.map((map) => map.id), [map.id]);
    assert.equal(result.allNodes.some((node) => node.map_id === starter.id), false);
  });

  await t.test('deleting the active and final project resets the canvas and permits creating again', async () => {
    // A search without an exact match offers to create it; Enter does so when nothing matches.
    const search = (await openProjectSwitcher(page)).getByRole('searchbox', { name: 'Find or create a project', exact: true });
    await search.fill('Second project');
    await switcher.getByRole('button', { name: /^Create “Second project”/ }).waitFor();
    await search.press('Enter');
    await currentProject('Second project');
    await openProjectAction(page, 'Delete project');
    await page.getByRole('dialog').getByRole('button', { name: 'Delete project', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await currentProject('Clinic');
    // Finder deletion shares the same confirmation, including for the final project.
    await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    const finder = page.getByRole('dialog', { name: 'Find projects, ideas and notes', exact: true });
    const actions = finder.getByRole('button', { name: 'Project actions for Clinic', exact: true });
    assert.equal(await finder.getByRole('button', { name: 'Delete project Clinic', exact: true }).count(), 0, 'Delete lives in the project overflow');
    await actions.press('Enter');
    const finderDelete = finder.getByRole('button', { name: 'Delete project Clinic', exact: true });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Delete project Clinic');
    await page.keyboard.press('Escape');
    assert.equal(await finder.isVisible(), true, 'Escape first closes the project overflow');
    assert.equal(await actions.evaluate((element) => element === document.activeElement), true);
    await actions.press('Enter');
    await finderDelete.click();
    const confirmation = page.getByRole('dialog', { name: 'Delete “Clinic”?' });
    await page.route(`**/api/maps/${map.id}`, (route) => route.request().method() === 'DELETE'
      ? route.fulfill({ status: 503, json: { error: 'Project deletion temporarily unavailable' } }) : route.continue());
    await confirmation.getByRole('button', { name: 'Delete project', exact: true }).click();
    await confirmation.getByRole('alert').filter({ hasText: 'Project deletion temporarily unavailable' }).waitFor();
    assert.equal((await api('GET', '/maps')).maps.length, 1, 'A failed Finder delete retains the project');
    await page.unroute(`**/api/maps/${map.id}`);
    await confirmation.getByRole('button', { name: 'Delete project', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: 'Room for your next idea.' }).waitFor();
    assert.equal(await page.locator('.mindmap-node').count(), 0);
    assert.equal(await page.locator('.canvas-bottom-hud').count(), 0);
    assert.equal((await api('GET', '/maps')).maps.length, 0);
    await page.reload();
    await page.getByRole('heading', { name: 'Room for your next idea.' }).waitFor();
    await screenshot('empty-workspace');
    // The empty workspace opens the switcher ready to name a new project.
    await page.getByRole('button', { name: 'New project', exact: true }).click();
    const name = switcher.getByRole('textbox', { name: 'New project name', exact: true });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'New project name');
    await page.keyboard.press('Escape');
    assert.equal(await switcher.getByRole('searchbox', { name: 'Find or create a project' }).isVisible(), true,
      'Escape leaves naming before it closes the switcher');
    await switcher.getByRole('button', { name: 'New project', exact: true }).click();
    await name.fill('Fresh start');
    await switcher.getByRole('button', { name: 'Create project', exact: true }).click();
    await currentProject('Fresh start');
    await switcher.waitFor({ state: 'hidden' });
  });

  await t.test('the projects shortcut opens the switcher and respects text fields', async () => {
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('b');
    await switcher.waitFor();
    assert.equal(await projectTrigger.getAttribute('aria-expanded'), 'true');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Find or create a project');
    await page.keyboard.press('b');
    assert.equal(await switcher.getByRole('searchbox').inputValue(), 'b', 'Typing in the switcher searches');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focusedLabel(), 'Open project Fresh start', 'Arrow keys move from the search into the list');
    await page.keyboard.press('Escape');
    await switcher.waitFor({ state: 'hidden' });
    assert.equal(await focusedLabel(), 'Projects');
    await page.locator('.mindmap-viewport').focus();
    await page.keyboard.press('F2');
    const labelEditor = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await labelEditor.fill('');
    await page.keyboard.press('b');
    assert.equal(await labelEditor.inputValue(), 'b');
    assert.equal(await switcher.count(), 0);
    await page.keyboard.press('Escape');
    await page.locator('.mindmap-viewport').focus();
  });

  await t.test('toolbar centers in the canvas and preserves its auto-hide preference', async () => {
    const island = page.getByRole('group', { name: 'Map controls', exact: true });
    const autoHide = page.getByRole('button', { name: 'Auto-hide toolbar', exact: true });
    assert.equal(await page.locator('.canvas-bottom-hud').count(), 1);
    assert.equal(await page.locator('.hud-pod').count(), 0);
    const bounds = await island.boundingBox();
    const viewport = await page.locator('.mindmap-viewport').boundingBox();
    assert.ok(bounds.x >= viewport.x && bounds.x + bounds.width <= viewport.x + viewport.width, 'Toolbar stays inside the canvas');
    assert.ok(Math.abs(bounds.x + bounds.width / 2 - (viewport.x + viewport.width / 2)) < 2,
      'Toolbar centers in the canvas');
    await autoHide.click();
    await page.locator('.mindmap-viewport').focus();
    await page.mouse.move(1000, 160);
    await page.locator('.toolbar-hidden').waitFor();
    await screenshot('toolbar-autohidden');
    await page.getByRole('button', { name: 'Show map toolbar' }).hover();
    await page.waitForFunction(() => !document.querySelector('.toolbar-hidden'));
    await page.mouse.move(1000, 160);
    await page.locator('.toolbar-hidden').waitFor();
    await island.getByRole('button', { name: 'Zoom in', exact: true }).focus();
    await page.waitForFunction(() => !document.querySelector('.toolbar-hidden'));
    await page.reload();
    await autoHide.waitFor();
    assert.equal(await autoHide.getAttribute('aria-pressed'), 'true');
    await autoHide.focus();
    await autoHide.click();
    assert.equal(await autoHide.getAttribute('aria-pressed'), 'false');
    await screenshot('toolbar-pinned');
  });

  await t.test('light theme and the mobile project sheet retain accessible project actions', async () => {
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: 'Choose a theme', exact: true }).click();
    await page.getByRole('button', { name: `${brand.name} Light`, exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await screenshot('desktop-light');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.locator('.mindmap-node').first().waitFor();
    await projectTrigger.click();
    await switcher.waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    const bounds = await switcher.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 844, 'The sheet fits the phone');
    // On a phone the open project's actions come first, as large tiles.
    const remove = switcher.getByRole('button', { name: 'Delete project', exact: true });
    const removeBounds = await remove.boundingBox();
    const listBounds = await switcher.getByRole('button', { name: 'Open project Fresh start', exact: true }).boundingBox();
    assert.ok(removeBounds.y < listBounds.y && removeBounds.height >= 44);
    await screenshot('mobile-project-switcher');
    await remove.click();
    await screenshot('mobile-confirmation');
    await page.getByRole('dialog').getByRole('button', { name: 'Keep project' }).click();
    await openProject(page, 'Fresh start');
    await switcher.waitFor({ state: 'hidden' });
    await screenshot('mobile-canvas');
    const toolbarBounds = await page.locator('.canvas-bottom-hud').boundingBox();
    assert.ok(toolbarBounds.x >= 0 && toolbarBounds.x + toolbarBounds.width <= 390);
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.reload();
    await page.locator('.mindmap-node').first().getByRole('button', { name: 'Open node detail view', exact: true }).click();
    const narrowToolbar = await page.locator('.canvas-bottom-hud').boundingBox();
    const drawer = await page.getByRole('complementary', { name: 'Node Detail View' }).boundingBox();
    assert.ok(narrowToolbar.x + narrowToolbar.width <= drawer.x, 'Toolbar should not sit behind the detail drawer');
    await screenshot('tablet-with-details');
  });
  assert.deepEqual(errors, []);
});
