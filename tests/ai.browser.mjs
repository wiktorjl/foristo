import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { waitFor } from './helpers/waitFor.mjs';

const require = createRequire(import.meta.url);
test('AI settings, test requests, progress and audit work on desktop and mobile', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-ai-ui-'));
  const held = [];
  const received = [];
  const finish = (res, json = false) => res.end(JSON.stringify({ choices: [{ message: { content: json ? '{"nodes":[{"label":"Pack"}]}' : 'An improved note.' }, finish_reason: 'stop' }] }));
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/audio/transcriptions')) {
      res.end(JSON.stringify({ text: 'A voice note.' })); return;
    }
    const body = JSON.parse(Buffer.concat(chunks));
    received.push(body);
    if (body.messages.some(({ content }) => content === 'WAIT')) { held.push(res); return; }
    if (body.messages.some(({ content }) => content === 'FAIL')) { res.writeHead(429); res.end('{"error":"Provider quota exceeded"}'); return; }
    finish(res, Boolean(body.response_format));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${provider.address().port}`;
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', TURBO_AI_ALLOWED_ORIGINS: endpoint, VITE_DEV: 'false', PORT: '0' });
  let browser, server;
  t.after(async () => {
    await browser?.close();
    held.forEach((res) => res.destroy());
    if (server) await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => provider.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser();
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'ai-browser', password: 'test-password' } })).json();
  await page.goto('/turbo/');
  await page.evaluate((token) => localStorage.setItem('turbo_auth_token', token), token);
  await page.reload();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = () => page.getByRole('dialog', { name: 'AI models & requests' });
  const editModel = async (name) => {
    await button(`Edit ${name}`).click();
    return dialog().getByRole('group', { name, exact: true });
  };
  const open = async (name = 'AI models') => { await button('Settings and account').click(); await button(name).click(); await dialog().waitFor(); };
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `ai-${name}.png`), animations: 'disabled' });
  };
  const maps = await (await context.request.get('/turbo/api/maps', { headers: { Authorization: `Bearer ${token}` } })).json();
  const graph = async () => (await context.request.get(`/turbo/api/maps/${maps.maps[0].id}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const before = await graph();

  await t.test('non-admin users can save all four models and keys stay out of the DOM and storage', async () => {
    await open();
    for (const [name, model] of [['Voice transcription', 'faster-whisper-large-v3'], ['Simple · Easy', 'deepseek/deepseek-v4.1-flash-1017'],
      ['Medium', 'deepseek/deepseek-v4-pro'], ['Advanced · Hard', 'moonshotai/kimi-k3.1-pro']]) {
      const group = await editModel(name);
      assert.equal(await group.getByLabel('Model ID').inputValue(), model);
      assert.equal(await dialog().locator('.ai-model-card').count(), 1, 'Only the selected job has an editor');
      await group.getByLabel('Provider', { exact: true }).selectOption('openai-compatible');
      await group.getByLabel('API base URL').fill(`${endpoint}/v1`);
      await group.getByLabel('API key', { exact: true }).fill('browser-private-key');
    }
    await button('Save AI settings').click();
    await page.getByText('AI settings saved.', { exact: true }).waitFor();
    const simple = await editModel('Simple · Easy');
    assert.equal(await simple.getByLabel('API key', { exact: true }).inputValue(), '');
    assert.equal(await simple.getByLabel('API key', { exact: true }).getAttribute('placeholder'), 'Saved · leave blank to keep');
    assert.equal((await page.content()).includes('browser-private-key'), false);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('browser-private-key')), false);
    await screenshot('desktop-models');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Settings and account');
    await open();
    await editModel('Simple · Easy');
    assert.equal(await simple.getByLabel('API base URL').inputValue(), `${endpoint}/v1`);
  });

  await t.test('dirty drafts survive tab switches and every incidental dismissal is guarded', async () => {
    const group = await editModel('Simple · Easy');
    const original = await group.getByLabel('Model ID').inputValue();
    await group.getByLabel('Model ID').fill('unsaved-model');
    await button('Try a request').click();
    await page.getByRole('status').filter({ hasText: 'Unsaved changes' }).waitFor();
    await button('Models').click();
    assert.equal(await group.getByLabel('Model ID').inputValue(), 'unsaved-model');
    const guard = page.getByRole('alertdialog', { name: 'Save AI settings before closing?' });
    for (const dismiss of [() => button('Close AI settings').click(), () => page.keyboard.press('Escape'),
      () => page.locator('.ai-backdrop').click({ position: { x: 5, y: 5 } })]) {
      await dismiss();
      await guard.waitFor();
      await guard.getByRole('button', { name: 'Keep editing', exact: true }).click();
      assert.equal(await group.getByLabel('Model ID').inputValue(), 'unsaved-model');
    }
    await button('Close AI settings').click();
    await guard.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await dialog().waitFor({ state: 'detached' });
    await open();
    await editModel('Simple · Easy');
    assert.equal(await group.getByLabel('Model ID').inputValue(), original);
    await group.getByLabel('Model ID').fill('saved-through-close');
    await button('Close AI settings').click();
    await guard.getByRole('button', { name: 'Save and close', exact: true }).click();
    await dialog().waitFor({ state: 'detached' });
    await open();
    await editModel('Simple · Easy');
    assert.equal(await group.getByLabel('Model ID').inputValue(), 'saved-through-close');
  });

  await t.test('failed saves retain edits and allow retry', async () => {
    await editModel('Medium');
    const model = dialog().getByRole('group', { name: 'Medium', exact: true }).getByLabel('Model ID');
    await model.fill('changed-model');
    const route = async (route) => route.request().method() === 'PUT'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Settings unavailable"}' }) : route.continue();
    await page.route('**/api/ai/config', route);
    await button('Close AI settings').click();
    await button('Save and close').click();
    await page.getByRole('alert').filter({ hasText: 'Settings unavailable' }).waitFor();
    assert.equal(await dialog().isVisible(), true, 'A failed Save and close must keep the editor open');
    assert.equal(await model.inputValue(), 'changed-model');
    await page.unroute('**/api/ai/config', route);
    await button('Save AI settings').click();
    await page.getByText('AI settings saved.', { exact: true }).waitFor();
  });

  await t.test('conflicts keep drafts until the user explicitly reloads saved settings', async () => {
    const model = dialog().getByRole('group', { name: 'Medium', exact: true }).getByLabel('Model ID');
    await model.fill('conflicting-draft');
    const route = (route) => route.request().method() === 'PUT'
      ? route.fulfill({ status: 409, json: { error: 'Settings changed in another tab.' } }) : route.continue();
    await page.route('**/api/ai/config', route);
    await button('Save AI settings').click();
    await page.getByRole('alert').filter({ hasText: 'Settings changed in another tab.' }).waitFor();
    assert.equal(await model.inputValue(), 'conflicting-draft');
    await button('Close AI settings').click();
    assert.equal(await button('Save and close').isEnabled(), false);
    await button('Keep editing').click();
    await page.unroute('**/api/ai/config', route);
    await button('Reload saved settings (discard edits)').click();
    await model.waitFor();
    assert.equal(await model.inputValue(), 'changed-model');
  });

  await t.test('progress remains visible after closing settings and completed requests appear in history', async () => {
    await button('Try a request').click();
    await dialog().getByText('Optional instructions and context', { exact: true }).click();
    await dialog().getByLabel('System prompt', { exact: true }).fill('Improve the tone');
    await dialog().getByLabel('Context', { exact: true }).fill('A private original note');
    await dialog().getByLabel('Prompt', { exact: true }).fill('WAIT');
    await button('Send test request').click();
    await waitFor(() => held.length === 1);
    await page.getByRole('status').filter({ hasText: 'AI request in progress' }).waitFor();
    await button('Close AI settings').click();
    assert.equal(await page.getByRole('status').filter({ hasText: 'AI request in progress' }).isVisible(), true);
    finish(held[0]);
    await page.getByRole('status').filter({ hasText: 'AI request in progress' }).waitFor({ state: 'detached' });
    await open('AI request history');
    await page.locator('.ai-history-entry').first().click();
    await page.locator('.ai-audit-input').getByText(/A private original note/).waitFor();
    assert.ok((await page.locator('.ai-request-detail').innerText()).includes('An improved note.'));
    assert.equal((await dialog().innerText()).includes('browser-private-key'), false);
    await screenshot('desktop-history');
  });

  await t.test('structured text, provider errors and voice use the shared request flow', async () => {
    await button('Try a request').click();
    await dialog().getByLabel('Model level').selectOption('medium');
    await dialog().getByLabel('Prompt', { exact: true }).fill('Create a packing list');
    await dialog().getByLabel('Response format').selectOption('json');
    await button('Send test request').click();
    await page.getByRole('region', { name: 'AI response' }).getByText(/Pack/).waitFor();
    assert.equal(received.at(-1).model, 'changed-model');
    await button('View request in history').click();
    await page.locator('.ai-audit-input').getByText(/Create a packing list/).waitFor();
    await button('Try a request').click();
    await dialog().getByLabel('Prompt', { exact: true }).fill('FAIL');
    await button('Send test request').click();
    await page.getByRole('alert').filter({ hasText: 'HTTP 429' }).waitFor();
    await page.getByRole('status').filter({ hasText: 'AI request in progress' }).waitFor({ state: 'detached' });
    await dialog().getByLabel('Model level').selectOption('voice');
    await dialog().getByLabel('Audio file (up to 25 MiB)').setInputFiles({ name: 'thought.wav', mimeType: 'audio/wav', buffer: Buffer.from('audio') });
    await button('Send test request').click();
    await page.getByRole('region', { name: 'AI response' }).getByText('A voice note.', { exact: true }).waitFor();
  });

  await t.test('responsive layout, focus trapping and saved history survive reloads', async () => {
    await button('Models').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('.ai-save-footer').getBoundingClientRect().bottom <= innerHeight);
    const footer = await page.locator('.ai-save-footer').boundingBox();
    assert.ok(footer.y + footer.height <= 844, 'Save stays outside the scrolling model editor');
    await screenshot('mobile-models');
    assert.equal(await dialog().evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    await button('Close AI settings').focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await dialog().evaluate((element) => element.contains(document.activeElement)), true);
    await page.reload();
    await open('AI request history');
    await page.locator('.ai-history-entry').first().waitFor();
    assert.equal(await page.locator('.ai-history-entry').count(), 4);
    await page.locator('.ai-history-entry').first().click();
    await page.locator('.ai-audit-output').getByText(/A voice note/).waitFor();
    assert.equal(await page.locator('.ai-history-list-pane').isVisible(), false);
    await button('Back to requests').click();
    await page.setViewportSize({ width: 390, height: 470 });
    const lastEntry = page.locator('.ai-history-entry').last();
    await lastEntry.scrollIntoViewIfNeeded();
    const listScroll = await page.locator('.ai-body').evaluate((element) => element.scrollTop);
    assert.ok(listScroll > 0, 'Fixture exercises restoration of a scrolled request list');
    await lastEntry.click();
    await page.locator('.ai-request-detail h3').waitFor();
    await button('Back to requests').click();
    await page.waitForFunction((expected) => Math.abs(document.querySelector('.ai-body').scrollTop - expected) < 2, listScroll);
    assert.equal(await lastEntry.evaluate((element) => element === document.activeElement), true);
    await button('Try a request').click();
    await page.setViewportSize({ width: 390, height: 900 });
    await dialog().getByText('Optional instructions and context', { exact: true }).click();
    await dialog().getByLabel('Context', { exact: true }).focus();
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 470 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    try {
      await page.waitForFunction(() => {
        const field = document.activeElement.getBoundingClientRect();
        const body = document.querySelector('.ai-body').getBoundingClientRect();
        return field.top >= body.top && field.bottom <= body.bottom && body.bottom <= 470;
      });
    } finally {
      await page.evaluate(() => { delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize')); });
    }
    assert.equal(await dialog().evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    await screenshot('mobile-history');
    assert.deepEqual(await graph(), before, 'AI testing must not edit project content or history');
    assert.deepEqual(errors, []);
  });
});
