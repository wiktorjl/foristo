import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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

test('version publication distinguishes an absent manifest from a failed registry read', { skip: process.platform === 'win32' }, () => {
  const script = readFileSync(new URL('../.gitlab-ci.yml', import.meta.url), 'utf8');
  const guard = script.match(/if TURBO_RELEASED_DIGEST=[\s\S]*?skopeo copy .*?:v\$TURBO_VERSION"/)?.[0];
  assert.ok(guard);
  const digest = 'sha256:' + 'a'.repeat(64);
  const mock = `skopeo() {
    if [ "$1" = inspect ]; then echo "$REPLY"; return "$RESULT"; fi
    if [ "$1" = copy ]; then echo "COPIED"; fi
  }`;
  const run = (reply, result) => spawnSync('/bin/sh', ['-eu', '-c', mock + '\n' + guard], {
    encoding: 'utf8', env: { PATH: '', CI_REGISTRY_IMAGE: 'registry.invalid/review', TURBO_VERSION: '1.2.3',
      TURBO_VERIFIED_IMAGE_DIGEST: digest, REPLY: reply, RESULT: String(result) }
  });
  for (const [reply, result] of [[digest, 0], ['reading manifest v1.2.3: manifest unknown', 1]]) {
    assert.match(run(reply, result).stdout, /COPIED/);
  }
  for (const [reply, result] of [['', 0], ['sha256:' + 'b'.repeat(64), 0], ['timeout', 1], ['unauthorized', 1]]) {
    const attempt = run(reply, result);
    assert.equal(attempt.status, 1);
    assert.doesNotMatch(attempt.stdout, /COPIED/);
  }
});

test('the checkout itself satisfies the release rules', () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const head = { packageJson: read('package.json'), packageLock: read('package-lock.json'), changelog: read('CHANGELOG.md') };
  // Compared with itself, only the "not raised" rule can fail.
  const { errors } = checkRelease({ head, base: { packageJson: head.packageJson, changelog: head.changelog } });
  assert.deepEqual(errors.filter((error) => !/must be higher/.test(error)), []);
});
