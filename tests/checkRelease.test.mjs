import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkRelease } from '../scripts/check-release.mjs';
import { prepareRelease } from '../scripts/prepare-release.mjs';

const intro = '# Changelog\n\nNewest first.\n\n';
const shipped = `${intro}## 1.4.2 - 2026-11-20\n\n### Fixed\n\n- An older fix.\n`;

function release(version, { changelog = shipped, lockVersion = version } = {}) {
  return {
    packageJson: JSON.stringify({ name: 'turbo', version }),
    packageLock: JSON.stringify({ name: 'turbo', version: lockVersion, packages: { '': { name: 'turbo', version: lockVersion } } }),
    changelog
  };
}

const base = release('1.4.2');
const older = shipped.slice(intro.length);
const entry = '### Fixed\n\n- A new fix.\n';
const waiting = `${intro}## Unreleased\n\n${entry}\n${older}`;
const section = (version) => `${intro}## ${version} - 2026-11-25\n\n${entry}\n${older}`;
const errors = (head, against = base) => checkRelease({ head, base: against }).errors.join('\n');

test('an ordinary change keeps the version, and a release raises the patch by exactly one', () => {
  assert.equal(errors(release('1.4.2')), '');
  assert.equal(errors(release('1.4.3')), '');
  assert.match(errors(release('1.4.1')), /must not be lower than 1\.4\.2/);
  assert.match(errors(release('1.4.4')), /expected 1\.4\.3/);
});

test('a user-chosen major or minor release may reset the patch but never go backwards', () => {
  assert.equal(errors(release('1.5.0')), '');
  assert.equal(errors(release('2.0.0')), '');
  assert.match(errors(release('1.3.9')), /must not be lower/);
  assert.match(errors(release('1.5.0-beta.1')), /MAJOR\.MINOR\.PATCH/);
});

test('the lockfile root versions must match package.json', () => {
  assert.match(checkRelease({ head: release('1.4.3', { lockVersion: '1.4.2' }), base }).errors.join('\n'), /package-lock\.json/);
});

test('the first push of a repository checks only the checkout itself', () => {
  assert.deepEqual(checkRelease({ head: release('1.4.2') }).errors, []);
  assert.match(checkRelease({ head: release('1.4.2', { lockVersion: '1.4.1' }) }).errors.join('\n'), /package-lock\.json/);
  assert.match(checkRelease({ head: release('1.4.2-beta.1') }).errors.join('\n'), /MAJOR\.MINOR\.PATCH/);
});

test('an ordinary change adds changelog entries only under Unreleased', () => {
  assert.equal(errors(release('1.4.2', { changelog: waiting })), '');
  assert.equal(errors(release('1.4.2', { changelog: shipped.replace('Newest first.', 'The newest is first.') })), '');
  assert.match(errors(release('1.4.2', { changelog: section('1.4.3') })), /must stay as they are/);
  // Git merges an entry written before a release into the section that release renamed.
  const released = release('1.4.3', { changelog: section('1.4.3') });
  const late = section('1.4.3').replace('- A new fix.', '- A new fix.\n- A late fix.');
  assert.match(errors(release('1.4.3', { changelog: late }), released), /must stay as they are/);
  const buried = `${section('1.4.3')}\n## Unreleased\n\n- A fix.\n`;
  assert.match(errors(release('1.4.3', { changelog: buried }), released), /above all versions/);
});

test('a release turns the Unreleased section into its own', () => {
  const pending = release('1.4.2', { changelog: waiting });
  assert.equal(errors(release('1.4.3', { changelog: section('1.4.3') }), pending), '');
  assert.match(errors(release('1.4.3', { changelog: waiting }), pending), /rename "## Unreleased"/);
  assert.match(errors(release('1.4.3'), pending), /must be headed "## 1\.4\.3 - /);
  assert.match(errors(release('1.4.3', { changelog: section('1.4.4') }), pending), /must be headed/);
  assert.match(errors(release('1.4.3', { changelog: section('1.4.3').replace('An older fix', 'Another fix') }), pending), /must stay as they are/);
});

test('preparing a release raises the version everywhere and dates the changelog', () => {
  const options = { date: new Date('2026-11-25T23:59:00Z') };
  const prepared = prepareRelease(release('1.4.2', { changelog: waiting }), options);
  assert.equal(prepared.version, '1.4.3');
  assert.equal(prepared.changelog, section('1.4.3'));
  assert.equal(JSON.parse(prepared.packageJson).version, '1.4.3');
  const lock = JSON.parse(prepared.packageLock);
  assert.deepEqual([lock.version, lock.packages[''].version], ['1.4.3', '1.4.3']);
  assert.equal(prepareRelease(release('1.4.2'), options).changelog, shipped, 'no entries, no section');
  assert.equal(prepareRelease(release('1.4.2'), { ...options, version: '2.0.0' }).version, '2.0.0');
  for (const version of ['1.4.2', '1.4.1', '1.4.9', 'v1.4.3', '']) {
    assert.throws(() => prepareRelease(release('1.4.2'), { ...options, version }), undefined, version);
  }
});

test('version publication distinguishes an absent manifest from a failed registry read', { skip: process.platform === 'win32' }, (t) => {
  const script = fileURLToPath(new URL('../scripts/publish-image.sh', import.meta.url));
  const directory = mkdtempSync(join(tmpdir(), 'turbo-publish-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  // Stands in for skopeo: `tags` holds what the registry has, or how reading a tag fails.
  const registry = join(directory, 'registry.json');
  const output = join(directory, 'output');
  writeFileSync(join(directory, 'skopeo'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const registry = JSON.parse(readFileSync(process.env.REGISTRY, 'utf8'));
const [command, ...args] = process.argv.slice(2);
const read = (reference) => {
  const [, tag, digest] = /^docker:\\/\\/registry\\.invalid\\/app(?::(.+)|@(.+))$/.exec(reference);
  const found = digest || (tag in registry.tags ? registry.tags[tag] : 'reading manifest ' + tag + ' in registry.invalid/app: manifest unknown');
  if (found && !found.startsWith('sha256:')) { console.error(found); process.exit(1); }
  return found;
};
if (command === 'inspect') {
  const digest = read(args.at(-1));
  const label = /image\\.(\\w+)/.exec(args[args.indexOf('--format') + 1])?.[1];
  console.log(label ? registry.images[digest][label] || '' : digest);
} else {
  registry.tags[args.at(-1).split(':').at(-1)] = read(args.at(-2));
  writeFileSync(process.env.REGISTRY, JSON.stringify(registry));
}
`, { mode: 0o755 });

  const digest = (letter) => 'sha256:' + letter.repeat(64);
  const commit = 'c'.repeat(40);
  const images = {
    [digest('a')]: { revision: commit, version: '1.10.0' },
    [digest('b')]: { revision: 'd'.repeat(40), version: '1.10.0' },
    [digest('c')]: { revision: commit, version: '1.10.0' },
    [digest('d')]: {},
    [digest('e')]: { revision: 'e'.repeat(40), version: '1.9.9' },
    [digest('f')]: { revision: 'f'.repeat(40), version: '1.10.1' }
  };
  const publish = (tags, env = {}) => {
    writeFileSync(registry, JSON.stringify({ images, tags }));
    writeFileSync(output, '');
    const result = spawnSync('/bin/sh', [script], { encoding: 'utf8', env: {
      PATH: `${directory}:${process.env.PATH}`, REGISTRY: registry, GITHUB_OUTPUT: output, TURBO_IMAGE: 'registry.invalid/app',
      TURBO_VERSION: '1.10.0', TURBO_VERIFIED_IMAGE_DIGEST: digest('a'), TURBO_COMMIT_SHA: commit, ...env
    } });
    return { ...result, tags: JSON.parse(readFileSync(registry, 'utf8')).tags, output: readFileSync(output, 'utf8') };
  };
  const released = (letter) => ({ 'v1.10.0': digest(letter), [`sha-${commit}`]: digest(letter), 'sha-cccccccc': digest(letter) });

  // The first release, the same one again, and an update of an older latest.
  for (const tags of [{}, { ...released('a'), latest: digest('a') }, { latest: digest('e') }]) {
    const result = publish(tags);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.tags, { ...released('a'), latest: digest('a') });
    assert.equal(result.output, `digest=${digest('a')}\n`);
  }
  // A rebuild of a commit that was already released keeps the released image.
  const rebuilt = publish({ 'v1.10.0': digest('c') });
  assert.equal(rebuilt.status, 0, rebuilt.stderr);
  assert.deepEqual(rebuilt.tags, { ...released('c'), latest: digest('c') });
  assert.equal(rebuilt.output, `digest=${digest('c')}\n`);
  // A late older release gets its own tags but does not move latest backward.
  const late = publish({ latest: digest('f') });
  assert.equal(late.status, 0, late.stderr);
  assert.deepEqual(late.tags, { ...released('a'), latest: digest('f') });

  // Nothing is written when the version is taken, a tag cannot be read, or the image is not the tested commit's.
  for (const [tags, env] of [
    [{ 'v1.10.0': digest('b') }], [{ 'v1.10.0': digest('d') }], [{ 'v1.10.0': '' }], [{ 'v1.10.0': 'timeout' }],
    [{ 'v1.10.0': 'unauthorized' }], [{ 'v1.10.0': 'requested access to the resource is denied' }],
    [{ latest: 'timeout' }], [{ latest: digest('d') }],
    [{}, { TURBO_COMMIT_SHA: 'd'.repeat(40) }], [{}, { TURBO_VERSION: '1.10.1' }], [{}, { TURBO_VERSION: '1.10.0-pre.1' }],
    [{}, { TURBO_VERIFIED_IMAGE_DIGEST: 'latest' }], [{}, { TURBO_VERIFIED_IMAGE_DIGEST: '' }]
  ]) {
    const result = publish(tags, env);
    assert.notEqual(result.status, 0, JSON.stringify([tags, env]));
    assert.ok(result.stderr);
    assert.deepEqual(result.tags, tags);
    assert.equal(result.output, '');
  }
});

test('the checkout itself satisfies the release rules', () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const head = { packageJson: read('package.json'), packageLock: read('package-lock.json'), changelog: read('CHANGELOG.md') };
  assert.deepEqual(checkRelease({ head, base: head }).errors, []);
  // A release can be made from it, and keeps the format of the files npm writes.
  const { packageJson, packageLock, version } = prepareRelease(head);
  const current = JSON.parse(head.packageJson).version;
  assert.equal(packageJson, head.packageJson.replace(`"version": "${current}"`, `"version": "${version}"`));
  assert.equal(packageLock.length - head.packageLock.length, 2 * (version.length - current.length));
});
