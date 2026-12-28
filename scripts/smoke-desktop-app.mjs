import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { openProjectExport, openProjectImport } from '../tests/helpers/projectActions.mjs';
import { brand } from '../shared/branding.mjs';

// Launches the desktop app and checks it end to end: the window and its
// forwarding to the server, uploads and thumbnails, the server refusing
// requests that do not come from the window, links opening in the browser,
// recovery from a crashed page, a single running copy, a clean shutdown, and a
// second launch that keeps the session and the data.
//
// Without --executable it runs the app from this checkout (`npm run
// test:desktop-app` builds the frontend first); --executable runs a packaged
// build's binary instead. Every other argument goes to Electron, for example
// --no-sandbox where Chromium's sandbox is unavailable (containers, some CI
// runners) and --ozone-platform=headless on Linux without a display.

const repository = fileURLToPath(new URL('../', import.meta.url));
const desktop = join(repository, 'desktop');

function parseArguments(args) {
  let executable = null;
  const electronArgs = [];
  while (args.length) {
    const arg = args.shift();
    if (arg === '--executable' && args[0]) executable = resolve(args.shift());
    else electronArgs.push(arg);
  }
  return { executable, electronArgs };
}

async function until(read, message, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(message);
    await new Promise((done) => setTimeout(done, 100));
  }
}

export async function smokeDesktopApp({ executable = null, electronArgs = [] } = {}) {
  const userData = mkdtempSync(join(tmpdir(), 'turbo-desktop-smoke-'));
  const env = { ...process.env, TURBO_DESKTOP_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  const command = executable
    ? { executablePath: executable, args: electronArgs }
    : { executablePath: createRequire(join(desktop, 'package.json'))('electron'), args: [...electronArgs, desktop] };
  // Without chromiumSandbox, Playwright turns the sandbox off on Linux.
  const sandboxed = !electronArgs.includes('--no-sandbox');
  // What the app prints, shown only when a check fails.
  let printed = '';
  let running = null;
  const launch = async () => {
    const launched = await electron.launch({ ...command, env, chromiumSandbox: sandboxed });
    running = launched.process();
    for (const stream of [running.stdout, running.stderr]) stream?.on('data', (data) => { printed = `${printed}${data}`.slice(-8000); });
    return launched;
  };
  // An app that cannot quit, for example behind a message nobody answers, would
  // otherwise keep this test waiting and hide the failure before it.
  const quit = async (launched) => {
    const child = launched.process();
    let timer;
    const stuck = new Promise((resolve) => { timer = setTimeout(resolve, 30_000, true); });
    const failed = await Promise.race([launched.close().then(() => false), stuck]);
    clearTimeout(timer);
    if (!failed) return;
    child.kill('SIGKILL');
    throw new Error('The app did not quit within 30 seconds.');
  };
  const signedIn = (window) => window.getByRole('button', { name: 'Settings and account', exact: true }).waitFor({ timeout: 30_000 });

  try {
    const first = await launch();
    let mapId;
    let failure = null;
    try {
      const window = await first.firstWindow();
      await window.waitForLoadState('domcontentloaded');
      assert.equal(window.url(), 'turbo://app/', 'The window shows the app at its fixed origin');
      assert.equal(await first.evaluate(({ app }) => app.commandLine.hasSwitch('no-sandbox')), !sandboxed, 'Chromium runs in its sandbox');
      await window.getByRole('form', { name: 'Create account' }).or(window.getByRole('form', { name: 'Sign in' })).waitFor();

      const session = await window.evaluate(async () => {
        const response = await fetch('api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'desktop', password: 'desktop-password' }) });
        const body = await response.json();
        localStorage.setItem('turbo_auth_token', body.token);
        return { status: response.status, token: body.token };
      });
      assert.equal(session.status, 201, 'Sign-up works through the window');
      await window.reload();
      await signedIn(window);

      const result = await window.evaluate(async (token) => {
        const auth = { Authorization: `Bearer ${token}` };
        const { maps } = await (await fetch('api/maps?view=metadata', { headers: auth })).json();
        const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 900 });
        const context = canvas.getContext('2d');
        context.fillStyle = '#c0f';
        context.fillRect(0, 0, 1200, 900);
        const png = await new Promise((done) => canvas.toBlob(done, 'image/png'));
        // The app uploads with XMLHttpRequest for its progress events.
        const upload = await new Promise((done, fail) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `api/maps/${maps[0].id}/assets`);
          xhr.setRequestHeader('Authorization', auth.Authorization);
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.setRequestHeader('X-File-Name', 'swatch.png');
          xhr.onload = () => done({ status: xhr.status, body: JSON.parse(xhr.responseText) });
          xhr.onerror = () => fail(new Error('Upload failed.'));
          xhr.send(png);
        });
        const thumbnail = await fetch(`api/maps/${maps[0].id}/assets/${upload.body.asset.id}/thumbnail`, { headers: auth });
        // Saves made while the window is hidden use keepalive requests.
        const keepalive = await fetch('api/auth/me', { headers: auth, keepalive: true });
        return { mapId: maps[0].id, uploaded: upload.status, bytes: png.size, stored: upload.body.asset.size,
          thumbnailType: thumbnail.headers.get('content-type'), thumbnailBytes: (await thumbnail.arrayBuffer()).byteLength,
          keepalive: keepalive.status };
      }, session.token);
      mapId = result.mapId;
      assert.equal(result.uploaded, 201, 'An upload streams through to the server');
      assert.equal(result.stored, result.bytes, 'The server stores every uploaded byte');
      assert.equal(result.thumbnailType, 'image/webp', 'The server renders image thumbnails');
      assert.ok(result.thumbnailBytes > 0);
      assert.equal(result.keepalive, 200, 'keepalive requests reach the server');

      // Export and import work through the window as in a browser: Electron
      // shows a save dialog for the download, answered here.
      const exported = join(userData, 'exported.opml');
      await first.evaluate(({ session }, target) => {
        globalThis.downloads = [];
        session.defaultSession.once('will-download', (event, item) => {
          item.setSavePath(target);
          item.once('done', (_event, state) => globalThis.downloads.push({ state, name: item.getFilename() }));
        });
      }, exported);
      await openProjectExport(window);
      await window.getByRole('dialog', { name: 'Export project', exact: true }).getByRole('button', { name: 'Download OPML' }).click();
      const [download] = await until(async () => {
        const finished = await first.evaluate(() => globalThis.downloads);
        return finished.length && finished;
      }, 'The export was not saved.', 30_000);
      assert.equal(download.state, 'completed');
      assert.match(download.name, /\.opml$/);
      assert.match(readFileSync(exported, 'utf8'), /<\/opml>\s*$/, 'The saved export is complete');
      await openProjectImport(window);
      const importing = window.getByRole('dialog', { name: 'Import project', exact: true });
      await importing.getByLabel(/^Xmind, MindManager/).setInputFiles(exported);
      await importing.getByRole('button', { name: 'Import project' }).click();
      await importing.waitFor({ state: 'detached', timeout: 30_000 });
      const projects = await window.evaluate(async (token) => (await (await fetch('api/maps?view=metadata', { headers: { Authorization: `Bearer ${token}` } })).json()).maps.length, session.token);
      assert.equal(projects, 2, 'The exported project imports again');

      // Only the window may use the server: requests without the launch key
      // fail, and the port is not open to the network.
      const port = Number(/running at http:\/\/localhost:(\d+)/.exec(readFileSync(join(userData, 'logs', 'server.log'), 'utf8'))?.[1]);
      assert.ok(port > 0, 'The server log names its port');
      assert.equal((await fetch(`http://127.0.0.1:${port}/api/auth/config`)).status, 403);
      assert.equal((await fetch(`http://127.0.0.1:${port}/api/auth/config`, { headers: { 'X-Turbo-Access-Key': 'x'.repeat(43) } })).status, 403);
      const lan = Object.values(networkInterfaces()).flat().find((address) => address && !address.internal && address.family === 'IPv4');
      if (lan) await assert.rejects(fetch(`http://${lan.address}:${port}/healthz`), 'The server listens on loopback only');

      // Closing while saves are unfinished asks first, and staying keeps the window.
      await first.evaluate(({ dialog }) => {
        globalThis.unloadPrompts = [];
        dialog.showMessageBoxSync = (...args) => { globalThis.unloadPrompts.push(args.at(-1).message); return 0; };
      });
      // Chromium honours beforeunload only after the person has interacted with the page.
      const middle = await window.evaluate(() => ({ x: innerWidth / 2, y: innerHeight / 2 }));
      await window.mouse.click(middle.x, middle.y);
      await window.evaluate(() => {
        window.keepOpen = (event) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', window.keepOpen);
      });
      await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
      const prompts = await until(async () => {
        const messages = await first.evaluate(() => globalThis.unloadPrompts);
        return messages.length && messages;
      }, 'Closing with unfinished saves did not ask first.');
      assert.deepEqual(prompts, [`${brand.name} is still saving your changes.`]);
      assert.equal(first.windows().length, 1, 'Choosing to stay keeps the window open');
      await window.evaluate(() => window.removeEventListener('beforeunload', window.keepOpen));

      // Web links open in the default browser; nothing else leaves the app.
      await first.evaluate(({ shell }) => {
        globalThis.openedExternally = [];
        shell.openExternal = async (url) => { globalThis.openedExternally.push(url); };
      });
      await window.evaluate(() => {
        window.open('https://example.com/from-a-note', '_blank', 'noopener');
        window.open('file:///etc/passwd', '_blank', 'noopener');
      });
      await window.evaluate(() => { location.href = 'https://example.com/navigated'; });
      const opened = await until(async () => {
        const urls = await first.evaluate(() => globalThis.openedExternally);
        return urls.length >= 2 && urls;
      }, 'Links did not open in the browser.');
      assert.deepEqual(opened.sort(), ['https://example.com/from-a-note', 'https://example.com/navigated']);
      assert.equal(window.url(), 'turbo://app/', 'The window stays on the app');
      assert.equal(first.windows().length, 1, 'Links open no app windows');

      // A forgotten password can be replaced from the File menu.
      await first.evaluate(({ dialog, Menu }) => {
        globalThis.resetPrompts = [];
        dialog.showMessageBox = async (...args) => { globalThis.resetPrompts.push(args.at(-1).message); return { response: globalThis.resetPrompts.length === 1 ? 0 : 1 }; };
        Menu.getApplicationMenu().items.find((item) => item.label === 'File').submenu.items.find((item) => item.label === 'Reset Password…').click();
      });
      const resetPrompts = await until(async () => {
        const messages = await first.evaluate(() => globalThis.resetPrompts);
        return messages.length === 2 && messages;
      }, 'Resetting the password did not finish.');
      const password = /^The new password of “desktop” is (\S+)$/.exec(resetPrompts[1])?.[1];
      assert.ok(password, resetPrompts[1]);
      const signIns = await window.evaluate(async (passwords) => {
        const responses = [];
        for (const attempt of passwords) {
          const response = await fetch('api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'desktop', password: attempt }) });
          responses.push({ status: response.status, body: await response.json() });
        }
        localStorage.setItem('turbo_auth_token', responses[1].body.token);
        return { statuses: responses.map(({ status }) => status), administrator: responses[1].body.user.is_admin };
      }, ['desktop-password', password]);
      assert.deepEqual(signIns, { statuses: [401, 200], administrator: true }, 'The new password replaces the old one, and the first account is the administrator');
      await window.reload();
      await signedIn(window);

      // A second copy hands over to the running one and exits.
      const second = spawnSync(command.executablePath, command.args, { env, timeout: 30_000, stdio: 'ignore' });
      assert.equal(second.status, 0, 'A second copy exits');
      assert.equal(first.windows().length, 1, 'A second copy opens no window');

      // A crashed page offers to reload instead of leaving a blank window. Last,
      // because Playwright cannot use a page again after it crashed.
      await first.evaluate(({ BrowserWindow, dialog }) => {
        globalThis.crashPrompts = [];
        dialog.showMessageBox = async (...args) => { globalThis.crashPrompts.push(args.at(-1).message); return { response: 0 }; };
        BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();
      });
      await until(() => first.evaluate(({ BrowserWindow }) => {
        const { webContents } = BrowserWindow.getAllWindows()[0];
        return globalThis.crashPrompts.length === 1 && !webContents.isCrashed() && !webContents.isLoading()
          && webContents.executeJavaScript(`Boolean(document.querySelector('[aria-label="Settings and account"]'))`);
      }), 'A crashed window did not reload.', 30_000);
    } catch (error) {
      failure = error;
    }
    await quit(first).catch((error) => { failure ??= error; });
    if (failure) throw failure;
    // Quitting closes the server, which checkpoints and closes the database.
    assert.equal(existsSync(join(userData, 'data', 'turbo.db')), true, 'The database is in the app data folder');
    assert.equal(existsSync(join(userData, 'data', 'turbo.db-wal')), false, 'The database was closed cleanly');

    const relaunched = await launch();
    try {
      const window = await relaunched.firstWindow();
      await signedIn(window);
      const after = await window.evaluate(async (mapId) => {
        const auth = { Authorization: `Bearer ${localStorage.getItem('turbo_auth_token')}` };
        const { assets } = await (await fetch(`api/maps/${mapId}/assets`, { headers: auth })).json();
        const info = await (await fetch('api/app-info', { headers: auth })).json();
        return { assets: assets.map((asset) => asset.name), version: info.version, deployments: info.deployments.length };
      }, mapId);
      assert.deepEqual(after.assets, ['swatch.png'], 'Uploads persist across launches');
      const manifest = executable ? null : JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8'));
      if (manifest) assert.equal(after.version, manifest.version);
      else {
        assert.equal(after.version, await relaunched.evaluate(({ app }) => app.getVersion()), 'The About dialog reports the app version');
        assert.equal(after.deployments, 1, 'Restarting the same build records one deployment');
      }
    } catch (error) {
      failure = error;
    }
    await quit(relaunched).catch((error) => { failure ??= error; });
    if (failure) throw failure;
  } catch (error) {
    if (running?.exitCode === null) running.kill('SIGKILL');
    const log = join(userData, 'logs', 'server.log');
    if (printed) console.error(`The app printed:\n${printed}`);
    if (existsSync(log)) console.error(`The server logged:\n${readFileSync(log, 'utf8').slice(-8000)}`);
    throw error;
  } finally {
    // Windows can hold a closed app's files for a moment.
    rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await smokeDesktopApp(parseArguments(process.argv.slice(2)));
    console.log('Desktop app smoke test passed.');
  } catch (error) {
    console.error(`Desktop app smoke test failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}
