import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

// Cards with notes get a fixed height from a text estimate. Labels near the
// width where the estimate decides between one line and two are the ones that
// spill out when it misjudges the card's borders, so sweep that band in every
// border style instead of relying on one font's measurements.
test('labels fit inside their cards whatever the color, outline or selection', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-label-fit-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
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
  const baseURL = `http://localhost:${server.address().port}`;
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL, viewport: { width: 1600, height: 1100 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const signup = await context.request.post('/api/auth/signup', { data: { username: 'labels', password: 'test-password' } });
  const { token } = await signup.json();
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };

  // Pick labels whose one-line width falls in the band where a 240px card
  // switches between one and two lines, measured with this browser's fonts.
  await page.goto('/');
  const labels = await page.evaluate(async () => {
    // Nothing on this page uses both weights yet, so ask for them by name.
    await Promise.all(['500', '700'].map((weight) => document.fonts.load(`${weight} 13.5px Inter`)));
    const context = document.createElement('canvas').getContext('2d');
    const words = ['Rapid', 'Capture', 'Workflow', 'Idea', 'Map', 'Sync', 'Notes', 'Plan', 'Review', 'Daily', 'Inbox', 'Task', 'Flow', 'Link', 'Quick', 'Edit'];
    const widths = new Map();
    for (const weight of ['500', '700']) {
      context.font = `${weight} 13.5px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
      for (const a of words) for (const b of words) for (const c of words) {
        if (a === b || b === c || a === c) continue;
        const label = `${a} ${b} ${c}`;
        const width = context.measureText(label).width;
        // Card chrome is about 81px plus up to 6px of borders; 240px cards
        // leave roughly 150 to 160px for text.
        if (width >= 148 && width <= 164) widths.set(`${weight}:${Math.round(width * 2)}`, label);
      }
    }
    return [...new Set(widths.values())];
  });
  assert.ok(labels.length >= 12, `found ${labels.length} labels in the critical band`);

  const { map } = await api('POST', '/maps', { title: 'Label fit', rootLabel: 'Root' });
  const styles = [
    { color: 'default', emphasis: 'default' }, { color: 'violet', emphasis: 'default' },
    { color: 'default', emphasis: 'strong' }, { color: 'rose', emphasis: 'strong' }
  ];
  const cards = labels.slice(0, 45).flatMap((label, row) => styles.map((style, column) => ({
    id: `n${row}-${column}`, label, ...style, row, column
  })));
  for (const card of cards) {
    await api('POST', `/maps/${map.id}/nodes`, {
      id: card.id, label: card.label, color: card.color, emphasis: card.emphasis, is_starred: card.row % 2,
      description: 'Notes give this card a fixed height.', parentNodeId: map.root_node_id,
      x: 400 + card.column * 300, y: card.row * 80 - 1800, edgeId: `edge-${card.id}`
    });
  }

  await context.addInitScript((value) => { localStorage.setItem('turbo_auth_token', value); }, token);
  await page.goto('/');
  await page.locator(`[data-node-id="${cards.at(-1).id}"]`).waitFor();
  const overflowing = () => page.$$eval('.mindmap-node.has-description', (nodes) => nodes.flatMap((node) => {
    const label = node.querySelector('.node-label-text');
    // Offsets stay in the card's own coordinates, unaffected by zoom.
    const bottom = node.clientHeight - parseFloat(getComputedStyle(node).paddingBottom);
    return label.offsetTop + label.offsetHeight > bottom + 0.5
      ? [`${node.className.match(/accent-\w+ emphasis-\w+/)[0]} "${label.textContent}" ${label.offsetHeight}px in ${node.offsetHeight}px`] : [];
  }));
  assert.deepEqual(await overflowing(), []);

  // Selecting a card must not change the room its label has.
  const widths = () => page.$$eval('.mindmap-node.has-description', (nodes) => Object.fromEntries(nodes.map((node) => [
    node.dataset.nodeId, node.querySelector('.node-main-row').clientWidth
  ])));
  const before = await widths();
  for (const card of cards.filter((item) => item.color !== 'default').slice(0, 12)) {
    await page.locator(`[data-node-id="${card.id}"] .node-label-text`).click();
    await page.locator(`[data-node-id="${card.id}"].selected`).waitFor();
    assert.equal((await widths())[card.id], before[card.id], `selecting ${card.id} (${card.color}, ${card.emphasis}) resizes its label row`);
    assert.deepEqual(await overflowing(), []);
  }
  assert.deepEqual(errors, []);
});
