import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { openProjectAction } from './helpers/projectActions.mjs';

async function setup(t, contextOptions = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-visual-formatting-'));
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
  const options = { baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1400, height: 900 }, ...contextOptions };
  const context = await browser.newContext(options);
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'format-browser', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Format' });
  const add = async (label, parentNodeId, x, y, fields = {}) => (await api('POST', `/maps/${map.id}/nodes`, { label, parentNodeId, x, y, ...fields })).node;
  const alpha = await add('Alpha', map.root_node_id, 380, -120);
  const one = await add('Alpha one', alpha.id, 660, -170);
  const two = await add('Alpha two', alpha.id, 660, -70, { color: 'amber' });
  const beta = await add('Beta', map.root_node_id, 380, 120, { icon: 'goal' });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const card = (node) => page.locator(`[data-node-id="${node.id}"]`);
  await card(beta).waitFor();
  const saved = async () => Object.fromEntries((await api('GET', `/maps/${map.id}`)).nodes.map((node) => [node.label, node]));
  const until = async (check, message) => {
    const deadline = Date.now() + 8000;
    for (;;) {
      const nodes = await saved();
      if (check(nodes)) return nodes;
      if (Date.now() > deadline) throw new Error(`${message}: ${JSON.stringify(Object.values(nodes).map(({ label, color, style }) => [label, color, style]))}`);
      await page.waitForTimeout(50);
    }
  };
  const version = async () => (await api('GET', `/maps/${map.id}`)).map.version;
  return { page, alpha, one, two, beta, card, until, version, errors };
}

test('formats an idea and its branch on the map, with previews, copying, undo, reload and restore', { timeout: 120000 }, async (t) => {
  const { page, alpha, one, two, beta, card, until, version, errors } = await setup(t);
  const window = page.getByRole('dialog', { name: 'Format' });
  const button = (name) => window.getByRole('button', { name, exact: true });
  const look = (node, property) => card(node).evaluate((element, name) => getComputedStyle(element)[name], property);

  await card(alpha).click({ button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: /^Paste style/ }).isDisabled(), true);
  await page.getByRole('menuitem', { name: 'Format…' }).click();
  await window.waitFor();
  assert.ok(await window.evaluate((element) => element.contains(document.activeElement)), 'focus moves into the panel');

  // One idea: its shape, and a fill on which the text stays readable.
  await window.getByRole('button', { name: /^Shape:/ }).click();
  await button('Diamond').click();
  assert.equal(await button('Diamond').getAttribute('aria-pressed'), 'true');
  await card(alpha).locator('.node-shape-outline').waitFor({ state: 'attached' });
  await window.getByRole('button', { name: /^Fill:/ }).click();
  await button('Pale amber fill').click();
  await until(({ Alpha }) => Alpha.style.shape === 'diamond' && Alpha.style.fill === '#fef3c7', 'one idea is saved');
  assert.equal(await card(alpha).locator('.node-label-text').evaluate((element) => getComputedStyle(element).color), 'rgb(16, 18, 24)');

  // A hex code is checked before it is used, and Escape takes back what was typed.
  const hex = window.getByLabel('Fill hex code');
  await hex.fill('#12');
  await window.getByText('Use a hex code such as #1e293b.').waitFor();
  await hex.press('Escape');
  assert.equal(await hex.inputValue(), '#fef3c7');
  await hex.fill('1e293b');
  await hex.press('Enter');
  await until(({ Alpha }) => Alpha.style.fill === '#1e293b', 'a typed color is saved');

  // Dragging in the picker shows on the map at once but is one save and one undo step.
  const writes = [];
  page.on('request', (request) => { if (request.method() === 'PUT' && /\/nodes/.test(request.url())) writes.push(request.url()); });
  const picker = window.getByLabel('Custom fill');
  for (const color of ['#101010', '#808080', '#d1fae5']) await picker.evaluate((input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, color);
  await page.waitForFunction((id) => getComputedStyle(document.querySelector(`[data-node-id="${id}"] .node-shape-outline`)).fill === 'rgb(209, 250, 229)', alpha.id);
  await page.waitForTimeout(900);
  assert.equal(writes.length, 0, 'a preview saves nothing');
  await picker.evaluate((input) => input.dispatchEvent(new Event('change', { bubbles: true })));
  await until(({ Alpha }) => Alpha.style.fill === '#d1fae5', 'the picked color is saved');
  assert.equal(writes.length, 1);
  await window.getByRole('heading').click();
  await window.focus();
  await page.keyboard.press('Control+z');
  await until(({ Alpha }) => Alpha.style.fill === '#1e293b', 'one undo takes the whole drag back');
  await page.keyboard.press('Control+Shift+z');
  await until(({ Alpha }) => Alpha.style.fill === '#d1fae5', 'redo');

  // Low contrast is reported, with a way out.
  await window.getByRole('button', { name: /^Text color:/ }).click();
  await button('Pale green text').click();
  await window.getByText(/hard to read here/).waitFor();
  await until(({ Alpha }) => Alpha.style.text_color, 'the text color is saved');
  await button('Use automatic text color').click();
  await until(({ Alpha }) => !Alpha.style.text_color, 'automatic text');

  // The whole branch: one version and one undo step; the ideas keep what was not changed.
  await window.getByRole('button', { name: 'Whole branch (3)' }).click();
  await window.getByText('Mixed').first().waitFor();
  const earlier = await version();
  await window.getByRole('button', { name: /^Line:/ }).click();
  await window.getByLabel('Line width').selectOption('5');
  let nodes = await until((all) => ['Alpha', 'Alpha one', 'Alpha two'].every((label) => all[label].style.line_width === 5), 'the branch is saved');
  assert.deepEqual([nodes.Alpha.style.shape, nodes['Alpha one'].style.shape, nodes['Alpha two'].color, nodes.Beta.style.line_width], ['diamond', undefined, 'amber', undefined]);
  assert.equal(await version(), earlier + 1);
  await button('Dashed line').click();
  // Arrows at either end or both. The lines to the two children share a stem.
  await button('Arrows at both ends').click();
  await until((all) => ['Alpha', 'Alpha one', 'Alpha two'].every((label) => all[label].style.line_arrows === 'both'), 'arrows');
  await page.waitForFunction(() => document.querySelectorAll('.edge-arrow').length === 5);
  await button('Arrow to the idea').click();
  await page.waitForFunction(() => document.querySelectorAll('.edge-arrow').length === 3);
  await button('No arrows').click();
  await page.waitForFunction(() => !document.querySelector('.edge-arrow'));
  await until((all) => all['Alpha two'].style.line_style === 'dashed', 'line style');
  assert.equal(await page.locator('.edge-group.line-sized .edge-branch-path').first().evaluate((element) => getComputedStyle(element).strokeWidth), '5px');
  assert.ok(await page.locator('.edge-group.line-sized .edge-branch-path').first().getAttribute('stroke-dasharray'));
  await page.keyboard.press('Escape');
  await window.waitFor({ state: 'detached' });

  // Escape gives the map its focus back, where the shortcuts copy and paste the style.
  await page.keyboard.press('Control+Alt+c');
  await card(beta).locator('.node-label-text').click();
  await page.keyboard.press('Control+Alt+v');
  nodes = await until(({ Beta }) => Beta.style.shape === 'diamond', 'the style is pasted');
  assert.deepEqual([nodes.Beta.style, nodes.Beta.icon], [nodes.Alpha.style, 'goal']);
  await page.keyboard.press('Control+z');
  await until(({ Beta }) => !Beta.style.shape, 'undoing the paste');

  // The finder offers the same actions.
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/^Search project names/).fill('paste st');
  await page.getByRole('button', { name: /^Paste style/ }).click();
  await until(({ Beta }) => Beta.style.shape === 'diamond', 'pasting from the finder');

  // A new idea continues the colors of its branch, and nothing else of its look.
  await card(two).locator('.node-label-text').click();
  await card(two).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Format…' }).click();
  await window.getByRole('button', { name: /^Shape:/ }).click();
  await button('Pill').click();
  await window.getByRole('button', { name: /^Line:/ }).click();
  await window.getByRole('button', { name: /^Line color:/ }).click();
  await button('Sky line').click();
  await button('Close formatting').click();
  await page.keyboard.press('Tab');
  await page.keyboard.type('Gamma');
  await page.keyboard.press('Enter');
  nodes = await until((all) => all.Gamma, 'the new idea is saved');
  assert.deepEqual([nodes.Gamma.color, nodes.Gamma.style], ['amber', { line_color: '#0ea5e9' }]);

  // Everything is there after a reload, and an earlier version brings back an earlier look.
  await page.reload();
  await card(alpha).locator('.node-shape-outline').waitFor({ state: 'attached' });
  assert.equal(await look(one, 'borderRadius'), '11px');
  assert.equal(await card(alpha).locator('.node-shape-outline').evaluate((element) => getComputedStyle(element).fill), 'rgb(209, 250, 229)');
  await openProjectAction(page, 'Version history');
  const history = page.getByRole('dialog', { name: 'Version history', exact: true });
  await history.getByRole('button', { name: `Select version ${earlier}`, exact: true }).click();
  await history.getByRole('button', { name: `Restore version ${earlier}`, exact: true }).click();
  nodes = await until((all) => !all['Alpha two'].style.line_width, 'an earlier version is restored');
  assert.deepEqual(nodes.Alpha.style, { shape: 'diamond', fill: '#d1fae5' });
  await page.keyboard.press('Escape');

  assert.deepEqual(errors, []);
});

test('the border options stay folded until they are wanted, and change one idea or several', { timeout: 90000 }, async (t) => {
  const { page, alpha, two, card, until, errors } = await setup(t);
  const window = page.getByRole('dialog', { name: 'Format' });
  const button = (name) => window.getByRole('button', { name, exact: true });
  const border = window.getByRole('button', { name: /^Border:/ });
  await card(alpha).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Format…' }).click();
  assert.equal(await border.getAttribute('aria-label'), 'Border: Default');
  assert.equal(await border.getAttribute('aria-expanded'), 'false');
  assert.equal(await window.getByLabel('Border width').count() + await button('Crayon border').count(), 0);

  await border.click();
  await button('Crayon border').click();
  await button('Cut corners').click();
  await window.getByLabel('Border width').selectOption('5');
  await window.getByRole('button', { name: /^Border color:/ }).click();
  await button('Sky border').click();
  await until(({ Alpha }) => Alpha.style.border_color === '#0ea5e9' && Alpha.style.border_width === 5, 'the border is saved');
  const { Alpha } = await until((all) => all.Alpha.style.corners === 'cut', 'the corners are saved');
  assert.deepEqual(Alpha.style, { border_color: '#0ea5e9', border_style: 'crayon', border_width: 5, corners: 'cut' });
  assert.match(await border.innerText(), /Crayon · Cut · 5 px/);
  assert.ok(await card(alpha).locator('.border-stroke').count() > 1);
  assert.equal(await card(alpha).locator('.border-stroke').first().evaluate((element) => getComputedStyle(element).stroke), 'rgb(14, 165, 233)');

  // Square corners are the rectangle, and a shape starts with its own corners.
  const shape = window.getByRole('button', { name: /^Shape:/ });
  await button('Square corners').click();
  assert.equal(await shape.getAttribute('aria-label'), 'Shape: Rectangle');
  await button('Scooped corners').click();
  assert.equal(await shape.getAttribute('aria-label'), 'Shape: Rounded');
  await shape.click();
  assert.equal(await button('Crayon border').count(), 0, 'one setting is open at a time');
  await button('Hexagon').click();
  await until((all) => all.Alpha.style.shape === 'hexagon' && !all.Alpha.style.corners, 'the shape takes the corners back');
  await border.click();
  assert.equal(await window.getByRole('group', { name: 'Corners' }).count(), 0);

  // The options stay open for the next idea, and work on a whole branch.
  await card(two).locator('.node-label-text').click();
  assert.equal(await button('Default border').getAttribute('aria-pressed'), 'true');
  await card(alpha).locator('.node-label-text').click();
  await window.getByRole('button', { name: 'Whole branch (3)' }).click();
  assert.match(await border.innerText(), /Mixed/);
  await button('Notepad border').click();
  await until((all) => ['Alpha', 'Alpha one', 'Alpha two'].every((label) => all[label].style.border_style === 'notepad'), 'the branch is saved');
  await border.click();
  assert.equal(await button('Notepad border').count(), 0);

  // A fill or a border always shows: an idea that is only text becomes a card.
  await window.getByRole('button', { name: 'This idea' }).click();
  for (const [setting, choose] of [[/^Fill:/, 'Emerald fill'], [/^Border:/, 'Default border']]) {
    await shape.click();
    await button('Text only').click();
    assert.equal(await border.getAttribute('aria-label'), 'Border: None');
    await window.getByRole('button', { name: setting }).click();
    await window.getByText(/turns this into a card/).waitFor();
    await button(choose).click();
    assert.equal(await shape.getAttribute('aria-label'), 'Shape: Rounded');
    await until((all) => !all.Alpha.style.shape, 'the idea is a card');
  }
  await until((all) => all.Alpha.style.fill === '#10b981' && !all.Alpha.style.border_style, 'its fill and border are saved');
  assert.deepEqual(errors, []);
});

test('a phone formats from the Style tab in a sheet below the map', { timeout: 90000 }, async (t) => {
  const { page, alpha, card, until, errors } = await setup(t, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await card(alpha).locator('.node-detail-trigger').tap();
  await page.getByRole('tab', { name: /Style/ }).tap();
  await page.getByRole('button', { name: 'Format on the map' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Format' });
  await sheet.waitFor();
  await page.waitForFunction((id) => {
    const card = document.querySelector(`[data-node-id="${id}"]`).getBoundingClientRect();
    return card.bottom < document.querySelector('.format-window').getBoundingClientRect().top && card.top > 0;
  }, alpha.id);
  await sheet.getByRole('button', { name: /^Border:/ }).tap();
  const small = await sheet.locator('button, select').evaluateAll((controls) => controls
    .filter((control) => control.getBoundingClientRect().height < (control.classList.contains('color-swatch') ? 34 : 43.5)).map((control) => control.outerHTML));
  assert.deepEqual(small, []);
  assert.equal(await sheet.evaluate((element) => element.querySelector('.format-window-body').scrollWidth <= element.clientWidth), true);
  await sheet.getByRole('button', { name: 'Whole branch (3)' }).tap();
  await sheet.getByRole('button', { name: /^Shape:/ }).tap();
  await sheet.getByRole('button', { name: 'Ellipse', exact: true }).tap();
  await until((all) => ['Alpha', 'Alpha one', 'Alpha two'].every((label) => all[label].style.shape === 'ellipse'), 'the branch is saved');
  await sheet.getByRole('button', { name: 'Close formatting' }).tap();
  await sheet.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});
