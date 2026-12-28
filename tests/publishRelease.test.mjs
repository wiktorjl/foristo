import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { changelogSections, checkAssets, downloads, releaseNotes } from '../scripts/publish-release.mjs';

const script = fileURLToPath(new URL('../scripts/publish-release.mjs', import.meta.url));
const version = '1.4.3';
const tag = `v${version}`;
const commit = 'a'.repeat(40);
const image = 'ghcr.io/owner/app';
const digest = `sha256:${'d'.repeat(64)}`;
const changelog = `# Changelog

Newest first.

## 1.4.3 - 2026-11-25

### Fixed

- Third.

## 1.4.2 - 2026-11-24

### Added

- Second.

## 1.4.1 - 2026-11-23

- First.

## 2026-11-01

- Undated version.
`;

test('release notes cover every version since the last release', () => {
  const versions = (...args) => changelogSections(changelog, ...args).map((section) => section.version);
  assert.deepEqual(versions('1.4.3'), ['1.4.3']);
  assert.deepEqual(versions('1.4.3', '1.4.2'), ['1.4.3']);
  assert.deepEqual(versions('1.4.3', '1.4.1'), ['1.4.3', '1.4.2']);
  assert.deepEqual(versions('1.4.2', '1.4.1'), ['1.4.2']);
  assert.deepEqual(versions('1.4.4', '1.4.3'), []);
});

test('release notes name the downloads and the image, with or without changes to report', () => {
  const options = { changelog, version, repository: 'owner/app', image, digest };
  const notes = releaseNotes(options);
  assert.match(notes, /^### Fixed\n\n- Third\.\n\n## Downloads\n/);
  for (const { name } of downloads(version)) assert.ok(notes.includes(`/releases/download/${tag}/${name})`));
  assert.ok(notes.includes(`docker pull ${image}:${tag}\n`));
  assert.ok(notes.includes(`docker pull ${image}@${digest}\n`));
  assert.doesNotMatch(notes, /attestation/);
  assert.match(releaseNotes({ ...options, attested: true }), /gh attestation verify <file> --repo owner\/app/);
  assert.match(releaseNotes({ ...options, previous: '1.4.1' }), /^## 1\.4\.3\n\n### Fixed[\s\S]*## 1\.4\.2\n\n### Added/);
  assert.match(releaseNotes({ ...options, version: '1.4.4', previous: '1.4.3' }), /^This version has no changes you would notice since 1\.4\.3\./);
});

test('a release needs exactly its own files', () => {
  const names = downloads(version).map(({ name }) => name);
  assert.doesNotThrow(() => checkAssets(names, version));
  assert.throws(() => checkAssets(names.slice(1), version), /Missing from the release: .*win-x64\.exe/);
  assert.throws(() => checkAssets([...names, 'builder-debug.yml'], version), /Not part of a release: builder-debug\.yml/);
  assert.throws(() => checkAssets(downloads('1.4.2').map(({ name }) => name), version), /Missing/);
});

// Stands in for the GitHub CLI and API, with the repository's state in a JSON file.
const fakeGh = `#!${process.execPath}
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { basename } = require('node:path');
const args = process.argv.slice(2);
const state = JSON.parse(readFileSync(process.env.FAKE_STATE, 'utf8'));
const save = () => writeFileSync(process.env.FAKE_STATE, JSON.stringify(state));
const path = args.find((arg) => arg.startsWith('repos/')) || '';
const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET';
const id = Number(path.split('/').pop());
if (args[0] === 'release' && args[1] === 'create') {
  const files = args.slice(args.indexOf('--notes') + 2);
  state.releases.push({ id: ++state.lastId, tag: args[2], draft: true, prerelease: false, url: '', target: args[args.indexOf('--target') + 1],
    assets: files.map((file) => ({ name: basename(file), state: 'uploaded', digest: 'sha256:' + createHash('sha256').update(readFileSync(file)).digest('hex') })) });
  save();
} else if (path.includes('/git/matching-refs/tags/')) {
  const prefix = 'refs/tags/' + path.split('/tags/')[1];
  for (const [name, sha] of Object.entries(state.tags)) {
    if (('refs/tags/' + name).startsWith(prefix)) console.log(JSON.stringify({ ref: 'refs/tags/' + name, object: { type: 'commit', sha } }));
  }
} else if (path.endsWith('/releases?per_page=100')) {
  for (const release of state.releases) console.log(JSON.stringify(release));
} else if (method === 'DELETE') {
  state.releases = state.releases.filter((release) => release.id !== id);
  save();
} else if (method === 'PATCH') {
  const release = state.releases.find((entry) => entry.id === id);
  const change = JSON.parse(readFileSync(0, 'utf8'));
  Object.assign(release, change);
  if (!release.draft) state.tags[release.tag] ||= release.target;
  save();
  console.log(JSON.stringify({ html_url: 'https://github.invalid/' + release.tag }));
} else {
  console.error('unexpected: gh ' + args.join(' '));
  process.exit(1);
}
`;

function repository(context, { tags = {}, releases = [] } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-release-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const assets = join(directory, 'assets');
  const bin = join(directory, 'bin');
  const stateFile = join(directory, 'state.json');
  mkdirSync(assets);
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), fakeGh);
  chmodSync(join(bin, 'gh'), 0o755);
  writeFileSync(stateFile, JSON.stringify({ lastId: 100, tags, releases }));
  for (const { name } of downloads(version)) writeFileSync(join(assets, name), name);
  return {
    assets,
    state: () => JSON.parse(readFileSync(stateFile, 'utf8')),
    run: (command, env = {}) => spawnSync(process.execPath, [script, command, '--assets', assets], {
      encoding: 'utf8',
      env: { PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_STATE: stateFile, GITHUB_REPOSITORY: 'owner/app', TURBO_VERSION: version,
        TURBO_COMMIT_SHA: commit, TURBO_IMAGE: image, TURBO_IMAGE_DIGEST: digest, ...env }
    })
  };
}

const older = { id: 1, tag: 'v1.4.2', draft: false, prerelease: false, assets: [] };
const posix = { skip: process.platform === 'win32' };

test('a release is drafted with checksums and becomes public only when published', posix, (context) => {
  const repo = repository(context, { tags: { 'v1.4.2': 'b'.repeat(40), 'v1.4.30': 'c'.repeat(40) }, releases: [older] });
  const drafted = repo.run('draft');
  assert.equal(drafted.status, 0, drafted.stderr);
  const [, release] = repo.state().releases;
  assert.equal(release.draft, true);
  assert.equal(release.target, commit);
  assert.equal(release.assets.length, downloads(version).length + 1);
  assert.equal(repo.state().tags[tag], undefined);
  const sums = spawnSync('sha256sum', ['--check', '--strict', 'SHA256SUMS'], { cwd: repo.assets, encoding: 'utf8' });
  if (!sums.error) assert.equal(sums.status, 0, sums.stderr);

  const result = repo.run('publish');
  assert.equal(result.status, 0, result.stderr);
  const after = repo.state();
  assert.equal(after.tags[tag], commit);
  assert.equal(after.releases[1].draft, false);
  assert.equal(after.releases[1].make_latest, 'true');
  assert.match(after.releases[1].body, /## Container image/);
});

test('a release that finishes after a newer one does not become the latest', posix, (context) => {
  const newer = { ...older, id: 2, tag: 'v99.0.0' };
  const repo = repository(context, { releases: [newer, older] });
  assert.equal(repo.run('draft').status, 0);
  const result = repo.run('publish');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(repo.state().releases[2].make_latest, 'false');
});

test('re-running replaces a leftover draft and never touches a published release', posix, (context) => {
  const repo = repository(context);
  assert.equal(repo.run('draft').status, 0);
  assert.equal(repo.run('draft').status, 0);
  assert.equal(repo.state().releases.length, 1);
  assert.equal(repo.run('publish').status, 0);

  const before = repo.state();
  writeFileSync(join(repo.assets, downloads(version)[0].name), 'rebuilt');
  for (const command of ['draft', 'publish']) {
    const again = repo.run(command);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /already published/);
  }
  assert.deepEqual(repo.state(), before);
});

test('a version that names another commit is refused', posix, (context) => {
  const repo = repository(context, { tags: { [tag]: 'b'.repeat(40) } });
  for (const command of ['draft', 'publish']) {
    const refused = repo.run(command);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /increment the version/);
  }
  assert.deepEqual(repo.state().releases, []);
});

test('an incomplete build or upload is never published', posix, (context) => {
  const repo = repository(context);
  const [first] = downloads(version);
  unlinkSync(join(repo.assets, first.name));
  assert.match(repo.run('draft').stderr, /Missing from the release/);
  assert.deepEqual(repo.state().releases, []);

  writeFileSync(join(repo.assets, first.name), first.name);
  assert.equal(repo.run('draft').status, 0);
  assert.match(repo.run('publish', { TURBO_IMAGE_DIGEST: '' }).stderr, /must name the published image/);
  writeFileSync(join(repo.assets, 'SHA256SUMS'), readFileSync(join(repo.assets, 'SHA256SUMS'), 'utf8').replace(/^[a-f0-9]{64}/m, '0'.repeat(64)));
  assert.match(repo.run('publish').stderr, /was not uploaded correctly/);
  assert.equal(repo.state().releases[0].draft, true);
});
