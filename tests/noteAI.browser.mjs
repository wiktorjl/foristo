import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNotesIn } from './helpers/noteViews.mjs';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

const PARAGRAPH = 'The quick brown fox jumps over the lazy dog near the quiet river bank.';
const HAIKU = 'Quick fox leaps the dog\nby the quiet river bank\nsoft water, swift paws';
const NOTE = `# Animals\n\nSome intro text.\n\n${PARAGRAPH}\n\nEnding line with a speling mistake.`;

test('AI in notes: @ai instruction lines and the AI chat edit the open note', { timeout: 120_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-note-ai-'));
  const received = [];
  const held = [];
  // A fake OpenAI-compatible provider. It answers from the last user message.
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    received.push(body);
    const last = body.messages.at(-1).content;
    const reply = (data) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(data) }, finish_reason: 'stop' }] }));
    };
    if (last.includes('@ai wait')) { held.push(res); return; }
    if (last.includes('haiku')) reply({ insert: '', edits: [{ find: PARAGRAPH, replace: HAIKU }], summary: 'Haiku' });
    else if (last.includes('all caps')) reply({ insert: '', edits: [{ find: 'Some intro text.', replace: 'SOME INTRO TEXT.' }] });
    else if (last.includes('explain')) reply({ insert: '> It means the fox is quick.', edits: [], summary: 'Explained' });
    else if (last.includes('@ai invent')) reply({ insert: '', edits: [{ find: 'Text that is not there', replace: 'x' }] });
    else if (last.startsWith('Fix spelling')) reply({ reply: 'Fixed one typo.', edits: [{ find: 'speling', replace: 'spelling' }] });
    else reply({ reply: 'The note is about **animals**.', edits: [] });
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${provider.address().port}`;
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'assets'), TURBO_SEED_DEMO: '0',
    TURBO_AI_ALLOWED_ORIGINS: endpoint, PORT: '0', VITE_DEV: 'false' });
  let server, browser;
  t.after(async () => {
    await browser?.close();
    held.forEach((res) => res.destroy());
    if (server) await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => provider.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 950 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'ai-writer', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const { revision, configs } = await (await context.request.get('/api/ai/config', { headers })).json();
  const saved = await context.request.put('/api/ai/config', { headers, data: { expectedRevision: revision,
    configs: configs.map(({ id, model }) => ({ id, model, provider: 'openai-compatible', baseUrl: `${endpoint}/v1` })) } });
  assert.equal(saved.status(), 200);
  const [{ id: mapId }] = (await (await context.request.get('/api/maps?view=metadata', { headers })).json()).maps;
  const graph = async () => (await context.request.get(`/api/maps/${mapId}`, { headers })).json();
  const { node: note } = await (await context.request.post(`/api/maps/${mapId}/nodes`, { headers,
    data: { label: 'Animals', description: NOTE, parentNodeId: (await graph()).map.root_node_id } })).json();
  const savedText = async () => (await graph()).nodes.find((node) => node.id === note.id).description;

  await openNotesIn(context, { newNoteView: 'live', noteView: 'live' });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const editor = page.locator('.cm-content');
  // CodeMirror's view, as EditorView.findFromDOM finds it.
  const docText = () => page.evaluate(() => document.querySelector('.cm-content').cmTile.root.view.state.doc.toString());
  const waitDoc = (predicate, arg = null) => page.waitForFunction(predicate, arg, { timeout: 8_000 });
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `note-ai-${name}.png`), animations: 'disabled' });
  };
  // Types a new line at the end of the note.
  const typeLine = async (line) => {
    await editor.click();
    await page.keyboard.press('Control+End');
    // Enter at the end of an @ai line would run it; Shift+Enter always starts a line.
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type(line);
  };

  await page.goto('/');
  await button('Notes view').click();
  await page.locator('.notes-tree-row.note', { hasText: 'Animals' }).click();
  await editor.waitFor();

  await t.test('the AI chat stays a single toolbar button until opened', async () => {
    assert.equal(await page.locator('.notes-ai-panel').count(), 0);
    assert.equal(await button('AI assistant').getAttribute('aria-pressed'), 'false');
  });

  await t.test('an @ai line above a paragraph rewrites it in place, as one undoable change', async () => {
    await editor.click();
    await page.keyboard.press('Control+Home');
    for (let index = 0; index < 2; index += 1) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('@ai rewrite the following paragraph as a haiku');
    const line = page.locator('.cm-line.cm-ai-command');
    await line.waitFor();
    assert.equal(await line.locator('.cm-ai-mark').textContent(), '@ai');
    assert.equal(await line.getByRole('button', { name: /Run AI instruction/ }).count(), 1);
    await screenshot('command');
    await page.keyboard.press('Enter');
    await waitDoc((haiku) => document.querySelector('.cm-content').cmTile.root.view.state.doc.toString().includes(haiku.split('\n')[0]), HAIKU);
    const after = await docText();
    assert.ok(after.includes(HAIKU), 'The paragraph became the haiku');
    assert.ok(!after.includes('@ai'), 'The instruction line is gone');
    assert.ok(!after.includes(PARAGRAPH));
    assert.equal(after, NOTE.replace(PARAGRAPH, HAIKU), 'Nothing else changed');
    assert.ok(await page.locator('.cm-ai-flash').count() > 0, 'The new text is highlighted for a moment');
    const sent = received.at(-1);
    assert.equal(sent.response_format.type, 'json_object');
    assert.ok(sent.messages.some((message) => message.content.includes(PARAGRAPH)), 'The note went with the instruction');
    for (let wait = 0; wait < 50 && (await savedText()) !== after; wait += 1) await page.waitForTimeout(100);
    assert.equal(await savedText(), after, 'The change saves like typing');

    await page.keyboard.press('Control+z');
    const undone = await docText();
    assert.ok(undone.includes(PARAGRAPH) && undone.includes('@ai rewrite the following paragraph as a haiku'), 'Undo brings back the paragraph and the instruction');
    await page.keyboard.press('Control+y');
    assert.equal(await docText(), after);
  });

  await t.test('an @ai answer replaces its line; failures stay on the line with Retry', async () => {
    await typeLine('@ai explain what the poem means');
    await page.keyboard.press('Enter');
    await waitDoc(() => document.querySelector('.cm-content').cmTile.root.view.state.doc.toString().includes('It means the fox'));
    assert.ok((await docText()).endsWith('\n> It means the fox is quick.'));

    await typeLine('@ai invent something');
    await page.keyboard.press('Enter');
    const alert = page.locator('.cm-ai-command .cm-ai-error');
    await alert.waitFor();
    assert.match(await alert.textContent(), /not in the note/);
    assert.ok((await docText()).includes('@ai invent something'), 'Nothing changed');
    await page.locator('.cm-ai-command').getByRole('button', { name: 'Dismiss' }).click();
    await page.locator('.cm-ai-error').waitFor({ state: 'detached' });

    // A running instruction shows its progress and can be cancelled.
    await typeLine('@ai wait for it');
    await page.keyboard.press('Enter');
    await page.locator('.cm-ai-command.cm-ai-running .cm-ai-status', { hasText: 'Working…' }).waitFor();
    await screenshot('running');
    await page.locator('.cm-ai-command').getByRole('button', { name: 'Cancel AI instruction' }).click();
    await page.locator('.cm-ai-running').waitFor({ state: 'detached' });
    // Enter elsewhere than the end of the line still splits it.
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    const before = await docText();
    const requests = received.length;
    await page.keyboard.press('Enter');
    assert.ok((await docText()).split('\n').length > before.split('\n').length, 'The line was split');
    assert.equal(received.length, requests, 'Nothing was sent');
    await page.keyboard.press('Control+z');
    // Clear the instruction lines for the chat test.
    await page.evaluate(() => {
      const { view } = document.querySelector('.cm-content').cmTile.root;
      const doc = view.state.doc.toString();
      const kept = doc.split('\n').filter((line) => !line.startsWith('@ai')).join('\n');
      view.dispatch({ changes: { from: 0, to: doc.length, insert: kept } });
    });
  });

  await t.test('an @ai instruction typed after text on a line edits that text; @ai in code is left alone', async () => {
    await editor.click();
    await page.keyboard.press('Control+Home');
    for (let index = 0; index < 2; index += 1) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.type(' @ai make this line all caps');
    const line = page.locator('.cm-line.cm-ai-inline');
    await line.waitFor();
    assert.equal(await line.locator('.cm-ai-instruction').textContent(), '@ai make this line all caps', 'Only the instruction is tinted');
    await page.keyboard.press('Enter');
    await waitDoc(() => document.querySelector('.cm-content').cmTile.root.view.state.doc.toString().includes('SOME INTRO TEXT.'));
    assert.match(await docText(), /\nSOME INTRO TEXT\.\n/, 'The line keeps its text, edited, and loses the instruction');

    await page.evaluate(() => {
      const { view } = document.querySelector('.cm-content').cmTile.root;
      view.dispatch({ changes: { from: view.state.doc.length, insert: '\n\n```\n@ai not an instruction\n```\n\nUse `@ai explain` inline.' } });
    });
    await page.locator('.cm-line', { hasText: '@ai not an instruction' }).waitFor();
    assert.equal(await page.locator('.cm-ai-line').count(), 0, 'Code is never an instruction');
  });

  await t.test('the AI chat answers questions and edits the note, with Undo', async () => {
    await button('AI assistant').click();
    const panel = page.getByRole('complementary', { name: 'AI assistant' });
    await panel.waitFor();
    assert.equal(await button('AI assistant').getAttribute('aria-pressed'), 'true');
    const box = await panel.boundingBox();
    assert.ok(box.width <= 360, `The panel is narrow (${box.width}px)`);
    const input = panel.getByRole('textbox', { name: 'Message AI' });
    assert.equal(await input.evaluate((element) => element === document.activeElement), true, 'The composer is ready for typing');

    await input.fill('What is this note about?');
    await page.keyboard.press('Enter');
    await panel.locator('.notes-ai-message.assistant', { hasText: 'The note is about animals.' }).waitFor();
    assert.equal(await panel.locator('.notes-ai-edit').count(), 0, 'A question changes nothing');

    const before = await docText();
    await input.fill('Fix spelling please');
    await page.keyboard.press('Enter');
    const chip = panel.locator('.notes-ai-edit', { hasText: 'Edited the note · 1 change' });
    await chip.waitFor();
    assert.equal(await docText(), before.replace('speling', 'spelling'));
    const lastRequest = received.at(-1);
    assert.deepEqual(lastRequest.messages.filter((message) => message.role !== 'system').map((message) => message.role),
      ['user', 'user', 'assistant', 'user'], 'The conversation goes with each message, after the note');
    await screenshot('chat');
    await chip.getByRole('button', { name: 'Undo' }).click();
    await panel.locator('.notes-ai-edit', { hasText: 'Change undone' }).waitFor();
    assert.equal(await docText(), before);

    // Closed, it is one button again; reopened, the conversation is still there.
    await panel.getByRole('button', { name: 'Close AI assistant' }).click();
    await panel.waitFor({ state: 'detached' });
    await button('AI assistant').click();
    await panel.locator('.notes-ai-message.user', { hasText: 'Fix spelling please' }).waitFor();
  });

  await t.test('chat edits stay with the original selection while typing elsewhere', async () => {
    const pending = Promise.withResolvers();
    const url = '**/api/ai/requests';
    await page.route(url, async (route) => {
      await pending.promise;
      const data = { reply: 'Done', edits: [{ find: 'cat', replace: 'kitten' }] };
      await route.fulfill({ json: { text: JSON.stringify(data), data } });
    });
    try {
      await editor.evaluate((element) => {
        const view = element.cmTile.root.view;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'First dog\nSecond cat' },
          selection: { anchor: 17, head: 20 } });
      });
      const sent = page.waitForRequest(url);
      await page.getByLabel('Message AI').fill('Rewrite the selected word');
      await button('Send').click();
      assert.match((await sent).postDataJSON().prompt, /<<<SELECTION\ncat\nSELECTION>>>/);
      await editor.evaluate((element) => {
        const view = element.cmTile.root.view;
        view.dispatch({ changes: { from: 6, to: 9, insert: 'new cat' }, selection: { anchor: 13 } });
      });
      pending.resolve();
      await waitDoc(() => document.querySelector('.cm-content').cmTile.root.view.state.doc.toString() === 'First new cat\nSecond kitten');
    } finally {
      pending.resolve();
      await page.unroute(url);
    }
  });

  await t.test('Stop ends the request and does not send the next draft', async () => {
    const url = '**/api/ai/requests';
    let requests = 0;
    await page.route(url, () => { requests++; });
    const input = page.getByRole('textbox', { name: 'Message AI' });
    await input.fill('First question');
    await input.press('Enter');
    await button('Stop').waitFor();
    await input.fill('Not sent yet');
    await button('Stop').click();
    await button('Send').waitFor();
    await page.waitForTimeout(200);
    assert.equal(requests, 1);
    assert.equal(await input.inputValue(), 'Not sent yet');
    await input.fill('');
    await page.unroute(url);
  });

  await t.test('AI says when it read only part of a long note', async () => {
    await editor.evaluate((element) => {
      const { view } = element.cmTile.root;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: `Start. speling\n${'Filler line.\n'.repeat(8000)}End.` }, selection: { anchor: 0 } });
    });
    const panel = page.getByRole('complementary', { name: 'AI assistant' });
    await panel.getByRole('textbox', { name: 'Message AI' }).fill('What is this note about?');
    await page.keyboard.press('Enter');
    await panel.locator('.notes-ai-message.assistant').last().getByText('AI read only the part around your cursor or selection').waitFor();
    await typeLine('@ai explain what the poem means');
    await page.keyboard.press('Enter');
    await page.getByRole('status').filter({ hasText: 'AI read only the part around your instruction' }).waitFor();
    await button('Dismiss').click();
    await page.getByText('AI read only the part around your instruction').waitFor({ state: 'detached' });
  });

  await t.test('without a model, an @ai instruction leads to the settings', async () => {
    const latest = await (await context.request.get('/api/ai/config', { headers })).json();
    await context.request.put('/api/ai/config', { headers, data: { expectedRevision: latest.revision,
      configs: latest.configs.map(({ id, model }) => ({ id, model, provider: 'openai-compatible', baseUrl: '' })) } });
    await typeLine('@ai explain it again');
    await page.keyboard.press('Enter');
    await page.locator('.cm-ai-action .cm-ai-error', { hasText: 'AI is not set up yet' }).waitFor();
    await page.locator('.note-banner').getByRole('button', { name: 'Set up AI models' }).click();
    const settings = page.getByRole('dialog', { name: 'AI models & requests' });
    await settings.waitFor();
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
  });

  await t.test('on a phone the chat covers the note and closes again', async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    const panel = page.getByRole('complementary', { name: 'AI assistant' });
    const box = await panel.boundingBox();
    assert.ok(box.width >= 380, 'The panel takes the screen width');
    await button('Close AI assistant').focus();
    await page.keyboard.press('Shift+Tab');
    assert.ok(await panel.evaluate((element) => element.contains(document.activeElement)));
    await screenshot('phone');
    await panel.getByRole('textbox', { name: 'Message AI' }).click();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
  });

  assert.deepEqual(errors, []);
});
