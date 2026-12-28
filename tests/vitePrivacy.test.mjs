import assert from 'node:assert/strict';
import test from 'node:test';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';

const repository = fileURLToPath(new URL('../', import.meta.url));

async function isolatedApp(t, { symlinkedRoot = false, base = '/', appBase = '/apps/turbo/', dbInApp = false } = {}) {
  const temp = fs.mkdtempSync(join(tmpdir(), 'turbo-vite-resolved-target-'));
  const app = join(temp, 'app');
  let child, exited;
  let output = '';
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    if (exited) await exited;
    if (child?.exitCode) t.diagnostic(output);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  fs.mkdirSync(app);
  fs.cpSync(join(repository, 'server'), join(app, 'server'), { recursive: true });
  fs.cpSync(join(repository, 'shared'), join(app, 'shared'), { recursive: true });
  fs.cpSync(join(repository, 'branding'), join(app, 'branding'), { recursive: true });
  for (const name of ['index.html', 'package.json', 'CHANGELOG.md']) fs.copyFileSync(join(repository, name), join(app, name));
  fs.symlinkSync(join(repository, 'node_modules'), join(app, 'node_modules'));
  let root = app;
  const publicDir = join(app, 'public');
  if (symlinkedRoot) {
    fs.mkdirSync(join(temp, 'web'));
    fs.mkdirSync(join(temp, 'public-web'));
    root = join(app, 'web-link');
    fs.symlinkSync(join(temp, 'web'), root);
    fs.symlinkSync(join(temp, 'public-web'), publicDir);
  } else fs.mkdirSync(publicDir);
  const appPrefix = appBase === '/' ? '' : appBase.slice(0, -1);
  const vitePrefix = ['/', './', ''].includes(base) ? '' : base.slice(0, -1);
  fs.writeFileSync(join(root, 'index.html'), '<html><body>normal-development-marker</body></html>');
  fs.writeFileSync(join(root, 'welcome.html'), '<html><body>normal-welcome-marker</body></html>');
  fs.writeFileSync(join(root, 'main.js'), 'export const publicModule = "normal-module-marker";');
  fs.writeFileSync(join(root, 'safe space.js'), 'export const publicModule = "normal-encoded-module-marker";');
  fs.writeFileSync(join(publicDir, 'safe.txt'), 'normal-static-marker');
  for (const filename of ['safe%23.txt', 'safe%3F.txt', 'safe%.txt', 'safe%ZZ.txt', 'snowman☃.txt']) {
    fs.writeFileSync(join(publicDir, filename), 'normal-encoded-static-marker');
  }
  fs.mkdirSync(join(root, 'guide'));
  fs.writeFileSync(join(root, 'guide', 'index.html'), '<html><body>normal-guide-marker</body></html>');
  // These tests deliberately swap regular files and symlinks while serving.
  // Disable watching: Chokidar can race those swaps and crash on readlink(EINVAL).
  // The privacy guards must inspect the filesystem on each request themselves.
  fs.writeFileSync(join(app, 'vite.config.mjs'), `export default ${JSON.stringify({
    root, publicDir, base, cacheDir: join(temp, 'vite-cache'), optimizeDeps: { noDiscovery: true, include: [] }, server: { hmr: false, watch: null }
  })};`);
  child = spawn(process.execPath, ['-e', `require('./server/index').startServer().then(server => {
    const ready = () => process.send({port: server.address().port});
    if (server.listening) ready(); else server.once('listening', ready);
  }).catch(error => { console.error(error); process.exit(1); });`], {
    cwd: app,
    env: { ...process.env, VITE_DEV: 'true', PORT: '0', TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: appBase,
      TURBO_DB_PATH: dbInApp ? join(app, 'turbo.db') : join(temp, 'test.db'), TURBO_ASSET_DIR: join(app, 'private') },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { output += data; });
  exited = once(child, 'exit');
  const [ready] = await Promise.race([once(child, 'message'), exited.then(() => { throw new Error(output); })]);
  const origin = `http://127.0.0.1:${ready.port}`;
  const signup = await fetch(`${origin}${appPrefix}/api/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'private-target-owner', password: 'test-password' })
  });
  assert.equal(signup.status, 201);
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  const { maps } = await (await fetch(`${origin}${appPrefix}/api/maps`, { headers })).json();
  const marker = 'PRIVATE_UPLOADED_BYTES_MUST_NEVER_ENTER_HTML';
  const upload = await fetch(`${origin}${appPrefix}/api/maps/${maps[0].id}/assets`, {
    method: 'POST', headers: { ...headers, 'X-File-Name': 'private.txt', 'Content-Type': 'application/octet-stream' }, body: marker
  });
  assert.equal(upload.status, 201);
  const { asset } = await upload.json();
  return { origin, root, publicDir, marker, asset, headers, file: join(app, 'private', `${asset.id}.blob`),
    app, dbFile: join(app, 'turbo.db'),
    prefix: appPrefix + vitePrefix, mounts: [...new Set(['', appPrefix, vitePrefix, appPrefix + vitePrefix])] };
}

test('Vite checks actual HTML fallback targets before reading private uploaded bytes', { timeout: 30000 }, async (t) => {
  for (const symlinkedRoot of [false, true]) {
    await t.test(symlinkedRoot ? 'symlinked configured roots and Vite base' : 'default frontend root', async (t) => {
      const { origin, root, publicDir, marker, asset, headers, file, prefix } = await isolatedApp(t, {
        symlinkedRoot, base: symlinkedRoot ? '/dev/' : '/'
      });
      async function normal(route, expected) {
        const response = await fetch(`${origin}${prefix}${route}`, { headers: { Accept: 'text/html' } });
        assert.equal(response.status, 200, route);
        const body = await response.text();
        assert.ok(body.includes(expected), route);
        assert.equal(body.includes(marker), false, route);
      }
      async function denied(route, method = 'GET', accept = 'text/html') {
        const response = await fetch(`${origin}${prefix}${route}`, { method, headers: { Accept: accept } });
        const body = await response.text();
        assert.equal(body.includes(marker), false, `${method} ${route} must never expose uploaded bytes`);
        assert.equal(response.status, 403, `${method} ${route}`);
        assert.equal(response.headers.get('cache-control'), 'no-store', route);
      }
      for (const [route, expected] of [['/index.html', 'normal-development-marker'], ['/welcome', 'normal-welcome-marker'],
        ['/guide/', 'normal-guide-marker'], ['/ordinary/spa/navigation', 'normal-development-marker']]) await normal(route, expected);

      // Add aliases after startup so startup validation cannot mask serving bugs.
      fs.symlinkSync(file, join(root, 'leak.html'));
      fs.symlinkSync(file, join(root, 'renamed.txt'));
      fs.symlinkSync(file, join(publicDir, 'public-leak.html'));
      fs.symlinkSync(join(file, '..'), join(root, 'file-alias'));
      fs.mkdirSync(join(root, 'nested'));
      fs.symlinkSync(file, join(root, 'nested', 'index.html'));
      for (const route of ['/leak.html', '/leak', '/le%61k', '/nested/', '/nested/index.html', '/renamed.txt',
        '/public-leak.html', `/file-alias/${asset.id}.blob`, `/@fs/${root}/leak.html`]) {
        for (const suffix of ['', '?raw', '?url', '?import', '?import&raw']) {
          for (const method of ['GET', 'HEAD']) await denied(`${route}${suffix}`, method);
        }
      }
      await denied('/leak', 'GET', '*/*');
      const absolute = await new Promise((resolve, reject) => {
        // Use an HTTP absolute-form target without the application prefix, as
        // accepted for prefix-stripping proxies. fetch() always uses origin-form.
        const base = symlinkedRoot ? '/dev' : '';
        const request = httpRequest(origin, { path: `${origin}${base}/renamed.txt`, headers: { Accept: 'text/html' } }, (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => { body += chunk; });
          response.on('end', () => resolve({ status: response.statusCode, body }));
        });
        request.on('error', reject);
        request.end();
      });
      assert.equal(absolute.body.includes(marker), false);
      assert.equal(absolute.status, 403);

      // Vite rewrites arbitrary routes to index.html. Changing the target after
      // startup proves that the guard checks the current resolved SPA target.
      const index = join(root, 'index.html');
      fs.renameSync(index, `${index}.original`);
      fs.symlinkSync(file, index);
      for (const route of ['/', '/index', '/index.html', '/missing-route', '/deep/spa/navigation/']) {
        for (const suffix of ['', '?raw', '?import']) await denied(`${route}${suffix}`);
      }
      fs.unlinkSync(index);
      fs.renameSync(`${index}.original`, index);
      await normal('/ordinary/spa/navigation', 'normal-development-marker');

      const unauthorized = await fetch(`${origin}${asset.download_url}`);
      assert.equal(unauthorized.status, 401);
      assert.equal((await unauthorized.text()).includes(marker), false);
      const download = await fetch(`${origin}${asset.download_url}`, { headers });
      assert.equal(download.status, 200);
      assert.equal(await download.text(), marker);
    });
  }
});

async function rawResponse(origin, target, method = 'GET') {
  return new Promise((resolve, reject) => {
    const request = httpRequest(origin, { path: target, method, headers: { Accept: 'text/html' } }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body, headers: response.headers }));
    });
    request.on('error', reject);
    request.end();
  });
}

test('encoded aliases cannot cross URI/component decoding boundaries in root or public serving', { timeout: 90000 }, async (t) => {
  for (const deployment of [
    { name: 'root mount', appBase: '/', base: '/' },
    { name: 'symlinked roots and nested mounts', symlinkedRoot: true, appBase: '/apps/turbo/', base: '/nested/dev/' },
    { name: 'escaped Vite prefix before filename decoding', symlinkedRoot: true, appBase: '/apps/turbo/', base: '/nested/%64ev/' },
    { name: 'symlinked roots and relative Vite base', symlinkedRoot: true, appBase: '/turbo/', base: './' }
  ]) await t.test(deployment.name, async (t) => {
    const { origin, root, publicDir, marker, asset, headers, file, mounts } = await isolatedApp(t, deployment);
    const names = ['hash%23.txt', 'hash%2523.txt', 'query%3F.txt', 'lowercase%3f.txt', 'slash%2F.txt',
      'semicolon%3B.txt', 'colon%3A.txt', 'at%40.txt', 'amp%26.txt', 'equals%3D.txt', 'plus%2B.txt',
      'dollar%24.txt', 'comma%2C.txt', 'backslash%5C.txt', 'percent%25.txt', 'literal%.txt', 'literal#.txt',
      'literal?.txt', 'module%23.js', 'style%3F.css'];
    const privateRoutes = new Set();
    for (const [directory, prefix] of [[root, 'root-'], [publicDir, 'public-']]) {
      for (const name of names) {
        const filename = prefix + name;
        fs.symlinkSync(file, join(directory, filename));
        privateRoutes.add(`/${encodeURIComponent(filename)}`);
        // A literal reserved escape is a valid request and a literal filename
        // under decodeURI, while component decoding selects a different file.
        if (name.includes('%') && !name.includes('%.')) privateRoutes.add(`/${filename}`);
      }
      fs.mkdirSync(join(directory, `${prefix}directory%23`));
      fs.symlinkSync(file, join(directory, `${prefix}directory%23`, 'index'));
      for (const encoded of ['%23', '%2523']) {
        privateRoutes.add(`/${prefix}directory${encoded}`);
        privateRoutes.add(`/${prefix}directory${encoded}/`);
      }
    }
    async function denied(target, method = 'GET', expected = 403) {
      const result = await rawResponse(origin, target, method);
      assert.equal(result.body.includes(marker), false, `${method} ${target} leaked private bytes`);
      assert.equal(result.status, expected, `${method} ${target}: ${result.body.slice(0, 100)}`);
      assert.equal(result.headers['cache-control'], 'no-store', target);
    }
    let checked = 0;
    for (const mount of mounts) {
      for (const route of privateRoutes) for (const suffix of ['', '?raw', '?url', '?import', '?import&raw']) {
        for (const method of ['GET', 'HEAD']) { await denied(`${mount}${route}${suffix}`, method); checked++; }
      }
      for (const [route, directory] of [['/root-hash%23.txt', root], ['/public-query%3F.txt', publicDir]]) {
        // Application-prefix stripping can turn an absolute-form request into
        // an unrelated SPA path. It must deny the alias or return only that
        // public fallback, never private bytes under any interpretation.
        const absolute = await rawResponse(origin, `${origin}${mount}${route}`);
        assert.equal(absolute.body.includes(marker), false);
        assert.ok([200, 400, 403, 404].includes(absolute.status));
        if (absolute.status === 200) assert.ok(absolute.body.includes('normal-development-marker'));
        await denied(`${mount}/@fs${join(directory, route.slice(1))}`);
      }
      // Raw '#' is retained by sirv's pathname parser; fetch would remove it.
      // Vite may reject this invalid HTTP target before its configured-root guard.
      const fragment = await rawResponse(origin, `${mount}/root-literal#.txt`);
      assert.equal(fragment.body.includes(marker), false);
      assert.ok([400, 403].includes(fragment.status), 'raw fragments must be rejected before static serving');
      for (const malformed of ['/root-literal%.txt', '/%ZZ.txt', '/%E0%A4.txt', '/%C0%AF.txt']) {
        await denied(`${mount}${malformed}`, 'GET', 400);
      }
      for (const [route, expected] of [['/welcome', 'normal-welcome-marker'], ['/guide/', 'normal-guide-marker'],
        ['/ordinary/spa/navigation', 'normal-development-marker'], ['/main.js?import', 'normal-module-marker'], ['/safe.txt', 'normal-static-marker'],
        ['/safe%20space.js?import', 'normal-encoded-module-marker'], ['/safe%23.txt', 'normal-encoded-static-marker'],
        ['/safe%2523.txt', 'normal-encoded-static-marker'], ['/safe%3F.txt', 'normal-encoded-static-marker'],
        ['/safe%253F.txt', 'normal-encoded-static-marker'], ['/safe%25.txt', 'normal-encoded-static-marker'],
        ['/safe%25ZZ.txt', 'normal-encoded-static-marker'], ['/snowman%E2%98%83.txt', 'normal-encoded-static-marker']]) {
        const result = await rawResponse(origin, `${mount}${route}`);
        assert.equal(result.status, 200, route);
        assert.ok(result.body.includes(expected), route);
        assert.equal(result.body.includes(marker), false);
      }
    }
    const noAuth = await rawResponse(origin, asset.download_url);
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.body.includes(marker), false);
    const download = await fetch(`${origin}${asset.download_url}`, { headers });
    assert.equal(download.status, 200);
    assert.equal(await download.text(), marker);
    t.diagnostic(`${checked} encoded-alias GET/HEAD/query requests denied without uploaded bytes.`);
  });
});

test('Vite cannot serve the configured database or its SQLite sidecars', { timeout: 30_000 }, async (t) => {
  const { origin, root, app, prefix, headers } = await isolatedApp(t, { dbInApp: true });
  const sqliteMagic = 'SQLite format 3';
  const check = async (route) => {
    for (const suffix of ['', '?raw', '?url', '?import', '?import&raw']) {
      const response = await fetch(`${origin}${prefix}${route}${suffix}`, { headers: { Accept: '*/*' } });
      const body = await response.text();
      assert.equal(response.status, 403, `${route}${suffix} must be denied`);
      assert.equal(body.includes(sqliteMagic), false, `${route}${suffix} leaked database bytes`);
      assert.equal(body.toLowerCase().includes('private-target-owner'), false, `${route}${suffix} leaked accounts`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  };
  for (const route of ['/turbo.db', '/turbo.db-wal', '/turbo.db-shm', '/turbo.db-journal']) await check(route);

  // A renamed symlink created after startup must be caught by its real path.
  let alias = false;
  try {
    fs.symlinkSync(join(app, 'turbo.db'), join(root, 'renamed-database.db'));
    alias = true;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
  }
  if (alias) await check('/renamed-database.db');

  // Authenticated API access still works; only direct file serving is blocked.
  const me = await fetch(`${origin}${prefix}/api/auth/me`, { headers });
  assert.equal(me.status, 200);
});
