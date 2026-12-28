import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { brand } from '../shared/branding.mjs';
import branding, { webManifest } from '../scripts/vite-branding.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const escapeHtml = (text) => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
const read = (file) => readFileSync(join(repository, file), 'utf8');

test('the brand sets every name, text and color the app uses', () => {
  for (const key of ['name', 'wordmark', 'slug', 'tagline', 'category', 'description']) {
    assert.ok(typeof brand[key] === 'string' && brand[key].trim(), key);
  }
  assert.equal(typeof brand.badge, 'string');
  assert.match(brand.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(brand.iconColors.length, 2);
  for (const color of [brand.backgroundColor, ...brand.iconColors]) assert.match(color, /^#[0-9a-f]{6}$/i);
});

test('the built page and web app manifest carry the brand', async () => {
  const html = read('dist/index.html');
  assert.doesNotMatch(html, /%BRAND_/);
  assert.ok(html.includes(`<title>${escapeHtml(`${brand.name} — ${brand.tagline}`)}</title>`));
  assert.deepEqual(JSON.parse(read('dist/manifest.webmanifest')), webManifest());
  for (const icon of webManifest().icons) {
    const { width, height } = await sharp(join(repository, 'dist', icon.src)).metadata();
    assert.equal(`${width}x${height}`, icon.sizes);
  }
  for (const [, file] of html.matchAll(/href="\.\/(icons\/[^"]+)"/g)) assert.ok(existsSync(join(repository, 'dist', file)), file);
});

test('brand texts cannot break out of the page markup', () => {
  const { handler } = branding().transformIndexHtml;
  assert.equal(handler('<title>%BRAND_TAGLINE% %BRAND_OTHER%</title>'),
    `<title>${escapeHtml(brand.tagline)} %BRAND_OTHER%</title>`);
});

// Text people read must take the name from the configuration. Identifiers such
// as X-Turbo-* are not branding, and two places name what older versions stored.
test('no source text spells out a product name', () => {
  const stored = [['server/seed.js', /function upgradeDemoDescriptionsToMarkdown[\s\S]*?\n}\n/, /\/\/ Matches samples .*\n/],
    ['desktop/main.cjs', /const DATA_FOLDER = 'Turbo';/]];
  const name = new RegExp(`(?<![-\\w])(?:Turbo|TURBO|${brand.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?!\\w)`);
  const files = execFileSync('git', ['ls-files', 'src', 'server', 'shared', 'scripts', 'desktop/*.cjs', 'public/*.md', 'index.html'], { cwd: repository, encoding: 'utf8' })
    .trim().split('\n').filter((file) => existsSync(join(repository, file)));
  assert.ok(files.length > 50);
  for (const file of files) {
    let text = read(file);
    for (const allowed of stored.find(([path]) => path === file)?.slice(1) || []) text = text.replace(allowed, '');
    const line = text.split('\n').find((candidate) => name.test(candidate));
    assert.equal(line, undefined, `${file} spells out a product name; use brand.name`);
  }
});

test('the server and desktop shell read the same brand as the browser bundle', () => {
  const require = createRequire(import.meta.url);
  assert.deepEqual({ ...require('../shared/branding.mjs').brand }, require('../branding/brand.json'));
});

// Electron derives this folder from the product name, so a rename without the
// pin would open an empty app beside the user's projects.
test('the desktop app keeps its data folder under any brand', () => {
  const main = read('desktop/main.cjs');
  assert.match(main, /const DATA_FOLDER = 'Turbo';/);
  assert.match(main, /setPath\('userData', path\.join\(app\.getPath\('appData'\), DATA_FOLDER\)\)/);
});
