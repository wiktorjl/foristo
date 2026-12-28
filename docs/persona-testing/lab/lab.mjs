#!/usr/bin/env node
/* global process, console, setTimeout, fetch, URL */
// Persona lab: one isolated Foristo server + one live browser per persona.
// node lab.mjs start <persona> | run <persona> <file.js|-> | snap <persona> [device] | status <persona> | restart-server <persona> | stop <persona>
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LAB = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(LAB, '../../..');
const WORK = path.join(LAB, 'work');
const require = createRequire(path.join(REPO, 'package.json'));
const PERSONAS = {
  maya:   { n: 1, engine: 'chromium', devices: { main: { viewport: { width: 1440, height: 900 } } } },
  tomasz: { n: 2, engine: 'chromium', devices: { main: { phone: 'Galaxy S26' }, laptop: { viewport: { width: 1366, height: 768 } } } },
  renee:  { n: 3, engine: 'chromium', devices: { main: { viewport: { width: 1536, height: 864 } } } },
  daniel: { n: 4, engine: 'firefox',  devices: { main: { viewport: { width: 1366, height: 768 } } } },
  ingrid: { n: 5, engine: 'chromium', devices: { main: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 } } },
  arjun:  { n: 6, engine: 'chromium', devices: { main: { viewport: { width: 1680, height: 1050 } } } },
  lucia:  { n: 7, engine: 'chromium', devices: { main: { phone: 'iPhone 17e' } } },
  check:  { n: 9, engine: 'chromium', devices: { main: { viewport: { width: 1366, height: 768 } }, phone: { phone: 'Galaxy S26' } } },
  samir:  { n: 8, engine: 'chromium', devices: { main: { viewport: { width: 1366, height: 650 } }, phone: { phone: 'Galaxy S26' } } },
};
const [cmd, persona, arg] = process.argv.slice(2);
const problems = [];
const spec = PERSONAS[persona];
if (!spec) { console.error('persona must be one of', Object.keys(PERSONAS).join(', ')); process.exit(2); }
const dir = path.join(WORK, persona);
const appPort = 4100 + spec.n, ctlPort = 4200 + spec.n;

const call = (route, body = '') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: ctlPort, path: route, method: 'POST' }, (res) => {
    let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => resolve(text));
  });
  req.on('error', () => reject(new Error(`lab for ${persona} is not running; use: start ${persona}`)));
  req.end(body);
});

if (cmd === 'daemon') await daemon();
else if (cmd === 'start') {
  fs.mkdirSync(dir, { recursive: true });
  try { console.log(await call('/status')); process.exit(0); } catch { /* not running yet */ }
  const filesDir = path.join(WORK, `${persona}-files`);
  const fixture = path.join(LAB, '../fixtures', `${persona}.mjs`);
  if (!fs.existsSync(filesDir) && fs.existsSync(fixture)) {
    if (spawnSync(process.execPath, [fixture, filesDir], { stdio: 'inherit' }).status) process.exit(1);
  }
  const out = fs.openSync(path.join(dir, 'daemon.log'), 'a');
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'daemon', persona], { detached: true, stdio: ['ignore', out, out] }).unref();
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 500));
    try { console.log(await call('/status')); process.exit(0); } catch { /* still starting */ }
  }
  console.error('did not start; see', path.join(dir, 'daemon.log')); process.exit(1);
} else if (cmd === 'run') {
  const code = !arg || arg === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(arg, 'utf8');
  console.log(await call('/run', code));
} else if (cmd === 'snap') console.log(await call(`/snap?device=${arg || 'main'}`));
else if (['stop', 'status', 'restart-server'].includes(cmd)) console.log(await call(`/${cmd}`));
else { console.error('unknown command'); process.exit(2); }

function problemsLog(e) { problems.push(`lab: ${String(e?.message || e).slice(0, 300)}`); }

async function daemon() {
  // A tester's own event handler must not take the browser down with it.
  process.on('uncaughtException', (e) => problemsLog(e)); process.on('unhandledRejection', (e) => problemsLog(e));
  const pw = require('playwright-core');
  const { phones } = await import(path.join(REPO, 'tests/helpers/phones.mjs'));
  let server;
  const startServer = async () => {
    server = spawn(process.execPath, [path.join(REPO, 'server/index.js')], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, PORT: String(appPort), TURBO_DB_PATH: path.join(dir, 'app.db'), TURBO_ASSET_DIR: path.join(dir, 'assets'),
        TURBO_BACKUP_DIR: path.join(dir, 'backups'), TURBO_SEED_DEMO: '0', VITE_DEV: 'false', NODE_ENV: 'production' } });
    for (let i = 0; i < 60; i += 1) {
      try { if ((await fetch(`http://localhost:${appPort}/`)).ok) return; } catch { /* starting */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('app server did not start');
  };
  await startServer();
  const browser = spec.engine === 'firefox' ? await pw.firefox.launch()
    : await pw.chromium.launch({ executablePath: process.env.TURBO_BROWSER_EXECUTABLE || '/usr/bin/chromium', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const devices = {};
  const openDevice = async (name) => {
    const { phone, ...options } = spec.devices[name] || spec.devices.main;
    const profile = phone ? phones[phone] : options;
    const { defaultBrowserType, ...rest } = profile;
    const context = await browser.newContext({ baseURL: `http://localhost:${appPort}`, acceptDownloads: true, ...rest,
      ...(spec.engine === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write', 'microphone'] } : {}) });
    const page = await context.newPage();
    watch(name, page); context.on('page', (p) => watch(name, p));
    devices[name] = { context, page };
    await page.goto('/');
    return devices[name];
  };
  const watch = (name, page) => {
    if (page.watched) return; page.watched = true;
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => problems.push(`[${name}] page error: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`[${name}] console: ${m.text().slice(0, 300)}`); });
    page.on('dialog', (d) => { problems.push(`[${name}] browser dialog accepted: ${d.message()}`); d.accept().catch(() => {}); });
  };
  for (const name of Object.keys(spec.devices)) await openDevice(name);
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  const AsyncFunction = (async () => {}).constructor;
  const store = {};
  const snapshot = async (name) => {
    const { page } = devices[name];
    return `URL ${page.url()}\n${await page.locator('body').ariaSnapshot()}`;
  };
  http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const url = new URL(req.url, 'http://x');
    const lines = [];
    const log = (...values) => lines.push(values.map((v) => typeof v === 'string' ? v : JSON.stringify(v, null, 1)).join(' '));
    try {
      if (url.pathname === '/status') log(`${persona}: app http://localhost:${appPort} · ${spec.engine} ${browser.version()} · devices: ${Object.keys(devices).join(', ')} · files: ${dir}`);
      else if (url.pathname === '/snap') log(await snapshot(url.searchParams.get('device')));
      else if (url.pathname === '/restart-server') { server.kill(); await new Promise((r) => server.once('exit', r)); await startServer(); log('server restarted, same data'); }
      else if (url.pathname === '/stop') {
        res.end('stopped'); await browser.close(); server.kill(); process.exit(0);
      } else if (url.pathname === '/run') {
        const { page, context } = devices.main;
        const shot = async (name, target = devices.main.page) => {
          const file = path.join(dir, 'shots', `${name}.png`); await target.screenshot({ path: file, scale: 'css' }); log(`screenshot ${file}`); return file;
        };
        const work = new AsyncFunction('page', 'context', 'devices', 'openDevice', 'log', 'shot', 'snap', 'store', 'dir', 'fs', 'path', body)(
          page, context, devices, openDevice, log, shot, (n = 'main') => snapshot(n), store, dir, fs, path);
        const result = await Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error('step took longer than 100 s')), 100000))]);
        if (result !== undefined) log('returned', result);
      } else log('unknown route');
    } catch (error) { log(`ERROR ${error.message.slice(0, 1800)}`); }
    if (problems.length) log('--- problems since last call\n' + problems.splice(0).join('\n'));
    res.end(lines.join('\n') || 'ok');
  }).listen(ctlPort, '127.0.0.1');
}
