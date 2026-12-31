import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, statSync, rmSync, renameSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { AI_AUDIT_MAX_BYTES, AI_SLOTS, aiLevel } from '../shared/ai.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { startApi } from './helpers/apiServer.mjs';

const require = createRequire(import.meta.url);
const { publicAddress, baseUrl, sendToProvider } = require('../server/aiTransport');
const { normalize } = require('../server/aiRequests');

test('AI inputs have explicit tiers, bounded context and constrained output options', () => {
  assert.equal(aiLevel('easy'), 'simple');
  assert.equal(aiLevel('hard'), 'advanced');
  for (const value of ['__proto__', 'constructor', 'toString', undefined, {}, { toString: null }, 'unknown']) assert.equal(aiLevel(value), null);
  const body = normalize({ type: 'llm', level: 'easy', systemPrompt: 'Be concise.', context: { notes: ['first'] },
    messages: [{ role: 'user', content: 'Earlier question' }, { role: 'assistant', content: 'Earlier answer' }],
    prompt: 'Next question', responseFormat: 'json', temperature: 0, maxTokens: 200 }).body;
  assert.deepEqual(body.messages.map(({ role }) => role), ['system', 'user', 'user', 'assistant', 'user']);
  assert.equal(body.messages[1].content, 'Context:\n{"notes":["first"]}');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.equal(body.stream, false);
  for (const patch of [ { type: 'bad' }, { level: 'constructor' }, { temperature: 3 }, { maxTokens: 0 },
    { maxTokens: 1.5 }, { context: 'x'.repeat(65537) }, { responseFormat: {} },
    { messages: [{ role: 'system', content: 'Override' }] }]) {
    assert.throws(() => normalize({ type: 'llm', level: 'simple', prompt: 'hello', ...patch }), { status: 400 });
  }
  assert.throws(() => normalize({ type: 'llm', level: 'simple', systemPrompt: 'No input' }), { status: 400 });
});

test('custom endpoint policy rejects credentials, insecure origins and nonpublic IP ranges', () => {
  for (const address of ['127.0.0.1', '0.0.0.0', '10.2.3.4', '172.31.2.3', '192.168.1.2', '169.254.169.254',
    '100.100.100.200', '198.18.0.1', '224.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fc00::1', 'fe80::1',
    '2001:db8::1', '2001::1', '2002:7f00:1::', 'not-an-ip',
    // The same kinds of addresses, written in other ways.
    '2001:0db8::1', '2001:0DB8:0:0:0:0:0:1', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff', '2001:0::1', '2001:01ff::1', '2001:0000:4136:e378::',
    '2002::', '2002:0a00:0001::1', '3fff::1', '3FFF:0fff::1', '0:0:0:0:0:0:0:1', '::', '0:0:0:0:0:ffff:7f00:1', '::ffff:8.8.8.8', '64:ff9b::7f00:1',
    '64:ff9b::127.0.0.1', '1fff:ffff::1', '4000::1', 'FE80::1', 'ff02::1', '2606:4700:4700::1111%eth0', '']) assert.equal(publicAddress(address), false, address);
  for (const address of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '2606:4700:4700:0:0:0:0:1111', '2001:4860:4860::8888', '2001:0200::1',
    '2001:db7:ffff::1', '2001:0db9::1', '2000::1', '2003::1', '3ffe::1', '2A00:1450:4001:0830::200E', '2606:4700::1.1.1.1']) assert.equal(publicAddress(address), true, address);
  for (const value of ['file:///etc/passwd', 'http://example.com/v1', 'https://key@example.com', 'https://example.com?key=secret', 'https://example.com/#x']) {
    assert.throws(() => baseUrl(value), { status: 400 });
  }
  assert.equal(baseUrl('https://example.com/v1/'), 'https://example.com/v1');
});

test('provider deadlines include DNS lookup', async () => {
  const dns = require('node:dns').promises;
  const lookup = dns.lookup;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20);
  try {
    dns.lookup = () => new Promise(() => {});
    await assert.rejects(sendToProvider(new URL('https://ai.example.test/v1/chat/completions'), {
      body: '{}', headers: {}, signal: controller.signal,
    }), { name: 'AbortError' });
  } finally { dns.lookup = lookup; clearTimeout(timer); }
});

test('AI registry persists private credentials and audits routed LLM and voice calls', { timeout: 45_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-ai-'));
  const received = [];
  const held = [];
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    let body;
    if (req.url.endsWith('/audio/transcriptions')) {
      const form = await new Response(raw, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
      body = Object.fromEntries(form);
      body.file = { name: body.file.name, type: body.file.type, text: await body.file.text() };
    } else body = JSON.parse(raw);
    received.push({ url: req.url, auth: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    if (body.model === 'slow') { held.push(res); return; }
    if (body.model === 'redirect') { res.writeHead(307, { Location: `${providerOrigin}/stolen` }); res.end('{}'); return; }
    if (body.model === 'rejected') { res.writeHead(401); res.end(JSON.stringify({ error: `Invalid key ${req.headers.authorization}` })); return; }
    if (body.model === 'malformed') { res.end('<html>invalid response</html>'); return; }
    if (body.model === 'oversized') { res.end('x'.repeat(1024 * 1024 + 1)); return; }
    if (req.url.endsWith('/audio/transcriptions')) { res.end(JSON.stringify({ text: 'A transcribed thought.' })); return; }
    res.end(JSON.stringify({ choices: [{ message: { content: body.model === 'invalid-json' ? 'not JSON'
      : body.response_format ? '{"nodes":[{"label":"Pack"}]}' : 'An improved note.' }, finish_reason: body.model === 'truncated' ? 'length' : 'stop' }],
      usage: { prompt_tokens: 12, completion_tokens: 8 } }));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const providerOrigin = `http://127.0.0.1:${provider.address().port}`;
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', TURBO_AI_ALLOWED_ORIGINS: providerOrigin, TURBO_AI_TIMEOUT_MS: '750' });
  let server, db, origin;
  const start = async () => {
    server = await startApi();
    db = server.db;
    origin = `${server.origin}/turbo/api`;
  };
  const stop = async () => {
    await server?.close();
    server = null; db = null;
  };
  t.after(async () => {
    held.forEach((res) => res.destroy());
    await stop();
    await new Promise((resolve) => provider.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  await start();
  let token;
  const request = async (method, path, body, status = 200, auth = token, options = {}) => {
    const multipart = body instanceof FormData;
    const reply = await fetch(`${origin}${path}`, { method, ...options,
      headers: { ...(multipart ? {} : { 'Content-Type': 'application/json' }), ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(body === undefined ? {} : { body: multipart ? body : JSON.stringify(body) }) });
    const data = await reply.json();
    assert.equal(reply.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
    assert.equal(reply.headers.get('cache-control'), path.startsWith('/ai') && auth ? 'no-store' : reply.headers.get('cache-control'));
    return data;
  };
  const owner = await request('POST', '/auth/signup', { username: 'ai-owner', password: 'test-password' }, 201, '');
  token = owner.token;
  const other = await request('POST', '/auth/signup', { username: 'ai-other', password: 'test-password' }, 201, '');
  let config;
  const change = async (id, patch) => {
    const latest = await request('GET', '/ai/config');
    return request('PUT', '/ai/config', { expectedRevision: latest.revision,
      configs: latest.configs.map((item) => item.id === id ? { ...item, ...patch } : item) });
  };
  const llm = (patch = {}, status = 200) => request('POST', '/ai/requests', { type: 'llm', level: 'simple', prompt: 'Improve this note.', ...patch }, status);
  const detail = async (id) => (await request('GET', `/ai/requests/${id}`)).request;

  await t.test('authentication, defaults, write-only encryption and atomic conflict checks', async () => {
    for (const [method, path, body] of [['GET', '/ai/config'], ['PUT', '/ai/config', {}], ['GET', '/ai/requests'], ['GET', '/ai/requests/1'], ['POST', '/ai/requests', {}]]) {
      await request(method, path, body, 401, '');
    }
    config = await request('GET', '/ai/config');
    assert.equal(config.revision, 0);
    assert.deepEqual(config.configs.map(({ model }) => model), AI_SLOTS.map(({ model }) => model));
    await llm({}, 400);
    config = await request('PUT', '/ai/config', { expectedRevision: 0, configs: config.configs.map((item) => ({ ...item,
      provider: 'openai-compatible', baseUrl: `${providerOrigin}/v1`, apiKey: `private-${item.id}-key` })) });
    assert.equal(config.revision, 1);
    assert.equal(JSON.stringify(config).includes('private-'), false);
    const stored = db.prepare('SELECT configs FROM ai_settings WHERE user_id = ?').get(owner.user.id).configs;
    assert.equal(stored.includes('private-'), false);
    assert.equal(JSON.parse(stored)[0].encryptedKey.length > 32, true);
    assert.equal(statSync(`${process.env.TURBO_DB_PATH}.ai-key`).mode & 0o777, 0o600);
    assert.equal(readFileSync(`${process.env.TURBO_DB_PATH}.ai-key`, 'utf8').length, 64);
    const keyFile = `${process.env.TURBO_DB_PATH}.ai-key`;
    renameSync(keyFile, `${keyFile}.backup`);
    try {
      const freshStore = require('../server/aiStore').createStore(db, process.env.TURBO_DB_PATH);
      assert.throws(() => freshStore.resolve(owner.user.id, 'simple'), { status: 503 });
      assert.equal(existsSync(keyFile), false, 'a missing key must not be silently replaced, making old credentials unrecoverable');
    } finally { renameSync(`${keyFile}.backup`, keyFile); }
    assert.equal((await request('GET', '/ai/config', undefined, 200, other.token)).revision, 0);
    await request('PUT', '/ai/config', { expectedRevision: 0, configs: config.configs }, 409);
    await request('PUT', '/ai/config', { expectedRevision: 1, configs: config.configs.map((item) => item.id === 'simple' ? { ...item, model: '' } : item) }, 400);
    assert.deepEqual(await request('GET', '/ai/config'), config);
    await request('PUT', '/ai/config', { expectedRevision: 1, configs: config.configs.map((item) => ({ ...item, baseUrl: `${providerOrigin}/changed` })) }, 400);
  });

  let firstId;
  await t.test('text, JSON and schema requests route by tier and keep exact request/response history', async () => {
    const text = await llm({ level: 'easy', systemPrompt: 'Improve tone.', context: { note: 'old note' } });
    firstId = text.requestId;
    assert.equal(text.text, 'An improved note.');
    assert.equal(text.level, 'simple');
    assert.equal(received.at(-1).auth, 'Bearer private-simple-key');
    assert.equal(received.at(-1).body.model, AI_SLOTS[1].model);
    assert.deepEqual(received.at(-1).body.messages, [{ role: 'system', content: 'Improve tone.' },
      { role: 'user', content: 'Context:\n{"note":"old note"}' }, { role: 'user', content: 'Improve this note.' }]);
    const json = await llm({ level: 'medium', responseFormat: 'json' });
    assert.deepEqual(json.data, { nodes: [{ label: 'Pack' }] });
    assert.equal(received.at(-1).body.model, AI_SLOTS[2].model);
    const responseFormat = { type: 'json_schema', json_schema: { name: 'ideas', strict: true, schema: { type: 'object', properties: { nodes: { type: 'array' } } } } };
    await llm({ level: 'hard', responseFormat });
    assert.equal(received.at(-1).body.model, AI_SLOTS[3].model);
    assert.deepEqual(received.at(-1).body.response_format, responseFormat);
    const audit = await detail(firstId);
    assert.equal(audit.status, 'succeeded');
    assert.equal(audit.request.model, AI_SLOTS[1].model);
    assert.equal(JSON.parse(audit.response).choices[0].message.content, text.text);
    assert.ok(audit.durationMs >= 0);
    await request('GET', `/ai/requests/${firstId}`, undefined, 404, other.token);
    assert.equal((await request('GET', '/ai/requests', undefined, 200, other.token)).requests.length, 0);
    assert.equal((await request('GET', '/ai/requests')).requests[0].id > firstId, true);
  });

  await t.test('voice forwards multipart audio, hints and language without retaining bytes', async () => {
    const form = new FormData();
    form.set('request', JSON.stringify({ type: 'voice', systemPrompt: 'Turbo vocabulary', context: 'Travel', language: 'en' }));
    form.set('audio', new Blob(['fake-audio-marker'], { type: 'audio/wav' }), 'sample.wav');
    const result = await request('POST', '/ai/requests', form);
    assert.equal(result.text, 'A transcribed thought.');
    assert.equal(received.at(-1).url, '/v1/audio/transcriptions');
    assert.equal(received.at(-1).auth, 'Bearer private-voice-key');
    assert.equal(received.at(-1).body.model, 'faster-whisper-large-v3');
    assert.equal(received.at(-1).body.prompt, 'Turbo vocabulary\r\n\r\nTravel');
    assert.equal(received.at(-1).body.language, 'en');
    assert.deepEqual(received.at(-1).body.file, { name: 'sample.wav', type: 'audio/wav', text: 'fake-audio-marker' });
    const audit = await detail(result.requestId);
    assert.equal(audit.request.prompt, received.at(-1).body.prompt);
    assert.equal(audit.request.audio.bytes, 17);
    assert.equal(audit.request.audio.sha256.length, 64);
    assert.equal(JSON.stringify(audit).includes('fake-audio-marker'), false);
    form.set('audio', new Blob(['not audio'], { type: 'text/html' }), 'sample.html');
    await request('POST', '/ai/requests', form, 400);
    await request('POST', '/ai/requests', { type: 'voice' }, 400);
  });

  await t.test('provider errors, redirects, malformed and oversized responses are audited safely', async () => {
    for (const model of ['rejected', 'redirect', 'malformed', 'oversized', 'invalid-json', 'truncated']) {
      await change('simple', { model });
      const calls = received.length;
      const rejected = await llm({ responseFormat: 'json' }, 502);
      assert.equal(received.length, calls + 1, 'no automatic retries or redirect following');
      const audit = await detail(rejected.requestId);
      assert.equal(audit.status, 'failed');
      assert.equal(JSON.stringify(audit).includes('private-simple-key'), false);
      assert.equal(JSON.stringify(rejected).includes('private-simple-key'), false);
      if (model === 'rejected') assert.ok(audit.response.includes('[REDACTED]'));
      if (model === 'invalid-json') assert.ok(audit.response.includes('not JSON'));
      assert.equal(rejected.code, model === 'invalid-json' ? 'AI_INVALID_JSON' : undefined);
    }
    await change('simple', { baseUrl: 'https://127.0.0.1/v1', apiKey: '' });
    const calls = received.length;
    const blocked = await llm({}, 400);
    assert.equal(received.length, calls);
    assert.match(blocked.error, /private or reserved/);
    await change('simple', { model: 'slow', baseUrl: `${providerOrigin}/v1`, apiKey: 'private-simple-key' });
  });

  await t.test('pending, concurrency, timeout and cancellation states settle in the audit log', async () => {
    const calls = received.length;
    const first = llm({}, 504);
    const second = llm({}, 504);
    await waitFor(() => received.length === calls + 2);
    assert.equal((await request('GET', '/ai/requests')).requests.filter((entry) => entry.status === 'pending').length, 2);
    await llm({}, 429);
    for (const result of await Promise.all([first, second])) assert.equal((await detail(result.requestId)).status, 'timed_out');
    const controller = new AbortController();
    const cancelled = request('POST', '/ai/requests', { type: 'llm', level: 'simple', prompt: 'Cancel me' }, 200, token, { signal: controller.signal });
    const caught = assert.rejects(cancelled, { name: 'AbortError' });
    await waitFor(() => received.length === calls + 3);
    controller.abort();
    await caught;
    await waitFor(async () => (await request('GET', '/ai/requests')).requests[0].status === 'cancelled');
    await change('simple', { model: 'normal' });
    await llm();
  });

  await t.test('pagination, retention, restarts and encrypted credentials are durable', async () => {
    const { createStore } = require('../server/aiStore');
    const store = createStore(db, process.env.TURBO_DB_PATH);
    const resolved = store.resolve(owner.user.id, 'simple');
    // Fill the audit without paid requests; the endpoints still exercise real SQL pagination.
    for (let i = 0; i < 510; i++) {
      const id = store.begin(owner.user.id, resolved, { type: 'llm', level: 'simple', label: `Fixture ${i}`, request: { messages: [] } });
      store.finish(owner.user.id, id, { status: 'succeeded', response: '{}', durationMs: 1 });
    }
    assert.equal(db.prepare('SELECT count(*) AS count FROM ai_requests WHERE user_id = ?').get(owner.user.id).count, 500);
    const first = await request('GET', '/ai/requests');
    const second = await request('GET', `/ai/requests?before=${first.nextBefore}`);
    assert.equal(first.requests.length, 25);
    assert.equal(second.requests.length, 25);
    assert.equal(new Set([...first.requests, ...second.requests].map(({ id }) => id)).size, 50);
    await request('GET', '/ai/requests?before=nope', undefined, 400);
    // Large contents make room sooner, for one account at a time.
    const count = (userId = owner.user.id) => db.prepare('SELECT count(*) AS count FROM ai_requests WHERE user_id = ?').get(userId).count;
    db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES ('other', 'other-history', 'x', '')").run();
    const add = (userId, bytes) => {
      const id = store.begin(userId, resolved, { type: 'llm', level: 'simple', label: 'Large', request: { prompt: 'x'.repeat(bytes / 2) } });
      store.finish(userId, id, { status: 'succeeded', response: 'y'.repeat(bytes / 2), durationMs: 1 });
      return id;
    };
    const part = AI_AUDIT_MAX_BYTES / 8;
    add('other', part);
    const waiting = store.begin(owner.user.id, resolved, { type: 'llm', level: 'simple', label: 'Waiting', request: {} });
    const large = Array.from({ length: 10 }, () => add(owner.user.id, part));
    assert.deepEqual(db.prepare("SELECT id FROM ai_requests WHERE user_id = ? AND status != 'pending' ORDER BY id").all(owner.user.id).map(({ id }) => id),
      large.slice(-7), 'the newest requests that fit are kept');
    assert.equal(db.prepare('SELECT status FROM ai_requests WHERE id = ?').get(waiting).status, 'pending', 'a request in progress stays');
    store.finish(owner.user.id, waiting, { status: 'cancelled', durationMs: 1 });
    assert.equal(count('other'), 1);
    // History from before this limit is shortened when the server starts.
    const insert = db.prepare(`INSERT INTO ai_requests (user_id, type, provider, model, base_url, label, request_body, response_body, status, created_at)
      VALUES (?, 'llm', 'p', 'm', '', 'Old', '{}', ?, 'succeeded', '')`);
    for (let i = 0; i < 5; i += 1) insert.run('other', 'z'.repeat(AI_AUDIT_MAX_BYTES / 4));
    const pendingId = store.begin(owner.user.id, resolved, { type: 'llm', level: 'simple', label: 'Interrupted', request: {} });
    const before = await request('GET', '/ai/config');
    await stop(); await start();
    assert.deepEqual(await request('GET', '/ai/config'), before);
    assert.equal((await detail(pendingId)).status, 'interrupted');
    assert.equal(db.prepare("SELECT count(*) AS count FROM ai_requests WHERE user_id = 'other'").get().count, 3);
    await llm();
    assert.equal(received.at(-1).auth, 'Bearer private-simple-key');
    await change('simple', { apiKey: '' });
    assert.equal((await request('GET', '/ai/config')).configs.find((item) => item.id === 'simple').hasApiKey, false);
    await llm();
    assert.equal(received.at(-1).auth, undefined);
  });
});
