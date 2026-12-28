import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { waitFor } from './helpers/waitFor.mjs';

test('Lena asks before every web search and lists the pages found', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-web-ui-'));
  const searches = [];
  const chats = [];
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/search')) {
      searches.push(new URL(req.url, 'http://service').searchParams.get('q'));
      res.end(JSON.stringify({ web: { results: [{ title: 'Release notes', url: 'https://example.com/notes', description: 'Version 24 is current.' }] } }));
      return;
    }
    const { messages } = JSON.parse(Buffer.concat(chunks));
    chats.push(messages);
    const last = messages.at(-1).content;
    const data = !messages[0].content.includes('- web.search:') ? { message: 'I cannot look that up.' }
      : last.startsWith('Result of web.search') ? { message: last.includes('DECLINED') ? 'I did not look it up.' : 'Version 24, see [Release notes](https://example.com/notes).' }
        : { tool_calls: [{ name: 'web.search', arguments: { query: 'current node version' } }] };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(data) }, finish_reason: 'stop' }] }));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${provider.address().port}`;
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'), TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/',
    TURBO_AI_ALLOWED_ORIGINS: endpoint, TURBO_BRAVE_SEARCH_URL: `${endpoint}/search`, VITE_DEV: 'false', PORT: '0' });
  let browser, server;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => provider.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await createRequire(import.meta.url)('../server/index').startServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${server.address().port}`, viewport: { width: 1440, height: 900 } });
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'web-browser', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const { revision, configs } = await (await context.request.get('/turbo/api/ai/config', { headers })).json();
  assert.equal((await context.request.put('/turbo/api/ai/config', { headers, data: { expectedRevision: revision,
    configs: configs.map((item) => item.id === 'simple' ? { ...item, provider: 'openai-compatible', baseUrl: `${endpoint}/v1` } : item) } })).status(), 200);
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `web-${name}.png`), animations: 'disabled' });
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const panel = page.getByRole('complementary', { name: 'Lena project chat' });
  const input = panel.getByRole('textbox', { name: 'Message Lena' });
  const request = panel.getByRole('region', { name: 'Web search to allow' });
  const ask = async (text) => { await input.fill(text); await input.press('Enter'); };
  await page.goto('/turbo/');
  await button('Lena, AI chat').click();
  await ask('Which version?');
  await panel.getByText('I cannot look that up.').waitFor();

  // Adding a key turns it on without a reload.
  await button('Settings and account').click();
  await button('AI models').click();
  const dialog = page.getByRole('dialog', { name: 'AI models & requests' });
  await button('Edit Web search').click();
  await dialog.getByRole('button', { name: 'Edit Web search' }).getByText('Off', { exact: true }).waitFor();
  await dialog.getByLabel('API key', { exact: true }).fill('browser-search-key');
  await button('Save AI settings').click();
  await dialog.getByText('AI settings saved.', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Edit Web search' }).getByText('Ready', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('API key', { exact: true }).inputValue(), '');
  await screenshot('settings');
  await button('Close AI settings').click();

  await ask('Which version now?');
  await request.getByText('current node version', { exact: true }).waitFor();
  await screenshot('request');
  assert.equal(searches.length, 0, 'Nothing is sent before the user allows it');
  await request.getByRole('button', { name: 'Search', exact: true }).click();
  await panel.getByText('Searched the web once').click();
  assert.deepEqual(searches, ['current node version']);
  const listed = panel.locator('.lena-web-searches a');
  assert.deepEqual([await listed.innerText(), await listed.getAttribute('href'), await listed.getAttribute('rel')], ['Release notes', 'https://example.com/notes', 'noopener noreferrer']);
  assert.equal(await request.count(), 0);
  await screenshot('answer');

  await ask('And now?');
  await request.getByRole('button', { name: 'Don’t search' }).click();
  await panel.getByText('I did not look it up.').waitFor();
  // Stopping withdraws the request.
  const calls = chats.length;
  await ask('Once more?');
  await request.waitFor();
  await button('Stop Lena').click();
  await request.waitFor({ state: 'detached' });
  await panel.getByText('Stopped. Nothing was changed.').waitFor();
  assert.equal(await input.inputValue(), 'Once more?');
  await page.waitForTimeout(300);
  assert.deepEqual([searches.length, chats.length], [1, calls + 1]);

  await page.setViewportSize({ width: 320, height: 568 });
  await input.press('Enter');
  await request.waitFor();
  const box = await request.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 320);
  await screenshot('phone');
  await button('Stop Lena').click();
  await page.setViewportSize({ width: 1440, height: 900 });

  await button('Settings and account').click();
  await button('AI request history').click();
  await page.locator('.ai-history-entry', { hasText: 'Lena · web search' }).click();
  await page.getByText('Web search results are not kept in history.').waitFor();
  await page.locator('.ai-audit-input pre', { hasText: 'current node version' }).waitFor();
  await waitFor(async () => !(await (await context.request.get('/turbo/api/ai/requests', { headers })).json()).requests.some(({ status }) => status === 'pending'));
  assert.deepEqual(errors, []);
});
