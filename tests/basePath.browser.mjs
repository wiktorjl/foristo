import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { brand } from '../shared/branding.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function buildDigest() {
  const hash = createHash('sha256');
  for (const name of ['index.html', ...readdirSync(join(root, 'dist/assets')).sort().map((name) => `assets/${name}`)]) {
    hash.update(readFileSync(join(root, 'dist', name)));
  }
  return hash.digest('hex');
}

async function startBackend(t, basePath, databasePath) {
  const child = spawn(process.execPath, ['-e', `
    require('./server/index.js').startServer().then((server) => {
      const ready = () => process.send({ port: server.address().port });
      if (server.listening) ready();
      else server.once('listening', ready);
    }).catch((error) => { console.error(error); process.exit(1); });
  `], {
    cwd: root,
    env: {
      ...process.env, PORT: '0', VITE_DEV: 'false', TURBO_BASE_PATH: basePath,
      TURBO_DB_PATH: databasePath, TURBO_SEED_DEMO: '0',
      TURBO_ASSET_DIR: `${databasePath}.assets`,
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
  });
  const [ready] = await Promise.race([
    once(child, 'message'),
    exited.then(() => { throw new Error(`Server exited before startup: ${output}`); }),
  ]);
  return `http://127.0.0.1:${ready.port}`;
}

test('invalid or reserved public paths fail before serving', () => {
  for (const basePath of ['//other-host/', '/turbo"><script>', '/api/', '/assets/', '/healthz']) {
    const result = spawnSync(process.execPath, ['server/index.js'], {
      cwd: root, encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, TURBO_BASE_PATH: basePath, TURBO_DB_PATH: ':memory:', TURBO_SEED_DEMO: '0' },
    });
    assert.equal(result.status, 1, basePath);
    assert.match(result.stderr, /TURBO_BASE_PATH must/);
  }
});

test('one production build works at root and configurable runtime prefixes', { timeout: 90_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-base-path-test-'));
  const originalBuild = buildDigest();
  const browser = await launchBrowser();
  t.after(async () => {
    await browser.close();
    rmSync(temp, { recursive: true, force: true });
  });

  const deployments = [
    { name: 'root defaults', configuredPath: '', prefix: '', strip: false },
    { name: 'proxy strips /turbo', configuredPath: '/turbo', prefix: '/turbo', strip: true },
    { name: 'proxy preserves nested prefix', configuredPath: '/apps/turbo/', prefix: '/apps/turbo', strip: false },
  ];

  for (const [index, deployment] of deployments.entries()) {
    await t.test(deployment.name, async (t) => {
      const { configuredPath, prefix, strip } = deployment;
      const backend = await startBackend(t, configuredPath, join(temp, `${index}.db`));
      const incomingPaths = [];
      const escapedPaths = [];
      // Like a shared-host reverse proxy: another app owns everything outside
      // the app's mount. Exercise both prefix-stripping and prefix-preserving proxies.
      const proxy = createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        if (prefix && url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
          if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/assets/')) escapedPaths.push(req.url);
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('Another app owns this path');
          return;
        }
        incomingPaths.push(url.pathname);
        const upstreamPath = strip ? `${url.pathname.slice(prefix.length) || '/'}${url.search}` : req.url;
        const upstream = request(new URL(upstreamPath, backend), {
          method: req.method, headers: { ...req.headers, host: new URL(backend).host },
        }, (response) => {
          res.writeHead(response.statusCode, response.headers);
          response.pipe(res);
        });
        upstream.on('error', () => { res.writeHead(502); res.end('Backend unavailable'); });
        req.pipe(upstream);
      });
      proxy.listen(0, '127.0.0.1');
      await once(proxy, 'listening');
      const origin = `http://127.0.0.1:${proxy.address().port}`;
      const context = await browser.newContext({ baseURL: origin });
      t.after(async () => {
        await context.close();
        await new Promise((resolve) => proxy.close(resolve));
      });

      const health = await fetch(`${backend}/healthz`);
      assert.deepEqual(await health.json(), { status: 'ok' });
      for (const entry of [`${prefix}/`, `${prefix}/index.html`]) {
        const response = await context.request.get(entry);
        assert.equal(response.status(), 200);
        assert.equal(response.headers()['cache-control'], 'no-cache', 'HTML must revalidate before reuse');
        const html = await response.text();
        assert.ok(html.includes(`<base href="${prefix}/">`));
        assert.ok(response.headers().etag, 'HTML revalidation needs a validator');
        const revalidated = await context.request.get(entry, { headers: { 'If-None-Match': response.headers().etag } });
        assert.equal(revalidated.status(), 304);
        assert.equal(revalidated.headers()['cache-control'], 'no-cache');
        const assets = [...html.matchAll(/(?:src|href)="([^"\s]*assets\/[^"\s]+\.(?:js|css))"/g)].map((match) => match[1]);
        assert.ok(assets.some((asset) => asset.endsWith('.js')), 'HTML must reference the production JavaScript');
        assert.ok(assets.some((asset) => asset.endsWith('.css')), 'HTML must reference the production stylesheet');
        for (const asset of assets) {
          const url = new URL(asset, `${origin}${prefix}/`);
          assert.ok(url.pathname.startsWith(`${prefix}/assets/`));
          const assetResponse = await context.request.get(url.href);
          assert.equal(assetResponse.status(), 200);
          assert.equal(assetResponse.headers()['cache-control'], 'public, max-age=31536000, immutable');
        }
      }
      if (prefix) {
        assert.equal(await (await context.request.get('/')).text(), 'Another app owns this path');
      }

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      // No trailing slash, plus a query: URLs must come from the explicit base,
      // rather than accidentally resolving relative to the current page URL.
      await page.goto(`${prefix || '/'}?source=deployment-test`);
      await page.getByRole('heading', { name: `Welcome to ${brand.name}` }).waitFor();
      assert.equal(await page.evaluate(() => document.baseURI), `${origin}${prefix}/`);
      assert.equal(await page.evaluate(() => [...document.styleSheets].some((sheet) =>
        sheet.href?.startsWith(location.origin) && sheet.cssRules.length > 0)), true);

      // Chrome must discover an installable manifest inside this deployment's
      // public mount, including when a proxy strips the prefix upstream.
      const manifest = await page.evaluate(async () => {
        const { href: url } = document.querySelector('link[rel="manifest"]');
        return { url, data: await (await fetch(url)).text() };
      });
      assert.equal(manifest.url, `${origin}${prefix}/manifest.webmanifest`);
      const metadata = JSON.parse(manifest.data);
      assert.equal(metadata.short_name, brand.name);
      assert.equal(metadata.display, 'standalone');
      for (const field of ['start_url', 'scope']) {
        assert.equal(new URL(metadata[field], manifest.url).href, `${origin}${prefix}/`, field);
      }
      // With no explicit id the browser uses the resolved start URL. Explicit
      // ids resolve against its origin, not the manifest's directory.
      const startUrl = new URL(metadata.start_url, manifest.url);
      const appId = metadata.id === undefined ? startUrl.href : new URL(metadata.id, startUrl.origin).href;
      assert.equal(appId, `${origin}${prefix}/`);
      for (const icon of metadata.icons) {
        const url = new URL(icon.src, manifest.url).href;
        assert.ok(url.startsWith(`${origin}${prefix}/icons/`));
        const response = await context.request.get(url);
        assert.equal(response.status(), 200);
        assert.match(response.headers()['content-type'], /^image\/png/);
        const dimensions = await page.evaluate(async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          return `${image.naturalWidth}x${image.naturalHeight}`;
        }, url);
        assert.equal(dimensions, icon.sizes);
      }
      // Only Chromium reports how it judged the manifest.
      if (browserName === 'chromium') {
        const session = await context.newCDPSession(page);
        const parsed = await session.send('Page.getAppManifest');
        assert.equal(parsed.url, manifest.url);
        assert.deepEqual(parsed.errors, []);
        const installability = await session.send('Page.getInstallabilityErrors');
        // Playwright's isolated contexts are incognito; ignore only that browser
        // mode restriction while enforcing every app installation requirement.
        assert.deepEqual(installability.installabilityErrors.filter(({ errorId }) => errorId !== 'in-incognito'), []);
        await session.detach();
      }

      await page.getByRole('group', { name: 'Account access' }).getByRole('button', { name: 'Create Account' }).click();
      const signup = page.getByRole('form', { name: 'Create account', exact: true });
      await signup.getByLabel('Username', { exact: true }).fill('path-test');
      await signup.getByLabel('Password', { exact: true }).fill('test-password');
      await signup.getByRole('button', { name: 'Create Account', exact: true }).click();
      await page.locator('.mindmap-node').first().waitFor();

      await page.getByRole('button', { name: 'Projects', exact: true }).click();
      const switcher = page.locator('#project-switcher');
      await switcher.getByRole('button', { name: 'New project', exact: true }).click();
      await switcher.getByLabel('New project name', { exact: true }).fill('Deployment check');
      await switcher.getByRole('button', { name: 'Create project', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('header .project-current-name')?.textContent === 'Deployment check');
      await page.reload();
      await page.locator('.mindmap-node').first().waitFor();
      assert.equal(await page.locator('header .project-current-name').innerText(), 'Deployment check');

      await page.getByRole('button', { name: 'Settings and account' }).click();
      await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
      const signin = page.getByRole('form', { name: 'Sign in', exact: true });
      await signin.getByLabel('Username', { exact: true }).fill('path-test');
      await signin.getByLabel('Password', { exact: true }).fill('test-password');
      await signin.getByRole('button', { name: 'Sign In', exact: true }).click();
      await page.locator('.mindmap-node').first().waitFor();
      assert.equal(await page.locator('header .project-current-name').innerText(), 'Deployment check');
      for (const apiPath of ['/auth/config', '/auth/signup', '/auth/me', '/auth/logout', '/auth/login', '/maps']) {
        assert.ok(incomingPaths.includes(`${prefix}/api${apiPath}`), apiPath);
      }
      assert.ok(incomingPaths.some((path) => path.startsWith(`${prefix}/assets/`) && path.endsWith('.js')));
      assert.ok(incomingPaths.some((path) => path.startsWith(`${prefix}/assets/`) && path.endsWith('.css')));
      assert.deepEqual(escapedPaths, [], 'The app must never send asset or API requests to the other app');
      assert.deepEqual(errors, []);
    });
  }
  assert.equal(buildDigest(), originalBuild, 'All deployments must use the identical, unmodified build');
});
