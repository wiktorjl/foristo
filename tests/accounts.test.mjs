import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repository = fileURLToPath(new URL('..', import.meta.url));
Object.assign(process.env, { TURBO_SCRYPT_N: '16384', TURBO_TRUST_PROXY: '1', TURBO_SEED_DEMO: '0' });

// The API on a new database. from(address) makes requests that a trusted proxy
// received from that address.
async function serve(t, env = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-accounts-'));
  const filename = join(directory, 'app.db');
  const previous = Object.fromEntries(Object.keys({ TURBO_ASSET_DIR: 1, ...env }).map((key) => [key, process.env[key]]));
  Object.assign(process.env, { TURBO_ASSET_DIR: join(directory, 'uploads') }, env);
  const { createDatabase } = require('../server/db.js');
  const { createApp } = require('../server/index.js');
  const { authRateLimiter, accountRateLimiter } = require('../server/rateLimit.js');
  authRateLimiter.clear();
  accountRateLimiter.clear();
  const db = createDatabase(filename, { release: {} });
  const server = await new Promise((resolve) => { const instance = createApp({ db, release: {} }).app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    rmSync(directory, { recursive: true, force: true });
  });
  const from = (address) => async (method, path, body, token) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method,
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json(), retryAfter: response.headers.get('retry-after') };
  };
  const signUp = async (username, address = '9.9.9.9') => {
    const result = await from(address)('POST', '/auth/signup', { username, password: 'test-password' });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  const signIn = (username, password, address) => from(address)('POST', '/auth/login', { username, password });
  return { db, filename, from, signUp, signIn };
}

async function captureWarnings(work) {
  const { warn } = console;
  const messages = [];
  console.warn = (message) => messages.push(message);
  try { await work(); } finally { console.warn = warn; }
  return messages;
}

test('client networks group the addresses one client controls', () => {
  const { clientNetwork } = require('../server/rateLimit.js');
  assert.equal(clientNetwork('::ffff:10.1.2.3'), '10.1.2.3');
  assert.equal(clientNetwork('10.1.2.3'), '10.1.2.3');
  assert.equal(clientNetwork('2001:db8:1:2:aaaa::1'), clientNetwork('2001:0db8:0001:0002::ffff'));
  assert.notEqual(clientNetwork('2001:db8:1:2::1'), clientNetwork('2001:db8:1:3::1'));
  assert.equal(clientNetwork('::1'), '0:0:0:0::/64');
});

test('failed sign-ins of others do not lock anyone out', async (t) => {
  const { signUp, signIn, from } = await serve(t);
  const { authRateLimiter } = require('../server/rateLimit.js');
  const { token } = await signUp('victim', '9.9.9.9');

  // As many bad addresses as the server remembers.
  for (let i = 0; i < authRateLimiter.maxBuckets; i += 1) authRateLimiter.consume(`login:ip:flood-${i}`, 100, 900_000);
  assert.equal((await signIn('victim', 'test-password', '8.8.8.8')).status, 200, 'a new address can sign in during a flood');
  assert.equal((await from('8.8.4.4')('GET', '/auth/me', undefined, token)).status, 200, 'sessions keep working');
  assert.equal(authRateLimiter.size(), authRateLimiter.maxBuckets, 'the storage stays bounded');

  // One person behind the address the victim uses, as with an untrusted proxy.
  const attempts = [];
  for (let i = 0; i < 101; i += 1) attempts.push((await signIn(`nobody-${i}`, 'wrong', '9.9.9.9')).status);
  assert.deepEqual([...new Set(attempts.slice(0, 100))], [401]);
  assert.equal(attempts[100], 429);
  assert.equal((await signIn('victim', 'test-password', '9.9.9.9')).status, 200, 'who signed in from there before still can');

  const guesses = [];
  for (let i = 0; i < 11; i += 1) guesses.push((await signIn('victim', 'wrong', '7.7.7.7')).status);
  assert.equal(guesses.at(-1), 429, 'guessing one password stays limited');
  for (let i = 0; i < 12; i += 1) assert.equal((await signIn('victim', 'test-password', '6.6.6.6')).status, 200, 'successful sign-ins do not count');
});

test('password checks have a short queue that known people pass', async (t) => {
  const { signUp, signIn } = await serve(t, { TURBO_SCRYPT_N: '65536' });
  await signUp('victim', '9.9.9.9');
  const started = performance.now();
  const flood = Array.from({ length: 200 }, (_, index) => signIn('victim', 'wrong', `10.0.${index % 100}.1`)
    .then((result) => ({ ...result, after: performance.now() - started })));
  await Promise.race(flood);
  const known = signIn('victim', 'test-password', '9.9.9.9').then((result) => ({ ...result, after: performance.now() - started }));
  const results = await Promise.all(flood);
  const refused = results.filter((result) => result.status === 503);
  assert.ok(refused.length > 100, `${refused.length} were refused`);
  assert.match(refused[0].data.error, /Try again in a few seconds/);
  assert.ok(Number(refused[0].retryAfter) > 0);
  const { status, after } = await known;
  assert.equal(status, 200);
  assert.ok(after < Math.max(...results.map((result) => result.after)), 'the known person did not wait for the whole queue');

  const same = await Promise.all(Array.from({ length: 12 }, () => signIn('nobody', 'wrong', '10.9.9.9')));
  assert.ok(same.some((result) => result.status === 429), 'one address cannot fill the queue');
});

test('an unknown username takes as long as a known one', async (t) => {
  const { db, signUp, signIn } = await serve(t, { TURBO_SCRYPT_N: '65536' });
  await signUp('known');
  await signUp('older');
  const { scryptSync } = require('node:crypto');
  const salt = 'ab'.repeat(16);
  db.prepare("UPDATE users SET password_hash = ? WHERE username = 'older'").run(`scrypt$${salt}$${scryptSync('test-password', salt, 32).toString('hex')}`);
  // Interleaved, so a busy machine slows all three alike.
  const times = { known: [], nobody: [], older: [] };
  for (let i = 0; i < 7; i += 1) {
    for (const username of Object.keys(times)) {
      const started = performance.now();
      assert.equal((await signIn(username, 'wrong', `10.${username.length}.${i}.1`)).status, 401);
      times[username].push(performance.now() - started);
    }
  }
  const median = (values) => values.sort((a, b) => a - b)[3];
  const [known, unknown, older] = [times.known, times.nobody, times.older].map(median);
  assert.ok(unknown > known / 2, `known ${known} ms, unknown ${unknown} ms`);
  assert.ok(older > known / 2, `known ${known} ms, older hash ${older} ms`);
});

test('the first account of a new server is its administrator, and only that one', async (t) => {
  const { db, from, signUp } = await serve(t, { TURBO_SEED_DEMO: '1' });
  const first = await signUp('owner');
  assert.equal(first.user.is_admin, true, 'the demo account does not count as the first');
  assert.equal((await from('9.9.9.9')('PUT', '/auth/config', { allowSignups: true }, first.token)).status, 200);
  assert.equal((await signUp('second')).user.is_admin, false);
  // An existing server without an administrator.
  db.exec('UPDATE users SET is_admin = 0');
  assert.equal((await signUp('third')).user.is_admin, false);
});

test('a configured administrator is the only automatic one, and a changed password setting is reported', async (t) => {
  const env = { TURBO_ADMIN_USERNAME: 'operator', TURBO_ADMIN_PASSWORD: 'first-password' };
  const { filename, signUp } = await serve(t, env);
  assert.equal((await signUp('visitor')).user.is_admin, false);
  const { createDatabase } = require('../server/db.js');
  const open = (password) => captureWarnings(() => createDatabase(filename, { env: { ...process.env, TURBO_ADMIN_PASSWORD: password }, release: {} }).close());
  assert.deepEqual(await open('first-password'), []);
  const [warning, ...others] = await open('other-password');
  assert.match(warning, /TURBO_ADMIN_PASSWORD is not the password of the administrator "operator".*was ignored.*reset-password/);
  assert.ok(!warning.includes('other-password'));
  assert.deepEqual(others, []);
});

test('the demo account is created only on request, and visitors cannot take it over', async (t) => {
  const { from, signIn, db } = await serve(t, { TURBO_SEED_DEMO: '1' });
  const visitor = from('9.9.9.9');
  assert.equal((await visitor('GET', '/auth/config')).data.demoAvailable, true);
  const { token } = (await signIn('demo', 'demo', '9.9.9.9')).data;
  const change = await visitor('PUT', '/account/password', { currentPassword: 'demo', newPassword: 'hijacked-password' }, token);
  assert.equal(change.status, 403);
  assert.match(change.data.error, /shared demo account/);
  assert.equal((await visitor('DELETE', '/account', { currentPassword: 'demo', confirmUsername: 'demo' }, token)).status, 403);
  assert.equal((await signIn('demo', 'demo', '9.9.9.8')).status, 200);

  // The same database after the operator stops asking for the demo.
  delete process.env.TURBO_SEED_DEMO;
  t.after(() => { process.env.TURBO_SEED_DEMO = '0'; });
  assert.equal((await visitor('GET', '/auth/config')).data.demoAvailable, false);
  assert.equal((await signIn('demo', 'demo', '9.9.9.7')).status, 403, 'unchanged samples are not worth an open door');
  const { map } = (await visitor('POST', '/maps', { title: 'Real work' }, token)).data;
  assert.ok(map.id);
  assert.equal((await signIn('demo', 'demo', '9.9.9.6')).status, 200, 'an account with real projects keeps its access');
  const { createDatabase } = require('../server/db.js');
  const [warning] = await captureWarnings(() => createDatabase(db.location(), { release: {} }).close());
  assert.match(warning, /demo\/demo.*holds projects of its own/);
  assert.equal((await visitor('PUT', '/account/password', { currentPassword: 'demo', newPassword: 'private-password' }, token)).status, 200);
  assert.equal((await signIn('demo', 'private-password', '9.9.9.5')).status, 200);
});

test('only an administrator changes sign-ups, and closing them stops new accounts', async (t) => {
  const { from, signUp } = await serve(t);
  const visitor = from('9.9.9.9');
  const admin = await signUp('operator');
  const member = await signUp('member');
  assert.equal((await visitor('PUT', '/auth/config', { allowSignups: false })).status, 401);
  assert.equal((await visitor('PUT', '/auth/config', { allowSignups: false }, member.token)).status, 403);
  assert.equal((await visitor('GET', '/auth/config')).data.allowSignups, true);
  assert.equal((await visitor('PUT', '/auth/config', { allowSignups: false }, admin.token)).status, 200);
  const refused = await visitor('POST', '/auth/signup', { username: 'latecomer', password: 'test-password' });
  assert.equal(refused.status, 403);
  assert.equal(refused.data.token, undefined);
  assert.equal((await visitor('POST', '/auth/login', { username: 'member', password: 'test-password' })).status, 200, 'existing accounts still sign in');
  await visitor('PUT', '/auth/config', { allowSignups: true }, admin.token);
  await signUp('latecomer');
});

test('sign-ups are limited per address and never take over a name', async (t) => {
  const { from, signUp, db } = await serve(t);
  await signUp('taken', '9.9.9.1');
  const visitor = from('9.9.9.9');
  const attempt = (username) => visitor('POST', '/auth/signup', { username, password: 'another-password' });
  for (let i = 0; i < 10; i++) assert.equal((await attempt('taken')).status, 409);
  const limited = await attempt('unused');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.retryAfter) > 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  await signUp('neighbour', '9.9.9.2');
});

test('account changes need the current password, and signing out ends the session on the server', async (t) => {
  const { from, signUp, signIn } = await serve(t);
  const device = from('9.9.9.9');
  const { token } = await signUp('owner');
  const { token: stranger } = await signUp('stranger');
  const session = async () => (await signIn('owner', 'test-password', '9.9.9.9')).data.token;
  const status = async (who) => (await device('GET', '/auth/me', undefined, who)).status;

  const wrong = await device('PUT', '/account/password', { currentPassword: 'not-the-password', newPassword: 'changed-password' }, token);
  assert.equal(wrong.status, 403);
  assert.equal((await device('DELETE', '/account', { currentPassword: 'not-the-password', confirmUsername: 'owner' }, token)).status, 403);
  assert.equal((await device('DELETE', '/account', { currentPassword: 'test-password', confirmUsername: 'stranger' }, token)).status, 400);
  assert.equal((await signIn('owner', 'test-password', '9.9.9.9')).status, 200, 'nothing changed');

  const second = await session();
  assert.equal((await device('POST', '/auth/logout', {}, second)).status, 200);
  assert.deepEqual([await status(second), await status(token)], [401, 200]);

  // Another device is signed out by its owner, not by someone who knows its id.
  const third = await session();
  const { id } = (await device('GET', '/account/sessions', undefined, third)).data.sessions.find((item) => item.current);
  await device('DELETE', `/account/sessions/${id}`, undefined, stranger);
  assert.equal(await status(third), 200);
  await device('DELETE', `/account/sessions/${id}`, undefined, token);
  assert.deepEqual([await status(third), await status(token)], [401, 200]);

  // Three of the ten changes allowed in a while are used up above.
  for (let i = 0; i < 7; i++) assert.equal((await device('PUT', '/account/password', { currentPassword: 'guess', newPassword: 'changed-password' }, token)).status, 403);
  assert.equal((await device('PUT', '/account/password', { currentPassword: 'test-password', newPassword: 'changed-password' }, token)).status, 429);
  assert.equal(await status(token), 200);
});

test('a database made without TURBO_SEED_DEMO has no demo account', () => {
  const { createDatabase } = require('../server/db.js');
  const env = { TURBO_SCRYPT_N: '16384' };
  const db = createDatabase(':memory:', { env, release: {} });
  try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0); } finally { db.close(); }
});

test('the operator can reset a password and appoint an administrator from the command line', async (t) => {
  const { filename, signUp, signIn, from } = await serve(t);
  const { token } = await signUp('forgetful');
  await signUp('colleague');
  const run = (...args) => spawnSync(process.execPath, ['scripts/reset-password.mjs', ...args], { cwd: repository, encoding: 'utf8' });
  assert.equal(run(filename).stdout, 'forgetful (administrator)\ncolleague\n');
  const reset = run(filename, 'Forgetful');
  assert.equal(reset.status, 0, reset.stderr);
  const password = /New password for forgetful: (\S+)/.exec(reset.stdout)[1];
  assert.equal((await signIn('forgetful', 'test-password', '9.9.9.9')).status, 401);
  assert.equal((await from('9.9.9.9')('GET', '/auth/me', undefined, token)).status, 401, 'old sessions end');
  const again = await signIn('forgetful', password, '9.9.9.9');
  assert.equal(again.status, 200);
  assert.equal((await from('9.9.9.9')('GET', '/maps?view=metadata', undefined, again.data.token)).data.maps.length, 1);

  assert.match(run(filename, 'colleague', '--make-admin').stdout, /now an administrator/);
  assert.equal((await signIn('colleague', 'test-password', '9.9.9.9')).data.user.is_admin, true);

  const unknown = run(filename, 'nobody');
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stderr, 'There is no account named "nobody".\n');
  const missing = `${filename}.missing`;
  assert.equal(run(missing, 'forgetful').status, 1);
  assert.equal(existsSync(missing), false, 'a wrong path creates no database');
});

test('the starter project names only controls the app has', () => {
  const { nodes, lastEditedKey } = require('../server/seed.js').starterProject('ada');
  const components = join(repository, 'src/components');
  const interfaceText = readdirSync(components).filter((name) => name.endsWith('.jsx'))
    .map((name) => readFileSync(join(components, name), 'utf8')).join('\n');
  const controls = nodes.flatMap(({ description }) => [...description.matchAll(/\*\*(.+?)\*\*/g)].map((match) => match[1]))
    // These start a sentence about what to do; the others are names on buttons.
    .filter((name) => !['Add an idea', 'Rename', 'Write notes'].includes(name));
  assert.ok(controls.includes('Add child') && controls.length >= 6);
  for (const name of controls) assert.ok(interfaceText.includes(name), `The interface has "${name}"`);
  assert.ok(nodes.every(({ label, description }) => label.length <= 24 && !/quick.entry/i.test(description)));
  assert.equal(lastEditedKey, 'root');
});

test('the sign-up setting changes only to true or false', async (t) => {
  const { db, from, signUp } = await serve(t);
  const { isSignupAllowed } = require('../server/settings.js');
  const { token } = await signUp('operator');
  const put = (body) => from('9.9.9.9')('PUT', '/auth/config', body, token);
  assert.deepEqual((await put({ allowSignups: false })).data, { allowSignups: false });
  for (const body of [{ allowSignups: 'false' }, { allowSignups: 'true' }, { allowSignups: 1 }, { allowSignups: null }, { allowSignups: [] }, {}]) {
    const { status, data } = await put(body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.match(data.error, /true or false/);
    assert.equal(isSignupAllowed(db), false, JSON.stringify(body));
  }
  assert.deepEqual((await put({ allowSignups: true })).data, { allowSignups: true });
  assert.equal((await put({})).status, 400);
  assert.equal(isSignupAllowed(db), true);
  const { token: member } = await signUp('member');
  assert.equal((await from('9.9.9.9')('PUT', '/auth/config', { allowSignups: 'false' }, member)).status, 403);
});

test('new usernames have no line breaks or invisible characters', async (t) => {
  const { db, filename, from, signUp, signIn } = await serve(t);
  const { escapeInvisible } = require('../server/observability.js');
  const { log } = console;
  const lines = [];
  console.log = (line) => lines.push(line);
  try {
    const unsafe = ['two\nlines', 'two\r\nlines', 'tab\there', 'nul\0name', 'esc\u001b[31mred', 'del\u007fname', 'c1\u009bname', 'next\u0085line',
      'line\u2028break', 'para\u2029break', 'left\u202eright', 'iso\u2066late', 'mark\u200fname', 'zero\u200bwidth', 'soft\u00adhyphen',
      'no\u00a0break', 'wide\u3000space', 'bom\ufeffname', 'private\ue000use', 'half\ud800pair'];
    for (const [index, username] of unsafe.entries()) {
      const { status, data } = await from(`10.1.${index}.1`)('POST', '/auth/signup', { username, password: 'test-password' });
      assert.equal(status, 400, JSON.stringify(username));
      assert.match(data.error, /line breaks or invisible characters/);
    }
    assert.equal(db.prepare('SELECT count(*) AS count FROM users').get().count, 0);
    for (const [index, username] of ['Ann O\u2019Neil', 'łukasz.w@example.com', '山田 太郎', 'محمد', 'दीपक', 'cafe\u0301', 'smile 😀', '<b>"x"</b>'].entries()) {
      assert.equal((await signUp(username, `10.2.${index}.1`)).user.username, username);
    }
    assert.equal((await signUp('  trimmed\n', '10.3.0.1')).user.username, 'trimmed');
  } finally { console.log = log; }
  assert.equal(lines.filter((line) => line.includes('is the administrator')).length, 1);
  assert.ok(lines.every((line) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(line)), 'every log entry is one line');

  // An account from before this rule still signs in, and is listed on one line.
  const legacy = 'old\nname\u202e';
  db.prepare('UPDATE users SET username = ? WHERE username = ?').run(legacy, 'trimmed');
  assert.equal((await signIn(legacy, 'test-password', '10.4.0.1')).status, 200);
  assert.equal(escapeInvisible(legacy), 'old\\u{a}name\\u{202e}');
  assert.equal(escapeInvisible('Ann 山田 😀'), 'Ann 山田 😀');
  const { stdout } = spawnSync(process.execPath, ['scripts/reset-password.mjs', filename], { cwd: repository, encoding: 'utf8' });
  assert.ok(stdout.split('\n').includes('old\\u{a}name\\u{202e}'), stdout);
});

test('a new database is readable by its owner only', { skip: process.platform === 'win32' && 'Windows has no such permissions' }, async (t) => {
  const { filename, signUp } = await serve(t);
  await signUp('writer');
  for (const file of [filename, `${filename}-wal`, `${filename}-shm`]) assert.equal(statSync(file).mode & 0o777, 0o600, file);
});
