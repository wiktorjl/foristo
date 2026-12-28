import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkRelease } from '../scripts/check-release.mjs';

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
const section = (version) => `${intro}## ${version} - 2026-11-25\n\n### Fixed\n\n- A new fix.\n\n${shipped.slice(intro.length)}`;

test('a merge must raise the patch by exactly one within the same release line', () => {
  assert.deepEqual(checkRelease({ head: release('1.4.3'), base }).errors, []);
  assert.match(checkRelease({ head: release('1.4.2'), base }).errors.join('\n'), /must be higher than 1\.4\.2/);
  assert.match(checkRelease({ head: release('1.4.1'), base }).errors.join('\n'), /must be higher/);
  assert.match(checkRelease({ head: release('1.4.4'), base }).errors.join('\n'), /expected 1\.4\.3/);
});

test('a user-chosen major or minor release may reset the patch but never go backwards', () => {
  assert.deepEqual(checkRelease({ head: release('1.5.0'), base }).errors, []);
  assert.deepEqual(checkRelease({ head: release('2.0.0'), base }).errors, []);
  assert.match(checkRelease({ head: release('1.3.9'), base }).errors.join('\n'), /must be higher/);
  assert.match(checkRelease({ head: release('1.5.0-beta.1'), base }).errors.join('\n'), /MAJOR\.MINOR\.PATCH/);
});

test('the lockfile root versions must match package.json', () => {
  assert.match(checkRelease({ head: release('1.4.3', { lockVersion: '1.4.2' }), base }).errors.join('\n'), /package-lock\.json/);
});

test('the first push of a repository checks only the checkout itself', () => {
  assert.deepEqual(checkRelease({ head: release('1.4.2') }).errors, []);
  assert.match(checkRelease({ head: release('1.4.2', { lockVersion: '1.4.1' }) }).errors.join('\n'), /package-lock\.json/);
  assert.match(checkRelease({ head: release('1.4.2-beta.1') }).errors.join('\n'), /MAJOR\.MINOR\.PATCH/);
});

test('changelog edits go under a section for the version being released', () => {
  assert.deepEqual(checkRelease({ head: release('1.4.3', { changelog: section('1.4.3') }), base }).errors, []);
  assert.match(checkRelease({ head: release('1.4.3', { changelog: section('1.4.2') }), base }).errors.join('\n'), /newest CHANGELOG\.md section is 1\.4\.2/);
  const dated = `${intro}## 2026-11-25\n\n- A fix.\n\n${shipped.slice(intro.length)}`;
  assert.match(checkRelease({ head: release('1.4.3', { changelog: dated }), base }).errors.join('\n'), /must be headed/);
  // Bumped again after the default branch moved, but the section was not renamed.
  const moved = release('1.4.3', { changelog: section('1.4.3') });
  const rebased = section('1.4.3').replace('- A new fix.', '- A new fix.\n- This branch\'s fix.');
  assert.match(checkRelease({ head: release('1.4.4', { changelog: rebased }), base: moved }).errors.join('\n'), /newest CHANGELOG\.md section is 1\.4\.3/);
  // Renaming it to the version already released on the target branch is caught too.
  const reused = `${intro}## 1.4.3 - 2026-11-26\n\n- This branch's fix.\n\n${section('1.4.3').slice(intro.length)}`;
  assert.match(checkRelease({ head: release('1.4.3', { changelog: reused }), base: moved }).errors.join('\n'), /already has a 1\.4\.3 section/);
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
  // Compared with itself, only the "not raised" rule can fail.
  const { errors } = checkRelease({ head, base: { packageJson: head.packageJson, changelog: head.changelog } });
  assert.deepEqual(errors.filter((error) => !/must be higher/.test(error)), []);
});
