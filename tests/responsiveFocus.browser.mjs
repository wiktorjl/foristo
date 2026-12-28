import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { detailNotesEditor, fillDetailNotes, setDetailNotesSelection } from './helpers/detailTools.mjs';

const require = createRequire(import.meta.url);

test('responsive detail modality preserves dialog priority and editing focus', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-responsive-focus-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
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
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const setup = await browser.newContext({ baseURL });
  const signup = await setup.request.post('/api/auth/signup', { data: { username: 'responsive-focus', password: 'test-password' } });
  assert.equal(signup.status(), 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  const created = await setup.request.post('/api/maps', { headers, data: { title: 'Focus transitions', rootLabel: 'Root' } });
  assert.equal(created.status(), 201);
  const { map } = await created.json();
  const idea = await setup.request.post(`/api/maps/${map.id}/nodes`, {
    headers, data: { label: 'Travel notes', description: 'Notes to edit during a resize.', parentNodeId: map.root_node_id, x: 300, y: 0 }
  });
  assert.equal(idea.status(), 201);
  const { node } = await idea.json();
  await setup.close();

  const open = async (t, viewport, touch = false) => {
    const context = await browser.newContext({ baseURL, viewport, isMobile: touch, hasTouch: touch });
    t.after(() => context.close());
    await context.addInitScript((token) => {
      localStorage.setItem('turbo_auth_token', token);
    }, token);
    const page = await context.newPage();
    page.setDefaultTimeout(5_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    await page.goto('/');
    await page.locator('.mindmap-node').first().waitFor();
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).click();
    await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Close detail view');
    return page;
  };
  const resize = async (page, size, modal) => {
    await page.setViewportSize(size);
    await page.waitForFunction((modal) => {
      const detail = document.querySelector('.detail-drawer');
      return detail && (detail.getAttribute('aria-modal') === 'true') === modal;
    }, modal);
    // Include deferred focus and React effect cleanup after the media change.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const assertEditor = async (notes, value, start, end = start, direction = 'none') => {
    const actual = await notes.evaluate((element) => {
      const view = element.cmTile?.root?.view || element.cmView?.view;
      const main = view.state.selection.main;
      return {
        focused: element === document.activeElement || element.contains(document.activeElement),
        value: view.state.doc.toString(),
        start: main.from,
        end: main.to,
        direction: main.anchor > main.head ? 'backward' : main.anchor < main.head ? 'forward' : 'none'
      };
    });
    const { direction: actualDirection, ...editor } = actual;
    assert.deepEqual(editor, { focused: true, value, start, end });
    // Chromium reports collapsed carets as "none" on macOS and "forward" on
    // Linux. Direction matters for a selected range, whose active end must stay
    // intact through resizing, but not for a caret with identical endpoints.
    if (start !== end) assert.equal(actualDirection, direction);
  };
  const settleLayout = async (page) => {
    await page.evaluate(() => document.fonts.ready);
    // Let ResizeObserver notifications and their coalesced scroll frame finish.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  };
  const assertVisibleCaret = async (notes) => {
    const geometry = await notes.evaluate((element) => {
      const view = element.cmTile?.root?.view || element.cmView?.view;
      const head = view.state.selection.main.head;
      const coords = view.coordsAtPos(head);
      const body = element.closest('.detail-drawer-body');
      const bodyRect = body.getBoundingClientRect();
      const viewport = window.visualViewport;
      return {
        top: coords?.top ?? -1,
        bottom: coords?.bottom ?? -1,
        clipTop: Math.max(bodyRect.top + body.clientTop, viewport?.offsetTop || 0),
        clipBottom: Math.min(bodyRect.top + body.clientTop + body.clientHeight,
          (viewport?.offsetTop || 0) + (viewport?.height || innerHeight)),
        scrollTop: body.scrollTop, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight
      };
    });
    assert.ok(geometry.top >= geometry.clipTop - 4 && geometry.bottom <= geometry.clipBottom + 4,
      `Active caret must be visible without refocusing or typing: ${JSON.stringify(geometry)}`);
  };
  const screenshot = async (page, name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `caret-${name}.png`) });
  };

  for (const scenario of [
    { name: 'height', initial: { width: 1024, height: 650 }, touch: true,
      steps: [{ width: 1024, height: 500 }, { width: 1024, height: 501 }, { width: 1024, height: 350 }, { width: 1024, height: 650 }] },
    { name: 'width', initial: { width: 1440, height: 1000 }, touch: false,
      steps: [{ width: 900, height: 844 }, { width: 901, height: 844 }, { width: 390, height: 844 }, { width: 1440, height: 1000 }, { width: 320, height: 568 }, { width: 1440, height: 1000 }] }
  ]) {
    await t.test(`long-note backward selections stay visible before typing after ${scenario.name} changes`, async (t) => {
      const page = await open(t, scenario.initial, scenario.touch);
      await page.getByTestId('view-mode-source').click();
      const notes = detailNotesEditor(page);
      const value = Array.from({ length: 100 }, (_, index) => `Line ${String(index + 1).padStart(3, '0')} with meaningful acceptance notes.`).join('\n');
      await fillDetailNotes(page, value);
      await settleLayout(page);
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
      await page.keyboard.press('Shift+ArrowLeft');
      for (const size of scenario.steps) {
        const modal = size.width <= 900 || (scenario.touch && size.height <= 500);
        await resize(page, size, modal);
        await settleLayout(page);
        await assertEditor(notes, value, value.length - 1, value.length, 'backward');
        await screenshot(page, `${scenario.name}-${size.width}x${size.height}`);
        await assertVisibleCaret(notes);
      }
      await page.keyboard.insertText('!');
      await assertEditor(notes, `${value.slice(0, -1)}!`, value.length);
    });
  }

  await t.test('mid-note forward selections remain visible through font, editor, and visual viewport changes', async (t) => {
    const page = await open(t, { width: 1440, height: 1000 });
    await page.getByTestId('view-mode-source').click();
    const notes = detailNotesEditor(page);
    const value = Array.from({ length: 100 }, (_, index) => `Line ${String(index + 1).padStart(3, '0')}: note.`).join('\n');
    await fillDetailNotes(page, value);
    await settleLayout(page);
    const start = value.indexOf('Line 050') + 5;
    await setDetailNotesSelection(page, start - 1, start - 1);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      await resize(page, size, true);
      await settleLayout(page);
      await assertEditor(notes, value, start, start + 1, 'forward');
      await assertVisibleCaret(notes);
    }
    // A font can change line metrics without changing the editor's outer box.
    await notes.evaluate((element) => {
      element.style.fontSize = '20px';
      document.fonts.dispatchEvent(new Event('loadingdone'));
    });
    await settleLayout(page);
    await assertEditor(notes, value, start, start + 1, 'forward');
    await assertVisibleCaret(notes);
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 300 });
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 18 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    try {
      await settleLayout(page);
      await assertEditor(notes, value, start, start + 1, 'forward');
      await screenshot(page, 'mid-note-visual-viewport');
      await assertVisibleCaret(notes);
    } finally {
      await page.evaluate(() => {
        delete visualViewport.height;
        delete visualViewport.offsetTop;
        visualViewport.dispatchEvent(new Event('resize'));
      });
    }
    await page.keyboard.insertText('X');
    const edited = `${value.slice(0, start)}X${value.slice(start + 1)}`;
    await assertEditor(notes, edited, start + 1);
    await resize(page, { width: 1440, height: 1000 }, false);
    await settleLayout(page);
    await assertEditor(notes, edited, start + 1);
    await assertVisibleCaret(notes);
  });

  await t.test('layout-driven caret scrolling waits for composition to finish', async (t) => {
    const page = await open(t, { width: 1000, height: 650 }, true);
    await page.getByTestId('view-mode-source').click();
    const notes = detailNotesEditor(page);
    const value = Array.from({ length: 100 }, (_, index) => `Line ${String(index + 1).padStart(3, '0')} with meaningful acceptance notes.`).join('\n');
    await fillDetailNotes(page, value);
    await settleLayout(page);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
    await page.keyboard.press('Shift+ArrowLeft');
    // CodeMirror scrolls a keyboard selection into view on its next frame. Let
    // that happen first, or a slow frame applies it after the resize below.
    await settleLayout(page);
    await notes.evaluate((element, firefox) => {
      const property = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
      window.caretScrollWrites = 0;
      for (const target of [element, element.closest('.detail-drawer-body')]) {
        Object.defineProperty(target, 'scrollTop', {
          configurable: true, get() { return property.get.call(this); },
          set(value) {
            // Firefox sends a scroll event when the resize reflows the text, and
            // CodeMirror answers it by keeping the lines on screen in place.
            if (!firefox || window.event?.type !== 'scroll') window.caretScrollWrites++;
            property.set.call(this, value);
          }
        });
      }
      element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    }, browserName === 'firefox');
    await resize(page, { width: 1000, height: 500 }, true);
    await settleLayout(page);
    assert.equal(await page.evaluate(() => window.caretScrollWrites), 0, 'The app must not scroll an active composition');
    await assertEditor(notes, value, value.length - 1, value.length, 'backward');
    await notes.dispatchEvent('compositionend');
    await settleLayout(page);
    await assertEditor(notes, value, value.length - 1, value.length, 'backward');
    await assertVisibleCaret(notes);
  });

  await t.test('an existing confirmation keeps focus and Escape priority across both modality transitions', async (t) => {
    const page = await open(t, { width: 1440, height: 1000 });
    const detail = page.locator('.detail-drawer');
    const remove = detail.getByRole('button', { name: 'Delete idea', exact: true });
    const confirmation = page.getByRole('dialog', { name: 'Delete node “Travel notes”?', exact: true });
    for (const [size, modal] of [
      [{ width: 390, height: 844 }, true], [{ width: 1440, height: 1000 }, false]
    ]) {
      const actions = detail.getByRole('button', { name: 'More idea actions', exact: true });
      if (await actions.getAttribute('aria-expanded') !== 'true') await actions.click();
      await remove.click();
      const cancel = confirmation.getByRole('button', { name: 'Keep node', exact: true });
      const confirm = confirmation.getByRole('button', { name: 'Delete node', exact: true });
      await page.waitForFunction(() => document.activeElement?.textContent === 'Keep node');
      await resize(page, size, modal);
      assert.equal(await cancel.evaluate((element) => document.activeElement === element), true);
      await confirm.focus();
      await page.keyboard.press('Tab');
      assert.equal(await cancel.evaluate((element) => document.activeElement === element), true);
      await page.keyboard.press('Shift+Tab');
      assert.equal(await confirm.evaluate((element) => document.activeElement === element), true);
      await detail.getByRole('button', { name: 'Close detail view', exact: true }).focus();
      assert.equal(await confirmation.evaluate((element) => element.contains(document.activeElement)), true);
      await page.keyboard.press('Escape');
      await confirmation.waitFor({ state: 'hidden' });
      assert.equal(await detail.isVisible(), true);
      assert.equal(await remove.evaluate((element) => document.activeElement === element), true);
    }
    await detail.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.classList.contains('mindmap-viewport'));
  });

  for (const scenario of [
    { name: 'portrait and desktop widths', initial: { width: 390, height: 844 }, next: { width: 1440, height: 1000 }, touch: false, initialModal: true },
    { name: 'a coarse-pointer keyboard height breakpoint', initial: { width: 1024, height: 650 }, next: { width: 1024, height: 350 }, touch: true, initialModal: false }
  ]) {
    await t.test(`notes retain focus, selection, and typing through ${scenario.name} in both directions`, async (t) => {
      const page = await open(t, scenario.initial, scenario.touch);
      await page.getByTestId('view-mode-source').click();
      const notes = detailNotesEditor(page);
      const value = 'Before the selected words and after.';
      await fillDetailNotes(page, value);
      await setDetailNotesSelection(page, 25, 11);
      await resize(page, scenario.next, !scenario.initialModal);
      await assertEditor(notes, value, 11, 25, 'backward');
      // Send input to the current focus; locator.press would refocus the field
      // and hide the regression this test is intended to catch.
      await page.keyboard.insertText('replacement');
      const edited = `${value.slice(0, 11)}replacement${value.slice(25)}`;
      await assertEditor(notes, edited, 22);
      await setDetailNotesSelection(page, 3, 3);
      await resize(page, scenario.initial, scenario.initialModal);
      await assertEditor(notes, edited, 3);
      await page.keyboard.insertText('!');
      await assertEditor(notes, `${edited.slice(0, 3)}!${edited.slice(3)}`, 4);
      await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
      await page.locator('.detail-drawer').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.classList.contains('mindmap-viewport'));
    });
  }
});
