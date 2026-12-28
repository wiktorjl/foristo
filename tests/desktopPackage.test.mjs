import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { nextPatch } from '../scripts/check-release.mjs';
import { packageDesktop } from '../scripts/package-desktop.mjs';
import { brand } from '../shared/branding.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));

function fixture(t) {
  const temporary = mkdtempSync(join(tmpdir(), 'turbo-package-test-'));
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  const sourceDirectory = join(temporary, 'source');
  mkdirSync(sourceDirectory);
  for (const input of ['Containerfile', 'compose.yaml', '.dockerignore', '.env.example', 'package.json',
    'package-lock.json', 'vite.config.mjs', 'index.html', 'eslint.config.mjs', 'tsconfig.contracts.json', 'README.md', 'LICENSE', 'CHANGELOG.md', 'AGENTS.md', 'branding', 'docs', 'public', 'src', 'server', 'shared', 'scripts']) {
    cpSync(join(repository, input), join(sourceDirectory, input), { recursive: true });
  }
  return { temporary, sourceDirectory, outputDirectory: join(temporary, 'release') };
}

test('desktop archive round-trips build inputs and binary icons without local data or credentials', (t) => {
  const options = fixture(t);
  for (const [file, contents] of Object.entries({ '.env': 'PRIVATE_ENV', 'private.db': 'PRIVATE_DATABASE',
    'turbo.db.ai-key': 'PRIVATE_AI_KEY', 'uploads/private.txt': 'PRIVATE_UPLOAD', 'dist/private.txt': 'PRIVATE_BUILD',
    'server/private.sqlite-wal': 'PRIVATE_NESTED_DB', 'server/private.ai-key': 'PRIVATE_NESTED_KEY',
    'docs/.env.local': 'PRIVATE_NESTED_ENV', 'public/uploads/private.txt': 'PRIVATE_NESTED_UPLOAD' })) {
    const target = join(options.sourceDirectory, file);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, contents);
  }
  const { archive, checksum } = packageDesktop(options);
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  assert.equal(readFileSync(checksum, 'utf8'), `${digest}  ${basename(archive)}\n`);
  const extracted = join(options.temporary, 'extracted');
  mkdirSync(extracted);
  execFileSync('tar', ['-xzf', archive, '-C', extracted]);
  const { version } = JSON.parse(readFileSync(join(options.sourceDirectory, 'package.json')));
  const bundle = join(extracted, `${brand.slug}-desktop-${version}`);
  // Check the actual container recipe's local COPY inputs, including directories,
  // rather than relying only on the packager's list of expected filenames.
  const recipe = readFileSync(join(bundle, 'Containerfile'), 'utf8');
  for (const line of recipe.split('\n').filter((line) => line.startsWith('COPY ') && !line.includes('--from='))) {
    for (const input of line.split(/\s+/).slice(1, -1)) {
      assert.ok(existsSync(join(bundle, input)), `Missing container build input: ${input}`);
    }
  }
  for (const file of ['LICENSE', 'package-lock.json', 'public/icons/icon-512.png', 'branding/brand.json', 'docs/desktop.md', 'src/App.jsx', 'shared/ai.mjs']) {
    assert.deepEqual(readFileSync(join(bundle, file)), readFileSync(join(options.sourceDirectory, file)), file);
  }
  for (const file of ['.env', 'private.db', 'turbo.db.ai-key', 'uploads', 'dist', 'node_modules', '.git',
    'server/private.sqlite-wal', 'server/private.ai-key', 'docs/.env.local', 'public/uploads']) {
    assert.equal(existsSync(join(bundle, file)), false, `Private/local path in release: ${file}`);
  }
});

test('desktop packaging rejects source symlinks without publishing a partial release', (t) => {
  const options = fixture(t);
  const privateFile = join(options.temporary, 'private-key');
  writeFileSync(privateFile, 'PRIVATE_KEY_OUTSIDE_SOURCE');
  symlinkSync(privateFile, join(options.sourceDirectory, 'public', 'unexpected-link'));
  assert.throws(() => packageDesktop(options), /Refusing to package a symbolic link/);
  assert.equal(existsSync(options.outputDirectory), false);
});

test('an unmerged desktop bundle is labelled as a prerelease of the next version', (t) => {
  const options = fixture(t);
  const source = (file) => JSON.parse(readFileSync(join(options.sourceDirectory, file)));
  const { version } = source('package.json');
  const next = `${nextPatch(version)}-pre.gabc1234`;
  const { archive } = packageDesktop({ ...options, prerelease: 'pre.gabc1234' });
  assert.equal(basename(archive), `${brand.slug}-desktop-${next}.tar.gz`);
  const extracted = join(options.temporary, 'extracted');
  mkdirSync(extracted);
  execFileSync('tar', ['-xzf', archive, '-C', extracted]);
  const bundle = join(extracted, `${brand.slug}-desktop-${next}`);
  const manifest = JSON.parse(readFileSync(join(bundle, 'package.json')));
  const lock = JSON.parse(readFileSync(join(bundle, 'package-lock.json')));
  assert.equal(manifest.version, next);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[''].version, manifest.version);
  assert.deepEqual(lock.packages['node_modules/express'], source('package-lock.json').packages['node_modules/express']);
  assert.equal(source('package.json').version, version, 'the checkout is unchanged');
  assert.throws(() => packageDesktop({ ...options, prerelease: '../escape' }), /Invalid prerelease label/);
});
