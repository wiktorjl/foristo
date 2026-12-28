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

test('node AI prompts use graph context and generate notes safely', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-node-ai-'));
  const received = [];
  const held = [];
  const answer = (res, text) => res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    received.push(body);
    const prompt = body.messages.at(-1).content;
    res.setHeader('Content-Type', 'application/json');
    if (prompt === 'HOLD') { held.push(res); return; }
    if (prompt === 'FAIL') { res.writeHead(429); res.end('{"error":"Quota exceeded"}'); return; }
    if (prompt === 'BROKEN') {
      res.end(JSON.stringify({ choices: [{ message: { content: 'First half of the ans' }, finish_reason: 'error', error: { message: 'Provider disconnected' } }] })); return;
    }
    if (prompt === 'TRUNCATED') {
      res.end(JSON.stringify({ choices: [{ message: { content: 'Partial notes that must not be applied.' }, finish_reason: 'length' }] })); return;
    }
    if (prompt === 'What are the most popular methods to segment topics in a body of text?') {
      answer(res, '## Popular segmentation methods\n\n- Lexical chains\n- TextTiling\n- Embedding-based similarity');
    } else if (prompt === 'function calling small LLMs') {
      answer(res, '## Function calling with small LLMs\n\nFunction calling lets a model request a structured tool invocation. Small models can do this with constrained decoding and focused fine-tuning.');
    } else if (prompt === 'Topic segmentation') {
      answer(res, '## Topic segmentation\n\nTopic segmentation divides a body of text into coherent sections.');
    } else answer(res, 'A late response that must not be applied.');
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
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'node-ai-browser', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, headers, data });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'AI writing', rootLabel: 'Knowledge work' });
  await api('PUT', `/maps/${map.id}/nodes/${map.root_node_id}`, { description: 'Root context for organizing knowledge.' });
  const { node: parent } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Text analysis', description: 'Parent context about analyzing documents.', parentNodeId: map.root_node_id, x: 250, y: 0 });
  await api('POST', `/maps/${map.id}/nodes`, { label: 'Tokenization', description: 'Previous sibling splits text into tokens.', parentNodeId: parent.id, x: 550, y: -150 });
  const { node } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Topic segmentation', description: 'Existing notes.', parentNodeId: parent.id, x: 550, y: 0 });
  const { node: following } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Embeddings', description: 'Following sibling represents text as vectors.', parentNodeId: parent.id, x: 550, y: 150 });
  await api('POST', `/maps/${map.id}/edges`, { source_node_id: node.id, target_node_id: following.id, kind: 'cross_link', label: 'related' });
  const graph = () => api('GET', `/maps/${map.id}`);
  const savedNode = async () => (await graph()).nodes.find((item) => item.id === node.id);
  const savedDescription = (description) => waitFor(async () => (await savedNode()).description === description);
  await context.addInitScript((value) => {
    localStorage.setItem('turbo_auth_token', value);
  }, token);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/turbo/');
  await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
  const detail = page.locator('.detail-drawer');
  const wand = () => detail.getByRole('button', { name: 'Generate with AI', exact: true });
  const promptInput = () => detail.getByRole('textbox', { name: 'PROMPT', exact: true });
  const openPrompt = async () => {
    if (await wand().getAttribute('aria-expanded') !== 'true') await wand().click();
    await promptInput().waitFor();
    await page.waitForFunction(() => {
      const input = document.getElementById('node-ai-prompt');
      return input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length;
    });
  };
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `node-ai-${name}.png`), animations: 'disabled' });
  };

  await t.test('without a model the prompt says what is missing and leads to the settings', async () => {
    await openPrompt();
    await detail.getByText('AI needs a model before it can write.').waitFor();
    assert.equal(await detail.getByRole('button', { name: 'Generate', exact: true }).isDisabled(), true);
    await promptInput().press('Enter');
    assert.equal(received.length, 0);
    await screenshot('setup');
    await detail.getByRole('button', { name: 'Set up AI models', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'AI models & requests' });
    const model = settings.getByRole('group', { name: 'Simple · Easy', exact: true });
    await model.getByLabel('Provider', { exact: true }).selectOption('openai-compatible');
    await model.getByLabel('API base URL').fill(`${endpoint}/v1`);
    await model.getByLabel('API key', { exact: true }).fill('private-key');
    await settings.getByRole('button', { name: 'Save AI settings', exact: true }).click();
    await settings.getByText('AI settings saved.').waitFor();
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
    await detail.getByText('AI needs a model before it can write.').waitFor({ state: 'detached' });
    await detail.getByRole('button', { name: 'Close AI prompt', exact: true }).click();
  });

  await t.test('the selected node-name prompt generates contextual notes with Enter', async () => {
    await openPrompt();
    assert.equal(await promptInput().inputValue(), 'Topic segmentation');
    assert.equal(await wand().evaluate((element) => element.previousElementSibling?.getAttribute('aria-label')), 'Add voice note');
    assert.equal(await detail.getByTestId('detail-markdown-view').getByText('Existing notes.', { exact: true }).isVisible(), true, 'The existing description stays visible while editing with AI');
    await screenshot('selected-default');
    await promptInput().press('Enter');
    await detail.getByTestId('detail-markdown-view').getByText('Topic segmentation divides a body of text into coherent sections.', { exact: true }).waitFor();
    assert.equal(await promptInput().count(), 0);
    const generated = '## Topic segmentation\n\nTopic segmentation divides a body of text into coherent sections.';
    await savedDescription(generated);
    const request = received.at(-1);
    assert.deepEqual(request.messages.map(({ role }) => role), ['system', 'user']);
    assert.equal(request.messages[1].content, 'Topic segmentation');
    const system = request.messages[0].content;
    for (const text of ['Root context for organizing knowledge.', 'Parent context about analyzing documents.',
      'Previous sibling splits text into tokens.', 'Following sibling represents text as vectors.', 'Existing notes.',
      'Answer direct questions directly', 'function calling small LLMs']) assert.ok(system.includes(text), text);
    assert.equal(system.includes('related'), false, 'Cross-link labels do not replace hierarchy context');
    // Focus is on the AI button now, where Ctrl+Z must undo the rewrite.
    assert.equal(await wand().evaluate((element) => element === document.activeElement), true);
    await page.keyboard.press('Control+z');
    await savedDescription('Existing notes.');
    await page.keyboard.press('Control+Shift+z');
    await savedDescription(generated);
    await page.getByTestId('hud-undo-btn').click();
    await savedDescription('Existing notes.');
    await page.getByTestId('hud-redo-btn').click();
    await savedDescription(generated);
  });

  await t.test('typing replaces the selected default and direct questions and noun phrases get useful completions', async () => {
    await openPrompt();
    const question = 'What are the most popular methods to segment topics in a body of text?';
    await promptInput().fill(question);
    await promptInput().press('Enter');
    await detail.getByTestId('detail-markdown-view').getByText('Popular segmentation methods', { exact: true }).waitFor();
    assert.equal(received.at(-1).messages.at(-1).content, question);
    await savedDescription('## Popular segmentation methods\n\n- Lexical chains\n- TextTiling\n- Embedding-based similarity');

    await openPrompt();
    await promptInput().fill('function calling small LLMs');
    await promptInput().press('Enter');
    await detail.getByTestId('detail-markdown-view').getByText('Function calling with small LLMs', { exact: true }).waitFor();
    assert.equal(received.at(-1).messages.at(-1).content, 'function calling small LLMs');
    const generated = '## Function calling with small LLMs\n\nFunction calling lets a model request a structured tool invocation. Small models can do this with constrained decoding and focused fine-tuning.';
    await savedDescription(generated);
    assert.match((await savedNode()).description, /structured tool invocation/);
  });

  await t.test('provider failures preserve notes and only explicit retries send another request', async () => {
    const before = (await savedNode()).description;
    await openPrompt();
    await promptInput().fill('TRUNCATED');
    await promptInput().press('Enter');
    await detail.getByRole('alert').filter({ hasText: 'response was incomplete' }).waitFor();
    assert.equal((await savedNode()).description, before, 'Token-truncated output must not replace valid notes');
    await promptInput().fill('BROKEN');
    await promptInput().press('Enter');
    await detail.getByRole('alert').filter({ hasText: 'failed before it finished its answer' }).waitFor();
    assert.equal((await savedNode()).description, before, 'Half an answer must not replace valid notes');
    await promptInput().fill('FAIL');
    await promptInput().press('Enter');
    await detail.getByRole('alert').filter({ hasText: 'HTTP 429' }).waitFor();
    assert.equal((await savedNode()).description, before);
    assert.equal(await promptInput().isEnabled(), true);
    assert.equal(await promptInput().inputValue(), 'FAIL');
    const count = received.length;
    await promptInput().fill('Topic segmentation');
    await detail.getByRole('button', { name: 'Try again', exact: true }).click();
    await detail.getByTestId('detail-markdown-view').getByText('Topic segmentation divides a body of text into coherent sections.', { exact: true }).waitFor();
    assert.equal(received.length, count + 1);
    await savedDescription('## Topic segmentation\n\nTopic segmentation divides a body of text into coherent sections.');
  });

  await t.test('closing the prompt invalidates late responses and reopening restores the selected default', async () => {
    const before = (await savedNode()).description;
    await openPrompt();
    await promptInput().fill('HOLD');
    await promptInput().press('Enter');
    await waitFor(() => held.length === 1);
    await detail.getByRole('status').filter({ hasText: 'Generating notes' }).waitFor();
    await detail.getByRole('button', { name: 'Close AI prompt', exact: true }).click();
    await openPrompt();
    assert.equal(await promptInput().inputValue(), 'Topic segmentation');
    answer(held.shift(), 'A late response that must not be applied.');
    await page.waitForTimeout(150);
    assert.equal((await savedNode()).description, before);
    assert.equal(await promptInput().isVisible(), true);
    await detail.getByRole('button', { name: 'Close AI prompt', exact: true }).click();
    await promptInput().waitFor({ state: 'detached' });
  });

  await t.test('a note too long to send whole is refused without a request', async () => {
    const long = `${'A sentence of a long note. '.repeat(3000)}THE END`;
    await api('PUT', `/maps/${map.id}/nodes/${node.id}`, { description: long });
    await page.reload();
    await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await openPrompt();
    const count = received.length;
    await promptInput().fill('Fix the typos');
    await promptInput().press('Enter');
    await detail.getByRole('alert').filter({ hasText: 'too long for AI to rewrite as a whole, so nothing was sent or changed' }).waitFor();
    assert.equal(received.length, count);
    assert.equal((await savedNode()).description, long);
    await detail.getByRole('button', { name: 'Close AI prompt', exact: true }).click();
  });

  await t.test('the wand and prompt remain usable on a narrow touch-sized viewport', async () => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openPrompt();
    const dimensions = await detail.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth,
      toolbar: { width: element.querySelector('.detail-document-toolbar').clientWidth, scrollWidth: element.querySelector('.detail-document-toolbar').scrollWidth },
      header: { width: element.querySelector('.detail-drawer-header').clientWidth, scrollWidth: element.querySelector('.detail-drawer-header').scrollWidth },
      prompt: { width: element.querySelector('#detail-ai-generation').clientWidth, scrollWidth: element.querySelector('#detail-ai-generation').scrollWidth } }));
    assert.equal(dimensions.scrollWidth <= dimensions.width, true, JSON.stringify(dimensions));
    assert.equal(dimensions.prompt.scrollWidth <= dimensions.prompt.width, true, JSON.stringify(dimensions));
    const bounds = await promptInput().boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320);
    assert.ok(bounds.height >= 44);
    await screenshot('mobile-prompt');
    await detail.getByRole('button', { name: 'Close AI prompt', exact: true }).click();
  });

  const history = await api('GET', '/ai/requests');
  assert.ok(history.requests.some((entry) => entry.label === 'Generate notes: Topic segmentation' && entry.status === 'succeeded'));
  assert.deepEqual(errors, []);
});
