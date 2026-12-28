import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolResultText, withoutWebResults } from '../shared/ai.mjs';
import { startApi } from './helpers/apiServer.mjs';
import { waitFor } from './helpers/waitFor.mjs';

test('history text loses web results and nothing else', () => {
  const found = JSON.stringify({ ok: true, data: { items: [{ summary: 'secret\u2028page\nline' }] } });
  const text = [toolResultText('nodes.search', '{"a":1}'), toolResultText('web.search', found), toolResultText('web.search', found), 'Replies left: 3.'].join('\n\n');
  const kept = withoutWebResults(text);
  assert.doesNotMatch(kept, /secret|page|line/);
  assert.equal(kept.match(/not kept in history/g).length, 2);
  assert.match(kept, /^Result of nodes\.search:\n\{"a":1\}\n\n/);
  assert.match(kept, /Replies left: 3\.$/);
  assert.equal(withoutWebResults('Result of webXsearch:\nkept'), 'Result of webXsearch:\nkept');
});

test('web search', { timeout: 60_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-web-search-'));
  const received = [];
  let answer;
  const service = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ method: req.method, url: new URL(req.url, 'http://service'), key: req.headers['x-subscription-token'], auth: req.headers.authorization, body: Buffer.concat(chunks).toString() });
    answer(res);
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${service.address().port}`;
  let server;
  t.after(async () => {
    service.closeAllConnections();
    await server?.close();
    await new Promise((resolve) => service.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'), TURBO_SEED_DEMO: '0',
    TURBO_BASE_PATH: '/', TURBO_AI_ALLOWED_ORIGINS: origin, TURBO_AI_TIMEOUT_MS: '500', TURBO_BRAVE_SEARCH_URL: `${origin}/search` });
  server = await startApi();
  let token;
  const request = async (method, path, body, status = 200, auth = token, signal = undefined) => {
    const reply = await fetch(`${server.origin}/api${path}`, { method, signal, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) } });
    const data = await reply.json();
    assert.equal(reply.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
    return data;
  };
  const signup = async (username) => (await request('POST', '/auth/signup', { username, password: 'test-password' }, 201, '')).token;
  token = await signup('searcher');
  const other = await signup('someone-else');
  const save = async (patch) => {
    const { revision, configs } = await request('GET', '/ai/config');
    return request('PUT', '/ai/config', { expectedRevision: revision, configs, ...patch });
  };
  const search = (query, status) => request('POST', '/ai/web-search', { query }, status);
  const latest = async () => {
    const { requests: [{ id }] } = await request('GET', '/ai/requests');
    return (await request('GET', `/ai/requests/${id}`)).request;
  };
  const json = (data, status = 200) => (res) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };

  await t.test('is off until the account has a key, which never leaves the server', async () => {
    await request('POST', '/ai/web-search', { query: 'x' }, 401, '');
    assert.deepEqual((await request('GET', '/ai/config')).webSearch, { hasApiKey: false, ready: false });
    assert.equal((await search('anything', 400)).code, 'AI_SETUP');
    assert.equal(received.length, 0);
    const saved = await save({ webSearch: { apiKey: 'brave-private-key-123' } });
    assert.deepEqual(saved.webSearch, { hasApiKey: true, ready: true });
    assert.equal(saved.configs.length, 4);
    assert.doesNotMatch(JSON.stringify(saved), /brave-private/);
    assert.doesNotMatch(server.db.prepare('SELECT configs FROM ai_settings').get().configs, /brave-private/);
    assert.equal((await save({})).webSearch.ready, true, 'Saving models keeps the search key');
    await request('PUT', '/ai/config', { expectedRevision: saved.revision + 1, configs: saved.configs, webSearch: { apiKey: 'has space' } }, 400);
    assert.equal((await request('GET', '/ai/config', undefined, 200, other)).webSearch.ready, false);
    await request('POST', '/ai/web-search', { query: 'x' }, 400, other);
    assert.equal(received.length, 0);
  });

  await t.test('sends exactly the query and returns clean results', async () => {
    answer = json({ web: { results: [
      { title: 'Node <strong>24</strong>', url: 'https://example.com/node', description: 'If a < b\n then <b>LTS</b>.', page_age: '2026-10-01T00:00:00' },
      { title: 'Script', url: 'javascript:alert(1)', description: 'x' }, { title: 'No address' }, null,
      { title: '', url: 'http://example.org/', description: `${'x'.repeat(599)}😀` }] } });
    const { results } = await search('node & "24" release');
    assert.deepEqual(results[0], { title: 'Node 24', url: 'https://example.com/node', summary: 'If a < b then LTS.', date: '2026-10-01T00:00:00' });
    assert.deepEqual(results.map(({ url }) => url), ['https://example.com/node', 'http://example.org/']);
    assert.equal(results[1].title, 'http://example.org/');
    assert.ok(results[1].summary.isWellFormed());
    const sent = received.at(-1);
    assert.deepEqual([sent.method, sent.key, sent.auth, sent.body], ['GET', 'brave-private-key-123', undefined, '']);
    assert.deepEqual(Object.fromEntries(sent.url.searchParams), { q: 'node & "24" release', count: '10', text_decorations: 'false' });
    const entry = await latest();
    assert.deepEqual([entry.type, entry.status, entry.request, entry.response], ['search', 'succeeded', { query: 'node & "24" release' }, null]);
    assert.doesNotMatch(JSON.stringify(entry), /LTS|brave-private/);
    answer = json({ type: 'search' });
    assert.deepEqual((await search('nothing')).results, []);
  });

  await t.test('refuses unusable queries and explains failures', async () => {
    const calls = received.length;
    for (const query of [undefined, '', '  ', 5, 'x'.repeat(401), 'w '.repeat(51)]) await search(query, 400);
    assert.equal(received.length, calls);
    for (const [status, message] of [[422, /did not accept the search key/], [429, /quota/], [500, /HTTP 500/]]) {
      answer = json({ error: { detail: 'brave-private-key-123' } }, status);
      const failed = await search('fails', 502);
      assert.match(failed.error, message);
      assert.doesNotMatch(JSON.stringify([failed, await latest()]), /brave-private/);
      assert.equal((await latest()).status, 'failed');
    }
    answer = (res) => res.end('<html>');
    assert.match((await search('fails', 502)).error, /could not be read/);
    answer = () => {};
    assert.match((await search('slow', 504)).error, /too long/);
    assert.equal((await latest()).status, 'timed_out');
    const controller = new AbortController();
    const before = received.length;
    const stopped = assert.rejects(request('POST', '/ai/web-search', { query: 'stop' }, 200, token, controller.signal), { name: 'AbortError' });
    await waitFor(() => received.length === before + 1);
    controller.abort();
    await stopped;
    await waitFor(async () => (await latest()).status === 'cancelled');
  });

  await t.test('results are left out of the history of the AI requests that contain them', async () => {
    const { configs } = await request('GET', '/ai/config');
    await save({ configs: configs.map((item) => item.id === 'simple' ? { ...item, provider: 'openai-compatible', baseUrl: `${origin}/v1` } : item) });
    answer = json({ choices: [{ message: { content: 'Done.' }, finish_reason: 'stop' }] });
    const content = `${toolResultText('web.search', '{"items":["found text"]}')}\n\nReplies left: 8.`;
    await request('POST', '/ai/requests', { type: 'llm', level: 'simple', prompt: 'go', messages: [{ role: 'user', content }] });
    assert.match(received.at(-1).body, /found text/, 'The model gets the results');
    const entry = await latest();
    assert.doesNotMatch(JSON.stringify(entry), /found text/);
    assert.match(entry.request.messages[0].content, /not kept in history\]\n\nReplies left: 8\.$/);
  });

  await t.test('searches are limited per minute, and the key can be removed', async () => {
    answer = json({});
    let status;
    for (let i = 0; i < 21 && status !== 429; i++) {
      status = (await fetch(`${server.origin}/api/ai/web-search`, { method: 'POST', body: '{"query":"again"}',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } })).status;
    }
    assert.equal(status, 429);
    assert.deepEqual((await save({ webSearch: { apiKey: '' } })).webSearch, { hasApiKey: false, ready: false });
  });
});
