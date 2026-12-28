import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir, cpus, totalmem, platform, release, arch } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { largeMapFixture, seedLargeMap } from '../tests/fixtures/largeMap.mjs';

const require = createRequire(import.meta.url);
const arg = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const counts = arg('sizes', '100,1000,5000').split(',').map(Number);
const profiles = [
  { name: 'desktop', viewport: { width: 1440, height: 1000 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
].filter((profile) => arg('profile', 'all') === 'all' || arg('profile') === profile.name);
const cameraView = arg('view', 'detail');
const mobileCpu = Number(arg('mobile-cpu', '1'));
assert.ok(counts.every((count) => Number.isInteger(count) && count >= 20), 'Sizes must be integers of at least 20');
assert.ok(profiles.length, 'Profile must be desktop, mobile, or all');
assert.ok(['detail', 'overview'].includes(cameraView), 'View must be detail or overview');
assert.ok(Number.isFinite(mobileCpu) && mobileCpu >= 1, 'Mobile CPU slowdown must be at least 1');
const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * fraction) - 1)];
const summary = (values) => ({ samples: values.length, median: percentile(values, 0.5), p95: percentile(values, 0.95), max: Math.max(...values) });
const temp = mkdtempSync(join(tmpdir(), 'turbo-large-map-'));
process.env.TURBO_DB_PATH = join(temp, 'benchmark.db');
process.env.TURBO_SEED_DEMO = '0';
process.env.VITE_DEV = 'false';
process.env.PORT = '0';
let server;
let db;
let browser;
const report = {
  recordedAt: new Date().toISOString(), label: arg('label', 'local'),
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  environment: { cpu: cpus()[0].model, logicalCpus: cpus().length, memoryGB: totalmem() / 1024 ** 3,
    platform: platform(), release: release(), arch: arch(), node: process.version, headless: true,
    cpuThrottling: { desktop: 1, mobile: mobileCpu }, network: 'localhost, no throttling', mobile: 'Chromium touch emulation on the same host; not physical phone hardware' },
  budgets: { desktop1000: { panZoomFrameP95Ms: 32, selectionP95Ms: 100, collapseP95Ms: 100, layoutMs: 2000, layoutLongestFrameMs: 2000 } }, results: []
};

// Two rAFs allow a DOM commit and at least one paint before a response ends.
const painted = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
try {
  const { createDatabase, databasePath } = require('../server/db.js');
  db = createDatabase(databasePath());
  server = await require('../server/index.js').startServer({ db });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.TURBO_BROWSER_EXECUTABLE
    ? { executablePath: process.env.TURBO_BROWSER_EXECUTABLE, headless: true }
    : { channel: 'chrome', headless: true });
  report.environment.browser = browser.version();
  for (const profile of profiles) for (const count of counts) {
    // The mobile sample uses 1,000 nodes unless sizes were explicitly requested.
    if (profile.name === 'mobile' && count !== 1000 && !process.argv.some((value) => value.startsWith('--sizes='))) continue;
    const { name, ...contextOptions } = profile;
    const context = await browser.newContext({ baseURL, ...contextOptions });
    const signup = await context.request.post('/api/auth/signup', { data: { username: `${name}${count}`, password: 'benchmark-password' } });
    assert.ok(signup.ok(), await signup.text());
    const { token, user } = await signup.json();
    const fixture = largeMapFixture(count, `${name}-${count}`);
    db.prepare('DELETE FROM maps WHERE user_id = ?').run(user.id);
    seedLargeMap(db, user.id, fixture);
    await context.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    if (profile.hasTouch && mobileCpu > 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: mobileCpu });
    }
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    console.log(`Measuring ${name}: ${count} nodes`);
    await page.goto('/');
    await page.locator(`[data-node-id="${fixture.rootId}"]`).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await painted(page);
    const loadMs = await page.evaluate(() => performance.now());
    if (cameraView === 'detail') await page.getByRole('button', { name: 'Center root', exact: true }).click();
    await painted(page);
    const mountedNodes = await page.locator('[data-node-id]').count();
    const mountedEdges = await page.locator('[data-edge-id]').count();
    await cdp.send('Performance.enable');
    const metricsBefore = (await cdp.send('Performance.getMetrics')).metrics;
    const frames = await page.evaluate(async ({ mobile }) => {
      const el = document.querySelector('.mindmap-viewport');
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const touch = (x, y, id) => new Touch({ identifier: id, target: el, clientX: x, clientY: y });
      const emitTouch = (type, touches) => el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches, targetTouches: touches }));
      const pan = [];
      const zoom = [];
      if (mobile) emitTouch('touchstart', [touch(180, 350, 1)]);
      else el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 650, clientY: 350 }));
      let previous = await frame();
      for (let i = 0; i < 120; i++) {
        const x = 100 * Math.sin(i / 15);
        const y = 70 * Math.sin(i / 12);
        if (mobile) emitTouch('touchmove', [touch(180 + x, 350 + y, 1)]);
        else window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 650 + x, clientY: 350 + y }));
        const next = await frame();
        pan.push(next - previous); previous = next;
      }
      if (mobile) {
        emitTouch('touchend', []);
        emitTouch('touchstart', [touch(140, 350, 1), touch(240, 350, 2)]);
      } else window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      previous = await frame();
      for (let i = 0; i < 120; i++) {
        if (mobile) {
          const distance = 100 + 20 * Math.sin(i / 12);
          emitTouch('touchmove', [touch(190 - distance / 2, 350, 1), touch(190 + distance / 2, 350, 2)]);
        } else el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 650, clientY: 350, deltaY: i % 40 < 20 ? 5 : -5 }));
        const next = await frame();
        zoom.push(next - previous); previous = next;
      }
      if (mobile) emitTouch('touchend', []);
      return { pan, zoom };
    }, { mobile: profile.hasTouch });
    const metricsAfter = (await cdp.send('Performance.getMetrics')).metrics;
    const mainThread = Object.fromEntries(metricsAfter.filter((metric) =>
      ['LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration', 'LayoutCount', 'RecalcStyleCount'].includes(metric.name))
      .map((metric) => [metric.name, metric.value - metricsBefore.find((before) => before.name === metric.name).value]));
    await page.getByRole('button', { name: 'Center root', exact: true }).click();
    await painted(page);
    const responses = await page.evaluate(async ({ rootId, childId }) => {
      const paint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const selection = [];
      const collapse = [];
      for (let i = 0; i < 16; i++) {
        const id = i % 2 ? rootId : childId;
        const node = document.querySelector(`[data-node-id="${id}"]`);
        const start = performance.now();
        node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 650, clientY: 350 }));
        window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        await paint();
        if (!node.classList.contains('selected')) throw new Error('Selection did not commit');
        selection.push(performance.now() - start);
      }
      for (let i = 0; i < 16; i++) {
        const button = document.querySelector(`[data-node-id="${rootId}"] .node-branch-toggle`);
        const expanded = button.getAttribute('aria-expanded');
        const start = performance.now();
        button.click();
        await paint();
        if (button.getAttribute('aria-expanded') === expanded) throw new Error('Collapse did not commit');
        collapse.push(performance.now() - start);
      }
      return { selection, collapse };
    }, { rootId: fixture.rootId, childId: fixture.nodes[1].id });

    // Include filtering, result activation, ancestor reveal, and camera update.
    const search = [];
    for (const targetId of [fixture.deepId, fixture.searchId, fixture.deepId]) {
      await page.getByRole('button', { name: 'Center root', exact: true }).click();
      await page.locator(`[data-node-id="${fixture.rootId}"] .node-branch-toggle`).click();
      await page.getByRole('button', { name: 'Find projects, ideas and notes', exact: true }).click();
      const target = fixture.nodes.find((node) => node.id === targetId);
      const start = performance.now();
      await page.getByRole('searchbox', { name: 'Search projects, ideas and notes' }).fill(target.label);
      await page.getByRole('button', { name: `Open idea ${target.label} in Large map ${count}`, exact: true }).click();
      await page.locator(`[data-node-id="${targetId}"].selected`).waitFor();
      await painted(page);
      search.push(performance.now() - start);
    }
    // Restore all branches; measure through position persistence and paint.
    await page.getByRole('button', { name: 'Branch visibility', exact: true }).click();
    await page.getByRole('button', { name: 'Expand all', exact: true }).click();
    await page.getByRole('dialog', { name: 'Branch visibility controls', exact: true }).press('Escape');
    const layouts = [];
    for (const mode of ['Balanced tree', 'Radial']) {
      await page.getByRole('button', { name: 'Arrange map', exact: true }).filter({ visible: true }).click();
      const start = performance.now();
      const saved = page.waitForResponse((response) => response.url().endsWith('/nodes-batch') && response.ok());
      // Drawing the new layout can hold up frames after the first ones appeared.
      const longestFrame = page.evaluate(async () => {
        const started = performance.now();
        let previous = started, longest = 0;
        while (previous - started < 2500) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const now = performance.now();
          longest = Math.max(longest, now - previous);
          previous = now;
        }
        return longest;
      });
      await page.getByRole('button', { name: mode, exact: true }).click();
      await saved;
      await painted(page);
      layouts.push({ mode, ms: performance.now() - start, longestFrameMs: await longestFrame });
    }
    assert.deepEqual(errors, []);
    const result = { profile, count, cameraView, fixture: { deepCount: fixture.deepCount, disconnectedCount: fixture.disconnectedCount, edges: fixture.edges.length },
      loadMs, mountedNodes, mountedEdges, mainThread, panFrameMs: summary(frames.pan), zoomFrameMs: summary(frames.zoom),
      selectionMs: summary(responses.selection), collapseMs: summary(responses.collapse), searchToRevealMs: summary(search), layouts,
      raw: { ...frames, ...responses, search } };
    report.results.push(result);
    console.log(JSON.stringify({ ...result, raw: undefined }));
    await context.close();
  }
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  db?.close();
  rmSync(temp, { recursive: true, force: true });
  const output = resolve(arg('output', 'benchmarks/local.json'));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Results: ${output}`);
}
if (process.argv.includes('--enforce')) {
  const result = report.results.find((entry) => entry.profile.name === 'desktop' && entry.count === 1000);
  assert.ok(result, 'Budget enforcement requires the 1,000-node desktop profile');
  assert.ok(Math.max(result.panFrameMs.p95, result.zoomFrameMs.p95) <= 32, 'Pan/zoom p95 exceeded 32ms');
  assert.ok(result.selectionMs.p95 <= 100, 'Selection p95 exceeded 100ms');
  assert.ok(result.collapseMs.p95 <= 100, 'Collapse p95 exceeded 100ms');
  assert.ok(result.layouts.every((layout) => layout.ms <= 2000), 'Layout exceeded 2 seconds');
  assert.ok(result.layouts.every((layout) => layout.longestFrameMs <= 2000), 'Drawing a layout froze the page for more than 2 seconds');
  console.log('All budgets passed');
}
