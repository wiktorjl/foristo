import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

async function serve(t, bodyTimes) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-bodies-'));
  Object.assign(process.env, { TURBO_ASSET_DIR: join(directory, 'uploads'), TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384' });
  const { createDatabase } = require('../server/db.js');
  const { createApp } = require('../server/index.js');
  const db = createDatabase(join(directory, 'app.db'), { release: {} });
  const { app } = createApp({ db, release: {}, bodyTimes });
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const { port } = server.address();
  const call = async (method, path, { body, token, headers = {}, duplex } = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, body, duplex,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
    return { status: response.status, data: await response.json() };
  };
  // Sends headers and the start of a body, and nothing more. Resolves with what
  // the server had answered when it closed the connection or time ran out.
  const stall = (path, { token, length = 1000, headers = '', type = 'application/json', wait = 5000 } = {}) => new Promise((resolve, reject) => {
    const started = performance.now();
    let answer = '';
    const socket = connect(port, '127.0.0.1', () => socket.write(`POST ${path} HTTP/1.1\r\nHost: test\r\nContent-Type: ${type}\r\n${headers}`
      + `${token ? `Authorization: Bearer ${token}\r\n` : ''}Content-Length: ${length}\r\n\r\n{"a":`));
    const finish = (closed) => { clearTimeout(timer); socket.destroy(); resolve({ closed, answer, status: Number(answer.split(' ')[1]) || null, after: performance.now() - started }); };
    const timer = setTimeout(() => finish(false), wait);
    socket.on('data', (chunk) => { answer += chunk; });
    socket.on('close', () => finish(true));
    socket.on('error', (error) => { if (error.code !== 'ECONNRESET') { clearTimeout(timer); reject(error); } });
  });
  return { call, stall };
}

const credentials = JSON.stringify({ username: 'someone', password: 'test-password' });

test('sign-in routes refuse large bodies unread and keep working for ordinary ones', async (t) => {
  const { call, stall } = await serve(t);
  // The longest password, written with escapes, still fits.
  const longest = `{"username":"someone","password":"${'\\u00e9'.repeat(1024)}"}`;
  assert.equal((await call('POST', '/api/auth/login', { body: longest })).status, 401);
  const large = JSON.stringify({ username: 'someone', password: 'x'.repeat(4 * 1024 * 1024) });
  for (const path of ['/api/auth/login', '/api/auth/signup', '/API/Auth/Login', '/api/auth/logout']) {
    const refused = await call('POST', path, { body: large });
    assert.equal(refused.status, 413, path);
    assert.equal(refused.data.error, 'The request body is too large.');
  }
  // Answered from the declared size: the rest of the body never comes.
  const { answer, after } = await stall('/api/auth/login', { length: 4 * 1024 * 1024, wait: 500 });
  assert.match(answer, /^HTTP\/1\.1 413 /);
  assert.ok(after < 2000);
  // A body that does not declare its size is read no further than the limit.
  assert.equal((await call('POST', '/api/auth/login', { body: new Blob([large]).stream(), duplex: 'half' })).status, 413);

  assert.equal((await call('POST', '/api/auth/signup', { body: credentials })).status, 201);
  assert.equal((await call('POST', '/api/auth/login', { body: credentials })).status, 200);
});

test('other routes read a body only from a signed-in account', async (t) => {
  const { call, stall } = await serve(t);
  const { data: { token } } = await call('POST', '/api/auth/signup', { body: credentials });
  for (const path of ['/api/maps', '/api/templates', '/api/account/password', '/api/unknown']) {
    const { status } = await stall(path, { length: 4 * 1024 * 1024, wait: 500 });
    assert.equal(status, 401, `${path} answers without the body`);
  }
  assert.equal((await call('GET', '/api/unknown')).status, 404);

  // A signed-in account can still send a long note, up to 5 MiB as JSON.
  const { data: { map } } = await call('POST', '/api/maps', { token, body: JSON.stringify({ title: 'Long notes' }) });
  const description = '漢'.repeat(1_500_000);
  const note = await call('POST', `/api/maps/${map.id}/nodes`, { token, body: JSON.stringify({ label: 'Long', description }) });
  assert.equal(note.status, 201);
  assert.equal(note.data.node.description.length, description.length);
  const tooLong = await call('POST', `/api/maps/${map.id}/nodes`, { token, body: JSON.stringify({ label: 'x'.repeat(5 * 1024 * 1024) }) });
  assert.equal(tooLong.status, 413);
  assert.equal((await call('POST', `/api/maps/${map.id}/nodes`, { token, body: '{"label":' })).status, 400);
});

test('a request with a body counts once toward the request limit', async (t) => {
  const { call } = await serve(t);
  const { data: { token } } = await call('POST', '/api/auth/signup', { body: credentials });
  // The default limit is 1200 a minute; counting twice would refuse the last ones.
  const statuses = new Set();
  for (let sent = 0; sent < 700; sent += 50) {
    for (const { status } of await Promise.all(Array.from({ length: 50 }, () => call('POST', '/api/unknown', { token, body: '{}' })))) statuses.add(status);
  }
  assert.deepEqual([...statuses], [404]);
});

test('a body that does not arrive ends the request, sooner unless it is an upload', async (t) => {
  const { call, stall } = await serve(t, { signIn: 150, ordinary: 700, upload: 60_000 });
  const { data: { token } } = await call('POST', '/api/auth/signup', { body: credentials });
  const { data: { map } } = await call('POST', '/api/maps', { token, body: JSON.stringify({ title: 'Uploads' }) });
  const upload = { token, wait: 1500, type: 'application/octet-stream' };
  const [signIn, ordinary, refused, page, file, project, assistant] = await Promise.all([
    stall('/api/auth/login'),
    stall('/api/maps', { token }),
    stall('/api/maps'),
    stall('/no-such-page'),
    stall(`/api/maps/${map.id}/assets`, { ...upload, headers: 'X-File-Name: a.txt\r\n' }),
    stall('/api/maps/import', { ...upload, headers: 'X-Import-Id: import-12345678\r\n' }),
    stall('/api/ai/requests', { ...upload, type: 'application/json' }),
  ]);
  assert.deepEqual([signIn.status, signIn.closed], [408, true]);
  assert.ok(signIn.after < 650, `sign-in ended after ${signIn.after} ms`);
  assert.deepEqual([ordinary.status, ordinary.closed], [408, true]);
  assert.ok(ordinary.after >= 650, `an ordinary request ended after ${ordinary.after} ms`);
  assert.deepEqual([refused.status, refused.closed], [401, true], 'an early reply does not keep the connection open');
  // Express itself waits for the body here before it answers 404.
  assert.deepEqual([page.status, page.closed], [408, true]);
  for (const [name, result] of Object.entries({ file, project, assistant })) assert.deepEqual([result.status, result.closed], [null, false], name);
  // Reusing a connection starts anew.
  for (let i = 0; i < 3; i += 1) assert.equal((await call('POST', '/api/auth/login', { body: credentials })).status, 200);
});
