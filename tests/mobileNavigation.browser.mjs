import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

test('mobile phone design fits cleanly and keeps navigation accessible across views and dialogs', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-mobile-nav-'));
  Object.assign(process.env, {
    TURBO_DB_PATH: join(temp, 'test.db'),
    TURBO_ASSET_DIR: join(temp, 'assets'),
    TURBO_SEED_DEMO: '0',
    PORT: '0',
    VITE_DEV: 'false',
  });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });

  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();

  const baseURL = `http://localhost:${server.address().port}`;
  const assertNoDocOverflow = async (page, label) => {
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(overflow.scrollWidth <= overflow.innerWidth + 1, `${label}: horizontal overflow (${overflow.scrollWidth} > ${overflow.innerWidth})`);
  };

  await t.test('auth screen keeps touch targets and 16px inputs in portrait and landscape', async () => {
    const context = await browser.newContext({ baseURL, viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
    t.after(() => context.close());
    const page = await context.newPage();
    await page.goto('/');
    await page.locator('.auth-card').waitFor();
    for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await assertNoDocOverflow(page, `auth ${size.width}x${size.height}`);
      const metrics = await page.evaluate(() => {
        const input = document.querySelector('#auth-username');
        const tab = document.querySelector('.auth-tab');
        return {
          inputFont: parseFloat(getComputedStyle(input).fontSize),
          inputHeight: input.getBoundingClientRect().height,
          tabHeight: tab.getBoundingClientRect().height,
        };
      });
      assert.ok(metrics.inputFont >= 16, `Auth input font is ${metrics.inputFont}px`);
      assert.ok(metrics.inputHeight >= 44, `Auth input height is ${metrics.inputHeight}px`);
      assert.ok(metrics.tabHeight >= 44, `Auth tab height is ${metrics.tabHeight}px`);
    }
  });

  // Set up an authenticated user with rich project and note fixtures.
  const context = await browser.newContext({ baseURL, viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
  t.after(() => context.close());
  const { token } = await (await context.request.post('/api/auth/signup', {
    data: { username: 'mobile-nav', password: 'test-password' },
  })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      data,
    });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
    return response.json();
  };

  const { map } = await api('POST', '/maps', { title: 'Product Roadmap Q4', rootLabel: 'Launch Plan' });
  const { node: branch } = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Mobile Experience',
    parentNodeId: map.root_node_id,
    x: 300,
    y: -80,
    is_starred: true,
  });
  const { node: sibling } = await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Backend Reliability',
    parentNodeId: map.root_node_id,
    x: 300,
    y: 90,
  });
  await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Touch Navigation',
    parentNodeId: branch.id,
    x: 560,
    y: -110,
  });
  await api('POST', `/maps/${map.id}/edges`, {
    source_node_id: branch.id,
    target_node_id: sibling.id,
    kind: 'cross_link',
    label: 'coordinates with',
  });
  const { node: folder } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Specs', parentNodeId: map.root_node_id, x: 300, y: 260 });
  await api('POST', `/maps/${map.id}/nodes`, {
    label: 'Mobile Layout Spec',
    parentNodeId: folder.id,
    x: 560,
    y: 260,
    description: '---\ntags:\n  - mobile\nstatus: review\n---\n\n# Layout Spec\n\n| Column A | Column B | Column C | Column D | Column E |\n| --- | --- | --- | --- | --- |\n| Alpha | Beta | Gamma | Delta | Epsilon |\n',
  });

  await context.addInitScript((value) => {
    localStorage.setItem('turbo_auth_token', value);
  }, token);

  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.locator('.mindmap-node').first().waitFor();
  await page.evaluate(() => document.fonts.ready);

  await t.test('mind map toolbar distributes mobile controls evenly and keeps popovers usable', async () => {
    for (const size of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await assertNoDocOverflow(page, `mindmap ${size.width}x${size.height}`);
      const buttons = await page.locator('.canvas-toolbar-main button:visible').evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { label: element.getAttribute('aria-label'), width: rect.width, height: rect.height, right: rect.right };
        })
      );
      assert.equal(buttons.length, 8, 'Mobile canvas toolbar shows the 8 primary canvas controls');
      const widths = buttons.map((button) => button.width);
      assert.ok(Math.max(...widths) - Math.min(...widths) <= 2, `Controls share equal width (${widths.map(Math.round).join(', ')})`);
      for (const button of buttons) {
        assert.ok(button.height >= 44, `${button.label} is at least 44px tall (${button.height})`);
        assert.ok(button.right <= size.width + 1, `${button.label} stays within viewport`);
      }
      if (size.width >= 375) {
        assert.ok(Math.min(...widths) >= 40, `All buttons are at least 40px wide on ${size.width}px`);
      }
    }

    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByRole('button', { name: 'Branch visibility', exact: true }).click();
    const branchSelectFont = await page.locator('#branch-levels').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(branchSelectFont >= 16, `Branch visibility select uses >=16px font (${branchSelectFont})`);
    await page.keyboard.press('Escape');

    await page.locator('.mobile-bottom-dock').getByRole('button', { name: 'Arrange map', exact: true }).click();
    const layoutSelectFont = await page.locator('#layout-scope').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(layoutSelectFont >= 16, `Layout scope select uses >=16px font (${layoutSelectFont})`);
    await page.keyboard.press('Escape');

    // Edge actions popover stays within the top of the mind map viewport.
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).click();
    await page.locator('.edge-group[data-edge-kind="cross_link"] .edge-hit-target').first().click({ force: true });
    const popover = page.locator('.edge-action-popover');
    await popover.waitFor();
    const viewportBounds = await page.locator('.mindmap-viewport').boundingBox();
    const popBounds = await popover.boundingBox();
    assert.ok(popBounds.y >= viewportBounds.y, 'Edge action popover stays inside the map viewport');
    await page.getByRole('button', { name: 'Close connection actions', exact: true }).click();
  });

  await t.test('project switcher creation wraps cleanly on 320px and keeps touch targets accessible', async () => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.locator('#project-switcher').waitFor();
    const highlightBounds = await page.getByRole('button', { name: /Highlight starred ideas/ }).boundingBox();
    assert.ok(highlightBounds.height >= 44, `Highlight starred chip is ${highlightBounds.height}px tall`);
    await page.getByRole('button', { name: 'New project', exact: true }).click();
    const nameInput = page.getByRole('textbox', { name: 'New project name', exact: true });
    const inputBounds = await nameInput.boundingBox();
    assert.ok(inputBounds.width >= 200, `New project input keeps generous width on 320px (${inputBounds.width}px)`);
    assert.ok(inputBounds.x >= 0 && inputBounds.x + inputBounds.width <= 320, 'New project input stays within viewport');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });

  await t.test('notes provide easy mobile browsing, fit 320px toolbars, and constrain wide tables', async () => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole('button', { name: 'Notes view', exact: true }).click();
    await page.locator('.notes-workspace').waitFor();
    const browseBtn = page.getByRole('button', { name: 'Show notes list', exact: true });
    await browseBtn.waitFor();
    assert.ok((await browseBtn.boundingBox()).height >= 44, 'The notes list button has a 44px touch target');
    await browseBtn.click();
    await page.locator('.notes-sidebar:not([hidden])').waitFor();

    // Escape dismisses the mobile sidebar overlay.
    await page.keyboard.press('Escape');
    await page.locator('.notes-sidebar').waitFor({ state: 'hidden' });

    await browseBtn.click();
    await page.getByRole('button', { name: 'Mobile Layout Spec', exact: true }).click();
    await page.locator('.note-title-input').waitFor();
    await assertNoDocOverflow(page, 'notes editor 320x568');

    // Note toolbar controls stay inside 320px with 44px tall mode toggles.
    const headerOverflow = await page.locator('.note-header').evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    assert.equal(headerOverflow, false, 'Note toolbar does not overflow horizontally at 320px');
    for (const radio of await page.locator('.note-mode-switch button').all()) {
      const box = await radio.boundingBox();
      assert.ok(box.height >= 44, `Note mode button is at least 44px tall (${box.height})`);
      assert.ok(box.x + box.width <= 321, 'Note mode button stays inside 320px');
    }

    // Properties block stays within 320px even when the note contains a wide 5-column table.
    await page.locator('.note-pane-reader .md-properties').waitFor();
    const propsBox = await page.locator('.note-pane-reader .md-properties').boundingBox();
    assert.ok(propsBox.x >= 0 && propsBox.x + propsBox.width <= 320, `Note properties fit inside 320px (right=${propsBox.x + propsBox.width})`);
  });

  await t.test('dialogs and settings adapt to portrait and landscape phones without overflow or tiny controls', async () => {
    await page.getByRole('button', { name: 'Mind map view', exact: true }).click();

    // Account settings: full-screen mobile sheet with 16px inputs and 44px buttons.
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: 'Account settings', exact: true }).click();
    const account = page.locator('.account-dialog');
    await account.waitFor();
    await assertNoDocOverflow(page, 'account settings 320x568');
    const accountMetrics = await account.evaluate((dialog) => {
      const rect = dialog.getBoundingClientRect();
      const input = dialog.querySelector('input');
      const submit = dialog.querySelector('button[type="submit"]');
      return {
        width: rect.width,
        height: rect.height,
        inputFont: parseFloat(getComputedStyle(input).fontSize),
        inputHeight: input.getBoundingClientRect().height,
        submitHeight: submit.getBoundingClientRect().height,
      };
    });
    assert.equal(accountMetrics.width, 320, 'Account settings fills phone width');
    assert.equal(accountMetrics.height, 568, 'Account settings fills phone height');
    assert.ok(accountMetrics.inputFont >= 16, `Account input uses >=16px font (${accountMetrics.inputFont})`);
    assert.ok(accountMetrics.inputHeight >= 44 && accountMetrics.submitHeight >= 44, 'Account form controls are >=44px tall');
    await page.keyboard.press('Escape');

    // Theme picker keeps categories on one row at 320px and adapts to 844x390 landscape.
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: 'Choose a theme', exact: true }).click();
    await page.locator('.theme-picker').waitFor();
    const catHeights = await page.locator('.theme-categories').boundingBox();
    assert.ok(catHeights.height <= 56, `Theme categories stay on a single scrollable row (${catHeights.height}px)`);
    await page.setViewportSize({ width: 844, height: 390 });
    const themeSearchFont = await page.locator('.theme-search input').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(themeSearchFont >= 16, `Theme search keeps >=16px font in landscape (${themeSearchFont})`);
    await page.keyboard.press('Escape');

    // Display & UI settings keeps >=44px touch targets in landscape too.
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: 'Display and UI settings', exact: true }).click();
    await page.locator('.ui-settings-dialog').waitFor();
    assert.ok((await page.locator('.ui-settings-done').boundingBox()).height >= 44, 'UI settings Done button is >=44px in landscape');
    await page.keyboard.press('Escape');

    // Finder hides desktop-only keyboard shortcut footer on touch devices.
    await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
    await page.locator('.finder-dialog').waitFor();
    assert.equal(await page.locator('.finder-dialog .cmd-footer').isVisible(), false, 'Finder hides keyboard hints on touch phones');
    await page.keyboard.press('Escape');
  });

  assert.deepEqual(errors, []);
});
