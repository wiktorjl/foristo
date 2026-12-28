import { detailNotesEditor, fillDetailNotes, getDetailNotesSelection, getDetailNotesValue, openDetailTool, setDetailNotesSelection } from './helpers/detailTools.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { openNotesIn } from './helpers/noteViews.mjs';

const require = createRequire(import.meta.url);

test('mobile inspector keeps titles readable, one body visible, and editing context across tools', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-mobile-test-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'assets'),
    TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`,
    viewport: { width: 448, height: 997 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const { token } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'mobile-test', password: 'test-password' }
  })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, headers: { Authorization: `Bearer ${token}` }, data });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`); return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Trip ideas', rootLabel: 'Japan' });
  const originalNotes = '# A day in Kyoto\n\n- [ ] Book train tickets\n\n' + 'https://example.com/'.repeat(30)
    + '\n\n```text\n' + 'wide-code-'.repeat(60) + '\n```\n\n' + 'A paragraph for a longer, scrollable preview.\n\n'.repeat(35);
  const { node } = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'A day in Kyoto', description: originalNotes, parentNodeId: map.root_node_id, x: 300, y: 0
  });
  await openNotesIn(context, { newNoteView: 'live', noteView: 'live' });
  await context.addInitScript((value) => {
    localStorage.setItem('turbo_auth_token', value);
  }, token);
  const page = await context.newPage(); page.setDefaultTimeout(8_000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/'); await page.locator('.mindmap-node').first().waitFor(); await page.evaluate(() => document.fonts.ready);
  const detail = page.locator('.detail-drawer');
  const close = page.getByRole('button', { name: 'Close detail view', exact: true });
  const body = page.locator('.detail-drawer-body');
  const notes = detailNotesEditor(detail);
  const tab = (name) => detail.getByRole('tab', { name: new RegExp(`^${name}(?: |$)`) });
  const savedNode = async () => (await api('GET', `/maps/${map.id}`)).nodes.find((item) => item.id === node.id);
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `mobile-${name}.png`), scale: 'css', animations: 'disabled' });
  };
  const openDetails = async (id = node.id) => {
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).click();
    await page.locator(`[data-node-id="${id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await detail.waitFor(); await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Close detail view');
  };
  const assertOnscreen = async (locator, minHeight = 44) => {
    const bounds = await locator.boundingBox(); const viewport = page.viewportSize();
    assert.ok(bounds && bounds.x >= -1 && bounds.x + bounds.width <= viewport.width + 1, 'Control fits horizontally');
    assert.ok(bounds.y >= -1 && bounds.y + bounds.height <= viewport.height + 1, 'Control fits vertically');
    assert.ok(bounds.height >= minHeight, `Touch control is ${bounds.height}px tall`);
    assert.equal(await locator.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
    }), true, 'Control is not covered');
  };
  const assertFullscreen = async () => {
    const viewport = page.viewportSize();
    await page.waitForFunction(({ width, height }) => {
      const bounds = document.querySelector('.detail-drawer')?.getBoundingClientRect();
      return bounds && Math.abs(bounds.x) < 1 && Math.abs(bounds.y) < 1
        && Math.abs(bounds.width - width) < 1 && Math.abs(bounds.height - height) < 1;
    }, viewport);
    assert.equal(await detail.getAttribute('aria-modal'), 'true');
    assert.equal(await page.getByTestId('detail-maximize-btn').count(), 0);
    assert.equal(await detail.evaluate((element) => {
      const style = getComputedStyle(element);
      return style.borderTopWidth === '0px' && style.borderRadius === '0px' && style.boxShadow === 'none';
    }), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await assertOnscreen(close);
    for (const name of ['Notes', 'Style', 'Files', 'Links']) await assertOnscreen(tab(name));
  };

  await t.test('portrait and short touch landscapes stay full-screen across the old 960px boundary', async () => {
    await openDetails();
    for (const size of [{ width: 320, height: 568 }, { width: 412, height: 915 }, { width: 448, height: 997 },
      { width: 915, height: 448 }, { width: 960, height: 448 }, { width: 961, height: 448 }, { width: 997, height: 448 }]) {
      await page.setViewportSize(size); await assertFullscreen();
      await tab('Notes').click();
      await assertOnscreen(detail.getByRole('button', { name: 'Generate with AI', exact: true }));
      assert.ok((await body.boundingBox()).height > 100, 'Notes retain usable scrolling space');
      assert.equal(await body.evaluate((element) => element.scrollWidth > element.clientWidth + 1), false);
      for (const name of ['Style', 'Files', 'Links']) {
        await tab(name).click();
        const panel = detail.getByRole('tabpanel', { name: new RegExp(`^${name}(?: |$)`) });
        assert.equal(await detail.getByRole('tabpanel').count(), 1, 'Only the selected content body is exposed');
        const panelBounds = await panel.boundingBox(); const drawer = await detail.boundingBox();
        assert.ok(Math.abs(panelBounds.x - drawer.x) <= 1 && Math.abs(panelBounds.width - drawer.width) <= 1,
          'Tools fill the body, with no offset overlay or note strip');
        assert.equal(await panel.evaluate((element) => element.scrollWidth > element.clientWidth + 1), false);
      }
      await openDetailTool(detail, 'Node actions');
      await assertOnscreen(detail.getByRole('button', { name: 'Delete idea', exact: true }));
      await page.keyboard.press('Escape'); assert.equal(await detail.isVisible(), true, 'Escape closes More first');
      await tab('Notes').click(); await screenshot(`notes-${size.width}x${size.height}`);
    }
  });

  await t.test('ordinary titles wrap at rest and unusually long titles expand without consuming the screen', async () => {
    await page.setViewportSize({ width: 448, height: 997 });
    const title = detail.getByRole('textbox', { name: 'Node label', exact: true });
    const ordinary = 'Plan the November beta launch and gather customer feedback';
    await title.fill(ordinary); await title.press('Enter');
    await waitFor(async () => (await savedNode()).label === ordinary);
    const normal = await title.evaluate((element) => ({ h: element.clientHeight, full: element.scrollHeight, line: parseFloat(getComputedStyle(element).lineHeight) }));
    assert.ok(normal.h > normal.line * 1.5 && normal.h >= normal.full - 1, 'The complete two-line title is readable without moving its caret');
    await screenshot('ordinary-wrapping-title');
    await title.focus(); await title.fill('A title draft to cancel'); await title.press('Escape');
    assert.equal(await title.inputValue(), ordinary, 'Escape cancels the current title edit');
    await title.focus(); await title.fill('UnbrokenResearchTitle'.repeat(24));
    const compact = await title.boundingBox();
    await detail.getByRole('button', { name: 'Show full title', exact: true }).click();
    const expanded = await title.boundingBox();
    assert.ok(expanded.height > compact.height && expanded.height < 997 * .4, 'Expansion stays bounded');
    await title.focus(); await title.press('End');
    // WebKit scrolls to the caret on its next frame.
    await waitFor(() => title.evaluate((element) => element.scrollTop > 0), { message: 'The remaining long title stays reachable inside the field' });
    await screenshot('expanded-long-title');
    await title.fill('A day in Kyoto'); await title.press('Enter');
    await waitFor(async () => (await savedNode()).label === 'A day in Kyoto');
    await screenshot('wrapping-title');
  });

  await t.test('writing, caret, editor scroll and reading scroll survive every tool tab', async () => {
    await tab('Notes').click(); await page.getByTestId('view-mode-source').click();
    const edited = '# Updated trip\n\n- [ ] Book train tickets\n\n' + 'Notes for the journey and the next day of travel.\n\n'.repeat(100);
    await fillDetailNotes(page, edited, detail);
    await setDetailNotesSelection(detail, 1010, 1000);
    await body.evaluate((element) => { element.scrollTop = 360; });
    // Lines near the new position still have estimated heights. CodeMirror
    // measures them on the scroll event and moves scrollTop to keep the same
    // text in view, so read the position once it has held for a few frames.
    const beforeScroll = await body.evaluate((element) => new Promise((resolve) => {
      let last = element.scrollTop, stable = 0;
      const check = () => {
        stable = element.scrollTop === last ? stable + 1 : 0;
        last = element.scrollTop;
        if (stable >= 3) resolve(last); else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }));
    assert.ok(beforeScroll > 0, 'The notes are scrolled before switching tools');
    for (const name of ['Style', 'Files', 'Links']) await tab(name).click();
    await tab('Notes').click();
    const after = await getDetailNotesSelection(detail);
    assert.deepEqual([after.anchor, after.head], [1010, 1000]);
    assert.equal(await body.evaluate((element) => element.scrollTop), beforeScroll);
    assert.equal(after.value, edited);
    await waitFor(async () => (await savedNode()).description === edited);
    await page.getByTestId('view-mode-reading').click();
    const checkbox = detail.getByRole('checkbox', { name: 'Book train tickets', exact: true });
    assert.ok((await checkbox.boundingBox()).height <= 24, 'Checkbox keeps its compact visible control');
    await checkbox.check();
    await body.evaluate((element) => { element.scrollTop = 260; });
    const previewTop = await body.evaluate((element) => element.scrollTop);
    await tab('Style').click(); await tab('Notes').click();
    assert.equal(await body.evaluate((element) => element.scrollTop), previewTop);
    await page.getByTestId('view-mode-source').click(); assert.match(await getDetailNotesValue(detail), /- \[x\] Book train tickets/);
    await screenshot('notes-editor');
  });

  await t.test('Style selection has a stable circular mark and a separate keyboard focus indicator', async () => {
    await tab('Style').click();
    const swatch = detail.getByRole('button', { name: 'Amber accent', exact: true });
    await swatch.click();
    await waitFor(async () => (await savedNode()).color === 'amber');
    const selected = await swatch.evaluate((element) => {
      const style = getComputedStyle(element), ring = getComputedStyle(element, '::after');
      return { transform: style.transform, shadow: style.boxShadow, border: style.borderWidth, ringRadius: ring.borderRadius, ringWidth: ring.borderTopWidth };
    });
    assert.deepEqual(selected, { transform: 'none', shadow: 'none', border: '0px', ringRadius: '50%', ringWidth: '2px' });
    await assertOnscreen(swatch, 48);
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    assert.equal(await swatch.evaluate((element) => element.matches(':focus-visible') && getComputedStyle(element).outlineStyle === 'solid'), true);
    await screenshot('style-selected-focused');
    await tab('Notes').click();
  });

  await t.test('the visual viewport keeps editing and More actions above the keyboard', async () => {
    await notes.focus();
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 380 });
      Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: 24 });
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    try {
      await page.waitForFunction(() => document.querySelector('.detail-drawer').getBoundingClientRect().height === 380);
      assert.equal((await detail.boundingBox()).y, 24);
      await notes.press('End'); await notes.press('x'); await assertOnscreen(close);
      const bounds = await body.boundingBox(); assert.ok(bounds.y + bounds.height <= 404);
      await openDetailTool(detail, 'Node actions'); await assertOnscreen(detail.getByRole('button', { name: 'Delete idea', exact: true }));
      await page.keyboard.press('Escape'); await screenshot('visual-viewport-keyboard');
    } finally {
      await page.evaluate(() => { delete window.visualViewport.height; delete window.visualViewport.offsetTop; window.visualViewport.dispatchEvent(new Event('resize')); });
    }
    await assertFullscreen();
  });

  await t.test('safe areas keep Close and More actions clear of the notch and home indicator', {
    skip: browserName !== 'chromium' && 'only Chromium can emulate safe areas'
  }, async () => {
    const session = await context.newCDPSession(page);
    try {
      await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 24, right: 24 } });
      const closeBounds = await close.boundingBox(); assert.ok(closeBounds.y >= 47 && closeBounds.x + closeBounds.width <= 448 - 24);
      await openDetailTool(detail, 'Node actions');
      const action = await detail.getByRole('button', { name: 'Delete idea', exact: true }).boundingBox();
      assert.ok(action.x + action.width <= 448 - 24 && action.y + action.height <= 997 - 34);
      await page.keyboard.press('Escape');
    } finally { await session.send('Emulation.setSafeAreaInsetsOverride', { insets: {} }); await session.detach(); }
  });

  await t.test('nested confirmations return focus and a second Escape leaves the mobile inspector', async () => {
    await notes.focus(); await page.keyboard.press('Tab');
    assert.equal(await detail.getByRole('button', { name: 'More idea actions', exact: true }).evaluate((element) => document.activeElement === element), true);
    await page.keyboard.press('Shift+Tab'); assert.equal(await notes.evaluate((element) => document.activeElement === element), true);
    await openDetailTool(detail, 'Node actions'); const remove = detail.getByRole('button', { name: 'Delete idea', exact: true });
    await remove.click(); const confirmation = page.getByRole('dialog', { name: 'Delete node “A day in Kyoto”?', exact: true });
    await confirmation.waitFor(); await page.keyboard.press('Escape'); await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await remove.evaluate((element) => document.activeElement === element), true);
    await page.keyboard.press('Escape'); assert.equal(await detail.locator('#detail-idea-actions').count(), 0);
    await notes.focus(); await page.keyboard.press('Escape'); await detail.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+m'); await assertFullscreen(); await page.keyboard.press('Escape'); await detail.waitFor({ state: 'hidden' });
  });

  await t.test('desktop inspector resizing and responsive transitions preserve notes and the active tab', async () => {
    await page.setViewportSize({ width: 1440, height: 1000 }); await openDetails();
    assert.equal(await detail.getAttribute('aria-modal'), null); assert.equal((await detail.boundingBox()).width, 432);
    await page.getByTestId('detail-maximize-btn').click(); assert.ok((await detail.boundingBox()).x > 0);
    await tab('Files').click(); await page.setViewportSize({ width: 997, height: 448 }); await assertFullscreen();
    assert.equal(await tab('Files').getAttribute('aria-selected'), 'true');
    await tab('Notes').click(); const value = await getDetailNotesValue(detail);
    await page.setViewportSize({ width: 1440, height: 1000 }); await page.getByRole('button', { name: 'Restore detail view', exact: true }).waitFor();
    assert.equal(await getDetailNotesValue(detail), value); await page.keyboard.press('Escape');
    assert.equal(await detail.getAttribute('aria-modal'), null); await close.click();
  });

  await t.test('Links add and navigate ideas; More hands focus to the new child editor', async () => {
    await page.setViewportSize({ width: 448, height: 997 }); await openDetails(); await openDetailTool(detail, 'Connections');
    const childInput = detail.getByRole('textbox', { name: 'New child idea for A day in Kyoto', exact: true });
    await childInput.fill('Station snacks'); await childInput.press('Enter');
    await page.waitForFunction(() => document.querySelector('#detail-node-label')?.value === 'Station snacks');
    assert.equal(await tab('Notes').getAttribute('aria-selected'), 'true'); assert.equal(await getDetailNotesValue(detail), '');
    await openDetailTool(detail, 'Connections'); await detail.getByRole('button', { name: 'PARENT A day in Kyoto', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#detail-node-label')?.value === 'A day in Kyoto');
    await openDetailTool(detail, 'Node actions'); await detail.getByRole('button', { name: 'Add child and write', exact: true }).click();
    await detail.waitFor({ state: 'hidden' }); const inline = page.getByRole('textbox', { name: 'Idea label', exact: true });
    await inline.waitFor(); assert.equal(await inline.evaluate((element) => document.activeElement === element), true);
    await inline.fill('Train times'); await inline.press('Enter');
    await openDetails(map.root_node_id); await openDetailTool(detail, 'Node actions');
    assert.equal(await detail.getByRole('button', { name: 'Delete idea', exact: true }).count(), 0);
    await detail.getByText('The project root is permanent.', { exact: true }).waitFor(); await close.click();
  });
  await t.test('wide touch landscape keeps a full-width map toolbar and a project sheet that fits', async () => {
    for (const width of [960, 997]) {
      await page.setViewportSize({ width, height: 430 });
      const dock = await page.getByRole('group', { name: 'Map controls', exact: true }).boundingBox();
      assert.equal(dock.x, 0);
      assert.equal(dock.width, width);
      await page.getByRole('button', { name: 'Projects', exact: true }).tap();
      const sheet = page.locator('#project-switcher');
      const bounds = await sheet.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= 430, 'The project sheet fits');
      assert.equal(await sheet.evaluate((element) => element.scrollHeight > element.clientHeight), true, 'and scrolls');
      await screenshot(`landscape-projects-${width}`);
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
    }
  });
  assert.deepEqual(errors, []);
});
