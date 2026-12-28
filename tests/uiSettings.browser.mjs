import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

test('Display & UI settings customize typography, spacing, canvas visuals, presets, persistence, and mobile layouts', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-ui-settings-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server;
  let browser;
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

  const signup = await context.request.post('/api/auth/signup', {
    data: { username: 'ui-settings-user', password: 'test-password' },
  });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };

  const { map } = await (await context.request.post('/api/maps', {
    headers,
    data: { title: 'Look & Feel Lab', rootLabel: 'Design System' },
  })).json();
  const child = await (await context.request.post(`/api/maps/${map.id}/nodes`, {
    headers,
    data: {
      label: 'Typography and spacing scale smoothly',
      description: 'Notes preview text inside a card.',
      parentNodeId: map.root_node_id,
      x: 360,
      y: 0,
    },
  })).json();
  const childId = child.node.id;
  await context.request.post(`/api/maps/${map.id}/nodes`, {
    headers,
    data: { label: 'Nested child idea', parentNodeId: childId, x: 680, y: 80 },
  });
  await context.request.post(`/api/maps/${map.id}/nodes`, {
    headers,
    data: {
      label: 'Reading Comfort',
      parentNodeId: map.root_node_id,
      x: 360,
      y: 220,
      description: '# Typography Notes\n\nA clear reading width and generous line height keep long notes pleasant to read.\n\n> Quotes respond to spacing and accent colors too.',
    },
  });

  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  await page.goto('/');
  await page.locator(`[data-node-id="${childId}"]`).waitFor();
  await page.evaluate(() => document.fonts.ready);

  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = () => page.getByRole('dialog', { name: 'Display & UI settings', exact: true });
  const openUiSettings = async () => {
    await button('Settings and account').click();
    await page.locator('.settings-popover').getByRole('button', { name: 'Display and UI settings', exact: true }).click();
    await dialog().waitFor();
  };
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `ui-settings-${name}.png`), animations: 'disabled' });
  };
  const setRange = async (slider, value) => {
    await slider.evaluate((el, next) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(next));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  };

  await t.test('typography, spacing, canvas visuals, and accent override update the live workspace cleanly', async () => {
    const childCard = page.locator(`[data-node-id="${childId}"]`);
    const baseLabelSize = await childCard.locator('.node-label-text').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const basePadding = await childCard.evaluate((el) => parseFloat(getComputedStyle(el).paddingTop));
    const baseRadius = await childCard.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));

    await openUiSettings();
    await screenshot('desktop-typography');

    // Change interface font to Serif and note font to Mono.
    await dialog().getByRole('group', { name: 'Interface font' }).getByRole('button', { name: /Serif/ }).click();
    await dialog().getByRole('group', { name: 'Notes & reading font' }).getByRole('button', { name: 'Mono', exact: true }).click();

    // Adjust sliders: Text size -> 120%, Notes text size -> 19px, Line height -> 1.85, Letter spacing -> +0.02em.
    await setRange(dialog().getByRole('slider', { name: 'Text size', exact: true }), 120);
    await setRange(dialog().getByRole('slider', { name: 'Notes text size', exact: true }), 19);
    await setRange(dialog().getByRole('slider', { name: 'Line height', exact: true }), 1.85);
    await setRange(dialog().getByRole('slider', { name: 'Letter spacing', exact: true }), 0.02);

    // Switch to Spacing & Layout.
    await dialog().getByRole('button', { name: /Spacing & Layout/ }).click();
    await setRange(dialog().getByRole('slider', { name: 'Spacing & density', exact: true }), 125);
    await setRange(dialog().getByRole('slider', { name: 'Corner roundness', exact: true }), 0);
    await setRange(dialog().getByRole('slider', { name: 'Notes reading width', exact: true }), 920);
    await setRange(dialog().getByRole('slider', { name: 'Notes tree indentation', exact: true }), 22);
    await screenshot('desktop-layout');

    // Switch to Canvas & Visuals.
    await dialog().getByRole('button', { name: /Canvas & Visuals/ }).click();
    await dialog().getByRole('group', { name: 'Canvas background' }).getByRole('button', { name: /Grid/ }).click();
    await setRange(dialog().getByRole('slider', { name: 'Grid spacing', exact: true }), 40);
    await setRange(dialog().getByRole('slider', { name: 'Connection thickness', exact: true }), 3.5);
    await dialog().getByRole('switch', { name: 'Higher border contrast' }).click();
    await dialog().getByRole('switch', { name: 'Reduce motion' }).click();
    await screenshot('desktop-canvas');

    // Switch to Theme & Accent and set Teal accent override.
    await dialog().getByRole('button', { name: /Theme & Accent/ }).click();
    await dialog().getByRole('group', { name: 'Accent color' }).getByRole('button', { name: 'Teal', exact: true }).click();
    await screenshot('desktop-theme');

    await button('Done').click();
    await dialog().waitFor({ state: 'hidden' });

    // Verify mind map card reflects font, text size, spacing, sharp radius, and has zero label clipping!
    const updatedCard = await childCard.evaluate((card) => {
      const label = card.querySelector('.node-label-text');
      const cardStyle = getComputedStyle(card);
      const labelStyle = getComputedStyle(label);
      const bottom = card.clientHeight - parseFloat(cardStyle.paddingBottom);
      return {
        fontFamily: labelStyle.fontFamily,
        fontSize: parseFloat(labelStyle.fontSize),
        paddingTop: parseFloat(cardStyle.paddingTop),
        radius: parseFloat(cardStyle.borderTopLeftRadius),
        overflows: label.offsetTop + label.offsetHeight > bottom + 0.5,
        grid: document.documentElement.dataset.uiCanvasGrid,
        highContrast: document.documentElement.dataset.uiHighContrast,
        reduceMotion: document.documentElement.dataset.uiReduceMotion,
        accent: getComputedStyle(document.body).getPropertyValue('--accent-primary').trim(),
      };
    });
    assert.match(updatedCard.fontFamily, /Charter|Georgia|Serif/i);
    assert.ok(updatedCard.fontSize > baseLabelSize * 1.15, `expected larger font (${updatedCard.fontSize} vs ${baseLabelSize})`);
    assert.ok(updatedCard.paddingTop > basePadding * 1.15, `expected larger padding (${updatedCard.paddingTop} vs ${basePadding})`);
    assert.equal(updatedCard.radius, 0, 'sharp corner roundness applies 0px radius');
    assert.ok(baseRadius > 0);
    assert.equal(updatedCard.overflows, false, 'scaled card label must not spill out of its card');
    assert.equal(updatedCard.grid, 'lines');
    assert.equal(updatedCard.highContrast, 'true');
    assert.equal(updatedCard.reduceMotion, 'true');
    assert.equal(updatedCard.accent, '#2dd4bf');

    // Verify Notes view respects notes font, notes text size, line height, and tree indentation.
    await button('Notes view').click();
    const notesIndent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-outline-indent').trim());
    assert.equal(notesIndent, '22px', 'notes tree indentation applied');
    await page.getByRole('navigation', { name: 'Folders and notes' }).getByRole('button', { name: 'Reading Comfort', exact: true }).click();
    await page.getByRole('radio', { name: 'Live preview', exact: true }).click();
    await page.locator('.notes-editor .cm-content').waitFor();
    const noteStyle = await page.locator('.notes-editor .cm-content').evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        fontFamily: s.fontFamily,
        fontSize: parseFloat(s.fontSize),
        lineHeight: parseFloat(s.lineHeight) / parseFloat(s.fontSize),
      };
    });
    assert.match(noteStyle.fontFamily, /JetBrains Mono|monospace/i);
    assert.equal(noteStyle.fontSize, 19);
    assert.ok(Math.abs(noteStyle.lineHeight - 1.85) < 0.08, `line height ~1.85 (got ${noteStyle.lineHeight})`);

    // Reload and verify persistence across reloads.
    await page.reload();
    // The note opens in Reading, which follows the same settings.
    const paragraph = page.getByTestId('note-reader').locator('.md-paragraph').first();
    await paragraph.waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.uiFont), 'serif');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.uiCanvasGrid), 'lines');
    assert.equal(await paragraph.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), 19);

    await button('Mind map view').click();
    await childCard.waitFor();
  });

  await t.test('presets, per-knob reset, Reset to defaults, keyboard trap, and cross-tab sync work', async () => {
    const other = await context.newPage();
    await other.goto('/');
    await other.locator(`[data-node-id="${childId}"]`).waitFor();

    await openUiSettings();
    // Apply Compact preset.
    await dialog().getByRole('group', { name: 'Look and feel presets' }).getByRole('button', { name: 'Compact', exact: true }).click();
    assert.equal(await dialog().getByRole('slider', { name: 'Text size', exact: true }).inputValue(), '90');
    await other.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-text-scale').trim() === '0.9');

    // Stepper + button increments text size by 5%.
    await dialog().getByRole('button', { name: 'Increase text size', exact: true }).click();
    assert.equal(await dialog().getByRole('slider', { name: 'Text size', exact: true }).inputValue(), '95');

    // Single-knob reset returns text size to 100%.
    await dialog().getByRole('button', { name: 'Reset text size to default', exact: true }).click();
    assert.equal(await dialog().getByRole('slider', { name: 'Text size', exact: true }).inputValue(), '100');

    // Reset all restores defaults across tabs.
    await dialog().getByRole('button', { name: 'Reset to defaults', exact: true }).click();
    assert.equal(await dialog().getByRole('button', { name: 'Reset to defaults', exact: true }).isDisabled(), true);
    await other.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-text-scale').trim() === '1');
    assert.equal(await page.evaluate(() => localStorage.getItem('turbo_ui_settings')), null);

    // Escape closes dialog and restores focus to Settings trigger.
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'hidden' });
    assert.equal(await button('Settings and account').evaluate((el) => el === document.activeElement), true);
    await other.close();
  });

  await t.test('mobile layouts stay within the viewport with zero horizontal overflow', async () => {
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await openUiSettings();
      const bounds = await dialog().boundingBox();
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= size.width + 1 && bounds.y + bounds.height <= size.height + 1);
      assert.equal(await dialog().evaluate((el) => el.scrollWidth > el.clientWidth), false, `no horizontal overflow at ${size.width}x${size.height}`);
      if (size.width === 390) await screenshot('mobile-390');
      await button('Done').click();
      await dialog().waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
  });

  await t.test('blocked localStorage still applies settings for the visit and explains limited persistence', async () => {
    const restricted = await browser.newContext({ baseURL, viewport: { width: 1280, height: 860 } });
    await restricted.addInitScript((value) => {
      localStorage.setItem('turbo_auth_token', value);
      for (const method of ['getItem', 'setItem', 'removeItem']) {
        const original = Storage.prototype[method];
        Storage.prototype[method] = function (key, ...args) {
          if (key === 'turbo_ui_settings') throw new DOMException('Storage blocked', 'SecurityError');
          return original.call(this, key, ...args);
        };
      }
    }, token);
    const tab = await restricted.newPage();
    tab.on('pageerror', (error) => errors.push(error.message));
    await tab.goto('/');
    await tab.locator(`[data-node-id="${childId}"]`).waitFor();
    await tab.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await tab.locator('.settings-popover').getByRole('button', { name: 'Display and UI settings', exact: true }).click();
    const restrictedDialog = tab.getByRole('dialog', { name: 'Display & UI settings', exact: true });
    await restrictedDialog.getByRole('group', { name: 'Interface font' }).getByRole('button', { name: /Serif/ }).click();
    assert.equal(await tab.evaluate(() => document.documentElement.dataset.uiFont), 'serif');
    await restrictedDialog.getByText('Applied for this visit. Your browser could not save this preference.', { exact: true }).waitFor();
    await restrictedDialog.getByRole('button', { name: 'Done', exact: true }).click();
    await restricted.close();
  });

  assert.deepEqual(errors, []);
});
