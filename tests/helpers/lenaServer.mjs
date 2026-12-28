import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { launchBrowser } from './browser.mjs';

// The app with a signed-in account and a provider that answer() speaks for. It
// gets the request's context with the tool results so far, and the question.
export async function startLena(t, answer) {
  const dir = mkdtempSync(join(tmpdir(), 'lena-chat-'));
  const inputs = [];
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { messages } = JSON.parse(Buffer.concat(chunks));
    const context = JSON.parse(messages[1].content.slice('Context:\n'.length));
    // The question is the last user message that carries no tool results.
    const isResult = message => message.content.startsWith('Result of ');
    const prompt = messages.findLast(message => message.role === 'user' && !isResult(message)).content;
    const results = messages.filter(isResult).flatMap(message => [...message.content.matchAll(/^Result of (\S+):\n(.+)$/gm)])
      .map(([, name, result]) => ({ name, ...JSON.parse(result) }));
    inputs.push({ context, results, systemPrompt: messages[0].content });
    const data = await answer({ ...context, results }, prompt);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(data) }, finish_reason: 'stop' }] }));
  });
  await new Promise(done => provider.listen(0, '127.0.0.1', done));
  const endpoint = 'http://127.0.0.1:' + provider.address().port;
  t.after(() => new Promise(done => provider.close(done)));
  Object.assign(process.env, { TURBO_DB_PATH: join(dir,'test.db'), TURBO_ASSET_DIR: join(dir,'assets'),
    TURBO_AI_ALLOWED_ORIGINS: endpoint, TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false', TURBO_BASE_PATH: '/turbo/' });
  const server = await createRequire(import.meta.url)('../../server/index.js').startServer();
  let browser;
  t.after(async () => {
    await browser?.close();
    await new Promise(done => server.close(done));
    rmSync(dir, { recursive: true, force: true });
  });
  browser = await launchBrowser();
  const context = await browser.newContext({ baseURL: 'http://localhost:' + server.address().port, viewport: { width: 1440, height: 900 } });
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'lena-test', password: 'lena-password' } })).json();
  const headers = { Authorization: 'Bearer ' + token };
  const configUrl = '/turbo/api/ai/config';
  const config = await (await context.request.get(configUrl, { headers })).json();
  const saved = await context.request.put(configUrl, { headers, data: { expectedRevision: config.revision,
    configs: config.configs.map(item => item.id === 'simple' ? { ...item, provider: 'openai-compatible', baseUrl: endpoint + '/v1' } : item) } });
  assert.equal(saved.status(), 200);
  const path = '/turbo/api/maps';
  await context.addInitScript(v => localStorage.setItem('turbo_auth_token', v), token);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const call = (name, args) => ({ tool_calls: [{ name, arguments: args }] });
  return { context, page, headers, path, inputs, errors, call };
}
