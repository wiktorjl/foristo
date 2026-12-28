import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { encodeIcns, encodeIco, ICNS_TYPES, ICO_SIZES, LINUX_SIZES } from '../scripts/generate-desktop-icons.mjs';
import { APP_INPUTS, FRONTEND_PACKAGES, appManifest, builderConfig, dependencyTarget, dropEmptySigningVariables, macSigning, retryWhileBusy } from '../scripts/package-desktop-app.mjs';
import { brand } from '../shared/branding.mjs';

const require = createRequire(import.meta.url);
const repository = fileURLToPath(new URL('../', import.meta.url));
const ACCESS_KEY = 'k'.repeat(43);

function temporaryDatabase(t) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-desktop-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  Object.assign(process.env, { TURBO_ASSET_DIR: join(directory, 'uploads'), TURBO_SEED_DEMO: '0' });
  const { createDatabase } = require('../server/db.js');
  const db = createDatabase(join(directory, 'turbo.db'));
  t.after(() => db.close());
  return db;
}

async function listen(t, app) {
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('with an access key the server answers only requests that carry it', async (t) => {
  const { createApp } = require('../server/index.js');
  const origin = await listen(t, createApp({ db: temporaryDatabase(t), accessKey: ACCESS_KEY }).app);
  for (const path of ['/healthz', '/api/auth/config', '/']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 403, `${path} without the key`);
    const wrong = await fetch(`${origin}${path}`, { headers: { 'X-Turbo-Access-Key': `${ACCESS_KEY.slice(1)}x` } });
    assert.equal(wrong.status, 403, `${path} with another key`);
  }
  const allowed = await fetch(`${origin}/api/auth/config`, { headers: { 'X-Turbo-Access-Key': ACCESS_KEY } });
  assert.equal(allowed.status, 200);
  const signup = await fetch(`${origin}/api/auth/signup`, { method: 'POST',
    headers: { 'X-Turbo-Access-Key': ACCESS_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'desktop', password: 'desktop-password' }) });
  assert.equal(signup.status, 201, 'The key does not interfere with the API');
});

test('without an access key the server stays open, and a short key is refused', async (t) => {
  const { createApp } = require('../server/index.js');
  const db = temporaryDatabase(t);
  const origin = await listen(t, createApp({ db }).app);
  assert.equal((await fetch(`${origin}/healthz`)).status, 200);
  assert.throws(() => createApp({ db, accessKey: 'short' }), /at least 32 characters/);
});

test('startServer listens on the host and port it is given', async (t) => {
  const { startServer } = require('../server/index.js');
  const server = await startServer({ db: temporaryDatabase(t), host: '127.0.0.1', port: 0, accessKey: ACCESS_KEY });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  assert.ok(port > 0);
  assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`, { headers: { 'X-Turbo-Access-Key': ACCESS_KEY } })).status, 200);
});

// PNG width and height from the IHDR chunk.
function pngSize(png) {
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

function readIcns(file) {
  assert.equal(file.toString('ascii', 0, 4), 'icns');
  assert.equal(file.readUInt32BE(4), file.length, 'The header gives the file length');
  const elements = new Map();
  for (let offset = 8; offset < file.length;) {
    const length = file.readUInt32BE(offset + 4);
    elements.set(file.toString('ascii', offset, offset + 4), file.subarray(offset + 8, offset + length));
    offset += length;
  }
  return elements;
}

function readIco(file) {
  assert.deepEqual([file.readUInt16LE(0), file.readUInt16LE(2)], [0, 1], 'ICO header');
  return Array.from({ length: file.readUInt16LE(4) }, (unused, index) => {
    const entry = 6 + 16 * index;
    const size = file.readUInt8(entry) || 256;
    assert.equal(file.readUInt8(entry + 1) || 256, size, 'Square image');
    const offset = file.readUInt32LE(entry + 12);
    return { size, png: file.subarray(offset, offset + file.readUInt32LE(entry + 8)) };
  });
}

test('the desktop icons hold a PNG of the declared size for every macOS, Windows and Linux slot', () => {
  const icns = readIcns(readFileSync(join(repository, 'desktop/icons/icon.icns')));
  assert.deepEqual([...icns.keys()], ICNS_TYPES.map(([type]) => type));
  for (const [type, size] of ICNS_TYPES) assert.deepEqual(pngSize(icns.get(type)), [size, size], type);

  const ico = readIco(readFileSync(join(repository, 'desktop/icons/icon.ico')));
  assert.deepEqual(ico.map(({ size }) => size), ICO_SIZES);
  for (const { size, png } of ico) assert.deepEqual(pngSize(png), [size, size], `${size} px`);

  for (const size of LINUX_SIZES) {
    assert.deepEqual(pngSize(readFileSync(join(repository, `desktop/icons/png/${size}x${size}.png`))), [size, size]);
  }
});

test('the icon encoders write the directory each format expects', () => {
  const png = (size) => {
    const bytes = Buffer.alloc(32);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    bytes.writeUInt32BE(size, 16);
    bytes.writeUInt32BE(size, 20);
    return bytes;
  };
  const ico = readIco(encodeIco([{ size: 16, png: png(16) }, { size: 256, png: png(256) }]));
  assert.deepEqual(ico.map(({ size, png: image }) => [size, pngSize(image)[0]]), [[16, 16], [256, 256]]);
  const icns = readIcns(encodeIcns(new Map(ICNS_TYPES.map(([, size]) => [size, png(size)]))));
  assert.equal(icns.size, ICNS_TYPES.length);
});

test('the packaged app runs the server, shared code, frontend build and changelog the container runs', () => {
  const recipe = readFileSync(join(repository, 'Containerfile'), 'utf8');
  const runtime = recipe.slice(recipe.indexOf('AS runtime'));
  // The build stage's dist/ is listed explicitly; package files and admin scripts are not app files.
  const copied = runtime.split('\n').filter((line) => line.startsWith('COPY ') && !line.includes('--from='))
    .flatMap((line) => line.split(/\s+/).slice(1, -1)).filter((input) => !input.startsWith('package') && !input.startsWith('scripts/'));
  for (const input of [...copied, 'dist']) assert.ok(APP_INPUTS.includes(input), `The desktop app packages ${input}`);
  for (const input of APP_INPUTS.filter((name) => name !== 'dist')) assert.ok(existsSync(join(repository, input)), input);
});

test('the packaged app manifest starts the Electron shell and keeps only server dependencies', () => {
  const root = JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8'));
  const manifest = appManifest(root, `${root.version}-pre.gabc1234`);
  assert.equal(manifest.main, 'desktop/main.cjs');
  assert.equal(manifest.version, `${root.version}-pre.gabc1234`);
  assert.equal(manifest.productName, brand.name);
  assert.ok(manifest.homepage, 'Linux packages need a homepage');
  assert.deepEqual(Object.keys(manifest.dependencies).sort(),
    Object.keys(root.dependencies).filter((name) => !FRONTEND_PACKAGES.includes(name)).sort());
  assert.ok(manifest.dependencies.sharp && manifest.dependencies.express);
});

test('each platform gets its own sharp build and macOS signing that can launch', () => {
  assert.deepEqual(dependencyTarget('linux', 'arm64'), ['--os=linux', '--cpu=wasm32']);
  assert.deepEqual(dependencyTarget('darwin', 'arm64'), ['--os=darwin', '--cpu=arm64']);
  assert.deepEqual(dependencyTarget('win32', 'x64'), ['--os=win32', '--cpu=x64']);

  assert.deepEqual(macSigning({ onMac: true, env: {} }), { identity: '-', hardenedRuntime: false, notarize: false });
  assert.deepEqual(macSigning({ onMac: true, env: { CSC_NAME: 'Developer ID Application: Example' } }), { hardenedRuntime: true, forceCodeSigning: true });
  assert.deepEqual(macSigning({ onMac: false, env: { CSC_NAME: 'Developer ID Application: Example' } }), { identity: null, hardenedRuntime: false });

  const config = builderConfig({ outputDirectory: 'release/app', electronVersion: '1.0.0', signing: macSigning({ onMac: true, env: {} }) });
  assert.equal(config.mac.identity, '-');
  assert.match(config.mac.extendInfo.NSMicrophoneUsageDescription, /voice notes/);
  for (const file of [config.mac.icon, config.mac.entitlements, config.win.icon, config.linux.icon]) assert.ok(existsSync(file), file);
});

test('signing secrets that are not configured leave a build unsigned, and a certificate must be used', () => {
  const env = dropEmptySigningVariables({ CSC_LINK: '', CSC_KEY_PASSWORD: '', WIN_CSC_LINK: ' ', APPLE_ID: '', PATH: '', CSC_NAME: 'Example' });
  assert.deepEqual(env, { PATH: '', CSC_NAME: 'Example' });

  const config = (variables) => builderConfig({ outputDirectory: 'release/app', electronVersion: '1.0.0', env: variables,
    signing: macSigning({ onMac: true, env: variables }) });
  assert.equal(config({}).win.forceCodeSigning, false);
  assert.equal(config({}).mac.forceCodeSigning, undefined);
  assert.equal(config({ WIN_CSC_LINK: 'certificate.pfx' }).win.forceCodeSigning, true);
  assert.equal(config({ CSC_LINK: 'certificate.p12' }).mac.forceCodeSigning, true);
});

test('each platform builds only the installers people download', () => {
  const config = builderConfig({ outputDirectory: 'release/app', electronVersion: '1.0.0' });
  assert.deepEqual([config.mac.target, config.win.target, config.linux.target], [['dmg'], ['nsis'], ['AppImage', 'deb']]);
  assert.equal(config.dmg.writeUpdateInfo, false);
  assert.equal(config.nsis.differentialPackage, false);
});

test('a disk image that macOS keeps busy is built again, and other failures are not repeated', async () => {
  const failing = (message, failures) => {
    let calls = 0;
    const build = async () => {
      calls += 1;
      if (calls <= failures) throw new Error(message);
      return 'built';
    };
    return { build, calls: () => calls };
  };
  const busy = 'dmgbuild process failed 1\nhdiutil: couldn\'t eject "disk20" - Resource busy';
  const recovers = failing(busy, 2);
  assert.equal(await retryWhileBusy(recovers.build, { wait: 0 }), 'built');
  assert.equal(recovers.calls(), 3);
  const stuck = failing(busy, 9);
  await assert.rejects(retryWhileBusy(stuck.build, { wait: 0 }), /Resource busy/);
  assert.equal(stuck.calls(), 3);
  const broken = failing('The certificate has expired.', 9);
  await assert.rejects(retryWhileBusy(broken.build, { wait: 0 }), /expired/);
  assert.equal(broken.calls(), 1);
});
