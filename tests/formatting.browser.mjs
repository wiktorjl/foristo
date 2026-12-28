import { openProjectAction } from './helpers/projectActions.mjs';
import { openDetailTool } from './helpers/detailTools.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';
import { brand } from '../shared/branding.mjs';

test('formatting and cross-link labels support reset, undo, retry, history, themes and touch', { timeout: 120000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-formatting-browser-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', PORT: '0', VITE_DEV: 'false' });
  const require = createRequire(import.meta.url);
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1600, height: 1000 } });
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'formatting-browser', password: 'test-password' } })).json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`); return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Explaining concepts' });
  const { node: source } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Concept', parentNodeId: map.root_node_id, x: 520, y: -180 });
  const { node: target } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Alternative', parentNodeId: map.root_node_id, x: 520, y: 180 });
  const { edge: cross } = await api('POST', `/maps/${map.id}/edges`, { source_node_id: source.id, target_node_id: target.id, kind: 'cross_link' });
  const graph = () => api('GET', `/maps/${map.id}`);
  const savedNode = async () => (await graph()).nodes.find((node) => node.id === source.id);
  const savedLabel = async () => (await graph()).edges.find((edge) => edge.id === cross.id)?.label;
  const waitSaved = async (predicate) => {
    const deadline = Date.now() + 10000;
    while (!predicate(await graph())) {
      assert.ok(Date.now() < deadline, 'Content did not reach the server');
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  };
  const waitNode = (predicate) => waitSaved((data) => predicate(data.nodes.find((node) => node.id === source.id)));
  const waitLabel = (text) => waitSaved((data) => data.edges.find((edge) => edge.id === cross.id)?.label === text);
  await context.addInitScript((value) => {
    localStorage.setItem('turbo_auth_token', value);
  }, token);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/turbo/');
  const card = page.locator(`[data-node-id="${source.id}"]`);
  const labelInput = () => page.getByLabel('Relationship with Alternative', { exact: true });
  const canvasLabel = () => page.locator(`[data-edge-label-id="${cross.id}"]`);
  const open = async (tool = 'Connections') => {
    await card.getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await openDetailTool(page, tool);
  };
  const close = () => page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  await card.waitFor();
  const originalWidth = await card.evaluate((el) => el.offsetWidth);
  let formattedVersion;

  await t.test('formatting is measured, reset is one undo action, and a failed save retries current content', async () => {
    await open('Appearance');
    await page.getByRole('button', { name: 'Strong', exact: true }).click();
    await page.getByRole('button', { name: 'Idea icon', exact: true }).click();
    await page.getByRole('button', { name: 'Amber accent', exact: true }).click();
    await waitNode((node) => node.emphasis === 'strong' && node.icon === 'idea' && node.color === 'amber');
    assert.ok(await card.evaluate((el) => el.offsetWidth) > originalWidth);
    assert.equal(await card.getByRole('img', { name: 'Idea icon', exact: true }).count(), 1);
    assert.equal(await card.evaluate((el) => getComputedStyle(el).borderLeftColor), 'rgb(245, 158, 11)');
    const formatted = (await graph()).map.version;
    await page.getByRole('button', { name: 'Reset style', exact: true }).click();
    await waitNode((node) => node.emphasis === 'default' && node.icon === 'none' && node.color === 'default');
    const reset = (await graph()).map.version;
    await page.getByTestId('hud-undo-btn').click();
    await waitNode((node) => node.emphasis === 'strong' && node.icon === 'idea' && node.color === 'amber');
    assert.equal((await graph()).map.version, formatted, 'Undo formatting reuses its saved version');
    await page.getByTestId('hud-redo-btn').click(); await waitNode((node) => node.icon === 'none');
    assert.equal((await graph()).map.version, reset, 'Redo formatting reuses its saved version');
    await page.getByTestId('hud-undo-btn').click(); await waitNode((node) => node.icon === 'idea');
    const route = `**/api/maps/${map.id}/nodes/${source.id}`;
    await page.route(route, (request) => request.request().method() === 'PUT'
      ? request.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Save unavailable"}' }) : request.continue());
    await openDetailTool(page, 'Appearance');
    await page.getByRole('button', { name: 'Subtle', exact: true }).click();
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' }); await banner.waitFor();
    assert.equal((await savedNode()).emphasis, 'strong');
    await page.unroute(route); await retrySaving(banner);
    await waitNode((node) => node.emphasis === 'subtle');
    await openDetailTool(page, 'Appearance');
    await page.getByRole('button', { name: 'Strong', exact: true }).click(); await waitNode((node) => node.emphasis === 'strong');
  });

  await t.test('labels commit on Enter or blur, cancel with Escape, and retry/undo/redo keep the label', async () => {
    await openDetailTool(page, 'Connections');
    await labelInput().fill('supports'); await labelInput().press('Enter'); await waitLabel('supports');
    const supports = (await graph()).map.version;
    await labelInput().fill('discard this draft'); await labelInput().press('Escape');
    assert.equal(await labelInput().inputValue(), 'supports'); assert.equal(await savedLabel(), 'supports');
    const route = `**/api/maps/${map.id}/edges`;
    await page.route(route, (request) => request.request().method() === 'POST'
      ? request.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Connections unavailable"}' }) : request.continue());
    await labelInput().fill('depends on'); await labelInput().press('Tab');
    const banner = page.getByRole('alert').filter({ hasText: 'Some changes' }); await banner.waitFor();
    assert.equal(await savedLabel(), 'supports');
    await page.unroute(route); await retrySaving(banner); await waitLabel('depends on');
    const dependsOn = (await graph()).map.version;
    await page.getByTestId('hud-undo-btn').click(); await waitLabel('supports');
    assert.equal((await graph()).map.version, supports, 'Undo relationship labels reuses its saved version');
    await page.getByTestId('hud-redo-btn').click(); await waitLabel('depends on');
    assert.equal((await graph()).map.version, dependsOn, 'Redo relationship labels reuses its saved version');
    await close();
    await page.locator(`[data-edge-id="${cross.id}"] .edge-hit-target`).dispatchEvent('click');
    await page.getByRole('button', { name: 'Remove cross-link', exact: true }).click();
    await waitSaved((data) => !data.edges.some((edge) => edge.id === cross.id));
    await page.getByTestId('hud-undo-btn').click(); await waitLabel('depends on');
    await page.getByTestId('hud-redo-btn').click();
    await waitSaved((data) => !data.edges.some((edge) => edge.id === cross.id));
    await page.getByTestId('hud-undo-btn').click(); await waitLabel('depends on');
    formattedVersion = (await graph()).map.version;
    await canvasLabel().waitFor(); await canvasLabel().focus(); await canvasLabel().press('Enter');
    await page.waitForFunction((id) => document.activeElement?.id === `cross-link-label-${id}`, cross.id);
    assert.equal(await labelInput().inputValue(), 'depends on');
    await close();
  });

  await t.test('labels avoid node controls and stay readable through zoom and themes', async () => {
    await open();
    const longLabel = 'requires reviewing the assumptions before supporting this alternative';
    await labelInput().fill(longLabel); await labelInput().press('Enter'); await waitLabel(longLabel); await close();
    assert.ok(await canvasLabel().locator('span').count() > 1, 'long relationship text wraps without truncation');
    const verifyGeometry = async () => {
      await canvasLabel().waitFor();
      const dimensions = await page.evaluate(() => {
        const label = document.querySelector('.cross-link-label');
        const rect = label.getBoundingClientRect();
        const hits = [...document.querySelectorAll('.mindmap-node, .node-branch-toggle, .node-quick-halo')].filter((node) => {
          const bounds = node.getBoundingClientRect();
          return rect.left < bounds.right && rect.right > bounds.left && rect.top < bounds.bottom && rect.bottom > bounds.top;
        });
        return { fontSize: parseFloat(getComputedStyle(label).fontSize), height: rect.height, overlaps: hits.length,
          overflow: label.scrollWidth > label.clientWidth, color: getComputedStyle(label).color, background: getComputedStyle(label).backgroundColor };
      });
      assert.equal(dimensions.overlaps, 0); assert.equal(dimensions.overflow, false); assert.ok(dimensions.height >= 27);
      const kinds = await page.locator('.edge-branch-path').evaluateAll((paths) => paths.map((path) => ({
        cross: path.classList.contains('cross-link'), dash: getComputedStyle(path).strokeDasharray
      })));
      assert.ok(kinds.some((item) => item.cross && item.dash !== 'none'));
      assert.ok(kinds.some((item) => !item.cross && item.dash === 'none'));
      return dimensions;
    };
    const dark = await verifyGeometry();
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: 'Choose a theme', exact: true }).click();
    await page.getByRole('button', { name: `${brand.name} Light`, exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    const light = await verifyGeometry(); assert.notEqual(dark.color, light.color); assert.notEqual(dark.background, light.background);
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await verifyGeometry();
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await canvasLabel().waitFor({ state: 'hidden' });
    assert.equal(await savedLabel(), longLabel);
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).click();
    await verifyGeometry();
    await open(); await labelInput().fill('depends on'); await labelInput().press('Enter'); await waitLabel('depends on'); await close();
    assert.equal(await card.getByRole('img', { name: 'Idea icon', exact: true }).count(), 1);
    assert.ok((await card.getAttribute('class')).includes('emphasis-strong'));
    if (process.env.TURBO_FORMATTING_SCREENSHOTS) await page.screenshot({ path: '/tmp/turbo-tur12-light.png' });
  });

  await t.test('delayed tool focus preserves an editor the user has already entered', async () => {
    await open('Appearance');
    await page.evaluate(() => {
      const request = window.requestAnimationFrame;
      const cancel = window.cancelAnimationFrame;
      const pending = new Map();
      window.flushToolFrames = async () => {
        await new Promise(request);
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
        for (const callback of pending.values()) callback(performance.now());
        delete window.flushToolFrames;
      };
      window.requestAnimationFrame = (callback) => {
        const id = request(() => pending.set(id, callback));
        return id;
      };
      window.cancelAnimationFrame = (id) => { pending.delete(id); cancel(id); };
      document.querySelector('#detail-tab-connections').click();
    });
    try {
      await labelInput().fill('');
      await page.evaluate(() => window.flushToolFrames());
      assert.equal(await labelInput().evaluate((element) => document.activeElement === element), true,
        'Opening tools must not blur an editor after the user starts editing');
      assert.equal(await savedLabel(), 'depends on', 'The draft is not committed by delayed focus');
      await labelInput().press('Enter'); await waitLabel('');
      await labelInput().fill('depends on'); await labelInput().press('Enter'); await waitLabel('depends on');
    } finally {
      await page.evaluate(() => window.flushToolFrames?.());
      await close();
    }
  });

  await t.test('reload and version restoration recover formatting and labels', async () => {
    await page.reload(); await card.waitFor();
    assert.ok((await card.getAttribute('class')).includes('emphasis-strong')); await canvasLabel().waitFor();
    await open('Appearance'); await page.getByRole('button', { name: 'Reset style', exact: true }).click();
    await waitNode((node) => node.icon === 'none');
    await openDetailTool(page, 'Connections');
    await labelInput().fill(''); await labelInput().press('Enter'); await waitLabel(''); await close();
    await openProjectAction(page, 'Version history');
    const dialog = page.getByRole('dialog', { name: 'Version history', exact: true });
    await dialog.getByRole('button', { name: `Select version ${formattedVersion}`, exact: true }).click();
    await dialog.getByRole('button', { name: `Restore version ${formattedVersion}`, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await waitLabel('depends on'); await waitNode((node) => node.icon === 'idea');
    await page.reload(); await card.getByRole('img', { name: 'Idea icon', exact: true }).waitFor(); await canvasLabel().waitFor();
  });

  await t.test('touch users format and label through accessible controls without horizontal overflow', async () => {
    const touch = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`,
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await touch.addInitScript((value) => { localStorage.setItem('turbo_auth_token', value); }, token);
      const mobile = await touch.newPage(); mobile.on('pageerror', (error) => errors.push(error.message));
      await mobile.goto('/turbo/');
      await mobile.locator(`[data-node-id="${source.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).tap();
      const dialog = mobile.getByRole('dialog', { name: 'Node Detail View', exact: true });
      await openDetailTool(dialog, 'Appearance');
      await dialog.getByRole('button', { name: 'Subtle', exact: true }).tap();
      await dialog.getByRole('button', { name: 'Warning icon', exact: true }).tap();
      await openDetailTool(dialog, 'Connections');
      const input = dialog.getByLabel('Relationship with Alternative', { exact: true });
      await input.fill('requires review'); await input.press('Enter'); await waitLabel('requires review');
      await waitNode((node) => node.emphasis === 'subtle' && node.icon === 'warning');
      assert.equal(await dialog.evaluate((el) => el.scrollWidth > el.clientWidth), false);
      await input.fill('cancel this draft'); await input.press('Escape');
      assert.equal(await input.inputValue(), 'requires review');
      assert.equal(await savedLabel(), 'requires review');
      await openDetailTool(dialog, 'Appearance');
      assert.ok((await dialog.getByRole('button', { name: 'Subtle', exact: true }).boundingBox()).height >= 44);
      await dialog.getByRole('button', { name: 'Reset style', exact: true }).tap();
      await waitNode((node) => node.emphasis === 'default' && node.icon === 'none');
      if (process.env.TURBO_FORMATTING_SCREENSHOTS) await mobile.screenshot({ path: '/tmp/turbo-tur12-mobile.png' });
    } finally { await touch.close(); }
  });
  assert.deepEqual(errors, []);
});
