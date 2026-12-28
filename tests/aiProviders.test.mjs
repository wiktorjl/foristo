import assert from 'node:assert/strict';
import test from 'node:test';
import http, { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from './helpers/apiServer.mjs';
import { waitFor } from './helpers/waitFor.mjs';

// How the app copes with AI providers that fail, differ from OpenAI, or listen
// on one address family only, and with many large uploads at once.
const require = createRequire(import.meta.url);
const { resolveTargets, sendToProvider } = require('../server/aiTransport');
const dns = require('node:dns').promises;

test('AI providers', { timeout: 60_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-ai-providers-'));
  const received = [], held = [];
  let respond;
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const entry = { raw, type: req.headers['content-type'], body: req.headers['content-type'] === 'application/json' ? JSON.parse(raw) : null, closed: false };
    res.on('close', () => { entry.closed = !res.writableEnded; });
    received.push(entry);
    res.setHeader('Content-Type', 'application/json');
    respond(res, entry);
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const { port } = provider.address();
  const endpoint = `http://127.0.0.1:${port}`;
  const local = `http://localhost:${port}`;
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'), TURBO_SEED_DEMO: '0',
    TURBO_BASE_PATH: '/', TURBO_AI_ALLOWED_ORIGINS: `${endpoint},${local}`, TURBO_AI_TIMEOUT_MS: '3000' });
  const server = await startApi();
  t.after(async () => {
    held.forEach((res) => res.destroy());
    await server.close();
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  const call = async (token, method, path, body, { origin = server.origin, ...options } = {}) => {
    const form = body instanceof FormData;
    const reply = await fetch(`${origin}/api${path}`, { method, ...options,
      headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), Authorization: `Bearer ${token}` },
      ...(body ? { body: form ? body : JSON.stringify(body) } : {}) });
    return { status: reply.status, data: await reply.json() };
  };
  const signup = async (username, apiKey) => {
    const { data: { token } } = await call('', 'POST', '/auth/signup', { username, password: 'test-password' });
    const { data } = await call(token, 'GET', '/ai/config');
    const saved = await call(token, 'PUT', '/ai/config', { expectedRevision: data.revision, configs: data.configs.map(({ id, model }) =>
      ({ id, model, provider: 'openai-compatible', baseUrl: `${endpoint}/v1`, apiKey })) });
    assert.equal(saved.status, 200);
    return token;
  };
  const chat = (content, choice = {}) => JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop', ...choice }] });
  const history = async (token) => (await call(token, 'GET', '/ai/requests')).data.requests;
  const token = await signup('provider-user', 'sk-a-long-private-key');
  const ask = (patch = {}, who = token) => call(who, 'POST', '/ai/requests', { type: 'llm', level: 'simple', prompt: 'Rewrite this.', ...patch });

  await t.test('an answer the provider failed to finish is an error, never text', async () => {
    const failures = {
      'choice error': (res) => res.end(chat('First half of the ans', { finish_reason: 'stop', error: { code: 502, message: 'Provider disconnected' } })),
      'finish reason': (res) => res.end(chat('First half of the ans', { finish_reason: 'error' })),
      'top-level error': (res) => res.end(JSON.stringify({ error: { message: 'Overloaded' }, choices: [{ message: { content: 'First half' } }] })),
      'event stream error': (res) => {
        res.setHeader('Content-Type', 'text/event-stream');
        res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'First half' } }] })}\n\ndata: ${JSON.stringify({ error: { message: 'Overloaded' } })}\n\n`);
      },
      'cut with a length': (res) => { res.setHeader('Content-Length', 5000); res.write(chat('First half')); setTimeout(() => res.destroy(), 30); },
      'cut while chunked': (res) => { res.write(chat('First half')); setTimeout(() => res.destroy(), 30); },
      'cut without a length': (res) => { res.socket.end(`HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n${chat('First half').slice(0, 40)}`); }
    };
    for (const [name, fail] of Object.entries(failures)) {
      respond = fail;
      const reply = await ask();
      assert.equal(reply.status, 502, name);
      assert.equal(reply.data.text, undefined, name);
      assert.equal((await history(token))[0].status, 'failed', name);
    }
    for (const reason of ['length', 'max_tokens', 'model_length']) {
      respond = (res) => res.end(chat('First half', { finish_reason: reason }));
      assert.equal((await ask()).data.finishReason, 'length', 'every name for a cut answer reaches the client as one');
    }
  });

  await t.test('servers without JSON mode are asked again in plain text, once', async () => {
    respond = (res, { body }) => {
      if (body.response_format) { res.writeHead(400); res.end(`{"error":"'response_format.type' must be 'json_schema' or 'text'"}`); return; }
      res.end(chat('```json\n{"reply":"ok","edits":[]}\n```'));
    };
    let calls = received.length;
    const first = await ask({ responseFormat: 'json' });
    assert.deepEqual(first.data.data, { reply: 'ok', edits: [] });
    assert.equal(received.length, calls + 2);
    const [answered, refused] = await history(token);
    assert.deepEqual([answered.status, refused.status], ['succeeded', 'failed']);
    assert.match(refused.error, /rejected JSON mode \(HTTP 400\)/);
    calls = received.length;
    assert.equal((await ask({ responseFormat: 'json' })).status, 200);
    assert.equal(received.length, calls + 1, 'the refusal is remembered');

    respond = (res) => { res.writeHead(400); res.end('{"error":"Context too long"}'); };
    calls = received.length;
    assert.equal((await ask({ level: 'medium', responseFormat: 'json' })).status, 502);
    assert.equal(received.length, calls + 2);
    respond = (res) => res.end(chat('{"reply":"ok"}'));
    await ask({ level: 'medium', responseFormat: 'json' });
    assert.ok(received.at(-1).body.response_format, 'another kind of refusal does not turn JSON mode off');
    // Other failures may have cost money and are not repeated.
    respond = (res) => { res.writeHead(500); res.end('{}'); };
    calls = received.length;
    await ask({ level: 'medium', responseFormat: 'json' });
    assert.equal(received.length, calls + 1);
  });

  await t.test('reasoning, prose and code fences around an answer are read past', async () => {
    const answer = '{"reply":"Use `{}`","edits":[]}';
    for (const text of [`<think>\nShould it be {"reply":"no"}?\n</think>\n\n${answer}`, `Reasoning without its opening tag.</think>${answer}`,
      `Here it is:\n\`\`\`json\n${answer}\n\`\`\`\nAnything else?`]) {
      respond = (res) => res.end(chat(text));
      assert.deepEqual((await ask({ responseFormat: 'json' })).data.data, JSON.parse(answer), text);
    }
    respond = (res) => res.end(chat('{"reply":"cut","edits":[{"find":"a"}'));
    assert.equal((await ask({ responseFormat: 'json' })).status, 502, 'half an object is not repaired');
    respond = (res) => res.end(chat('<think>\nHmm.\n</think>\n\n# The note'));
    assert.equal((await ask()).data.text, '# The note', 'reasoning never becomes part of a note');
  });

  await t.test('a short placeholder key does not blank words out of answers; real keys stay hidden', async () => {
    const short = await signup('short-key', 'test');
    respond = (res) => res.end(chat('The latest test shows the greatest results.'));
    const reply = await ask({ prompt: 'Run the test' }, short);
    assert.equal(reply.data.text, 'The latest test shows the greatest results.');
    const { data } = await call(short, 'GET', `/ai/requests/${reply.data.requestId}`);
    assert.equal(data.request.request.messages.at(-1).content, 'Run the test');
    respond = (res) => { res.writeHead(401); res.end('{"error":"Bad key: test"}'); };
    const failed = await ask({}, short);
    assert.match((await call(short, 'GET', `/ai/requests/${failed.data.requestId}`)).data.request.response, /Bad key: \[REDACTED\]/);
    respond = (res) => res.end(chat('Your key is sk-a-long-private-key.'));
    assert.equal((await ask()).data.text, 'Your key is [REDACTED].');
  });

  await t.test('a name that resolves to IPv6 first reaches a server on IPv4, and private addresses stay refused', async () => {
    const lookup = dns.lookup;
    const send = (origin) => sendToProvider(new URL(`${origin}/v1`), { body: '{}', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3000) });
    respond = (res) => res.end('{}');
    let answers;
    let lookups = 0;
    dns.lookup = async () => { lookups++; return answers; };
    try {
      answers = [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }];
      assert.equal((await send(local)).status, 200);
      assert.equal(lookups, 1, 'the connection uses the checked addresses, without a second lookup to rebind');
      const calls = received.length;
      const publicAddress = { address: '93.184.216.34', family: 4 };
      for (const hidden of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1']) {
        for (const list of [[{ address: hidden }], [publicAddress, { address: hidden }], [{ address: hidden }, publicAddress]]) {
          answers = list;
          await assert.rejects(send(`http://other.example:${port}`), /private or reserved/, hidden);
        }
      }
      answers = [];
      await assert.rejects(resolveTargets(new URL('https://ai.example')), { status: 400 });
      assert.equal(received.length, calls);
    } finally { dns.lookup = lookup; }
  });

  await t.test('large uploads take turns, and ordinary ones do not wait', async () => {
    const upload = (megabytes, name) => {
      const form = new FormData();
      form.set('request', JSON.stringify({ type: 'voice', prompt: 'One\nTwo' }));
      form.set('audio', new Blob([Buffer.alloc(megabytes * 1024 * 1024, 7)], { type: 'audio/ogg' }), name);
      return form;
    };
    respond = (res) => held.push(res);
    const calls = received.length;
    const first = await signup('first-voice', '');
    const second = await signup('second-voice', '');
    const large = [call(first, 'POST', '/ai/requests', upload(20, 'a "quoted".ogg')), call(first, 'POST', '/ai/requests', upload(20, 'b.ogg'))];
    await waitFor(() => held.length === 1);
    const small = call(second, 'POST', '/ai/requests', upload(1, 'small.ogg'));
    await waitFor(() => held.length === 2);
    assert.ok(received.at(-1).raw.length < 2 * 1024 * 1024, 'the ordinary recording went ahead of the waiting large one');
    held.shift().end('{"text":"first"}');
    await waitFor(() => received.length === calls + 3);
    held.splice(0).forEach((res) => res.end('{"text":"rest"}'));
    for (const reply of await Promise.all([...large, small])) assert.equal(reply.status, 200, JSON.stringify(reply.data));
    const sent = await new Response(received[calls].raw, { headers: { 'Content-Type': received[calls].type } }).formData();
    assert.equal(sent.get('file').name, 'a "quoted".ogg');
    assert.equal(sent.get('file').type, 'audio/ogg');
    assert.ok(Buffer.alloc(20 * 1024 * 1024, 7).equals(Buffer.from(await sent.get('file').arrayBuffer())));
    assert.equal(sent.get('prompt'), 'One\r\nTwo');
  });

  await t.test('stalled large uploads give their places back', async (t) => {
    // Uploads are checked once per deadline, so this server has a short one.
    process.env.TURBO_AI_TIMEOUT_MS = '1000';
    const impatient = await startApi();
    process.env.TURBO_AI_TIMEOUT_MS = '3000';
    t.after(() => impatient.close());
    const { origin } = impatient;
    const uploader = await signup('stalled-voice', '');
    const askHere = () => call(uploader, 'POST', '/ai/requests', { type: 'llm', level: 'simple', prompt: 'Rewrite this.' }, { origin });
    const stall = () => new Promise((resolve, reject) => {
      const req = http.request(`${origin}/api/ai/requests`, { method: 'POST', headers: { Authorization: `Bearer ${uploader}`,
        'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': 10_000_000 } }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.write('--x\r\n');
    });
    respond = (res) => res.end(chat('ok'));
    const stalled = [stall(), stall()];
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal((await askHere()).status, 429);
    assert.deepEqual(await Promise.all(stalled), [408, 408]);
    assert.equal((await askHere()).status, 200);
  });

  await t.test('leaving ends the provider call', async () => {
    respond = (res) => held.push(res);
    const controller = new AbortController();
    const calls = received.length;
    const leaver = await signup('leaver', '');
    const left = assert.rejects(call(leaver, 'POST', '/ai/requests', { type: 'llm', level: 'simple', prompt: 'Hold' }, { signal: controller.signal }));
    await waitFor(() => received.length === calls + 1);
    controller.abort();
    await left;
    await waitFor(() => received.at(-1).closed);
    await waitFor(async () => (await history(leaver))[0].status === 'cancelled');
  });
});
