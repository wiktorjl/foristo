import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brand } from '../shared/branding.mjs';
import { compareVersions, parseVersion } from './check-release.mjs';

// Offers a tested build on the GitHub Releases page, in two steps around the
// publication of the container image (see .github/workflows/release.yml):
//   draft    checks the files, writes SHA256SUMS and uploads them to a draft release
//   publish  completes the notes and makes the draft public, which creates the tag
// Both can be repeated. A published release and its tag are never changed.

const CHECKSUMS = 'SHA256SUMS';

export function downloads(version) {
  const app = `${brand.name}-${version}`;
  return [
    { label: 'Windows (x64)', name: `${app}-win-x64.exe` },
    { label: 'macOS, Apple Silicon', name: `${app}-mac-arm64.dmg` },
    { label: 'Debian and Ubuntu (x64)', name: `${app}-linux-amd64.deb` },
    { label: 'Other Linux (x64)', name: `${app}-linux-x86_64.AppImage` },
    { label: 'Source bundle to build the container', name: `${brand.slug}-desktop-${version}.tar.gz` }
  ];
}

export function checkAssets(names, version) {
  const expected = downloads(version).map(({ name }) => name);
  const missing = expected.filter((name) => !names.includes(name));
  const unexpected = names.filter((name) => !expected.includes(name));
  if (missing.length) throw new Error(`Missing from the release: ${missing.join(', ')}.`);
  if (unexpected.length) throw new Error(`Not part of a release: ${unexpected.join(', ')}.`);
}

// The changelog sections newer than `previous`, newest first: a version that
// was never published has no release of its own, so the next one includes its changes.
export function changelogSections(changelog, version, previous = null) {
  const current = parseVersion(version);
  const after = previous && parseVersion(previous);
  return changelog.split(/^(?=## )/m).slice(1).flatMap((section) => {
    const [, name, body] = /^## (\S+)[^\n]*\n([\s\S]*)$/.exec(section) || [];
    const parsed = name && parseVersion(name);
    if (!parsed) return [];
    const included = after
      ? compareVersions(parsed, after) > 0 && compareVersions(parsed, current) <= 0
      : compareVersions(parsed, current) === 0;
    return included ? [{ version: name, body: body.trim() }] : [];
  });
}

export function releaseNotes({ changelog, version, previous = null, repository, image, digest, attested = false }) {
  const url = `https://github.com/${repository}`;
  const sections = changelogSections(changelog, version, previous);
  const only = sections.length === 1 && sections[0].version === version;
  const changes = sections.length
    ? sections.map((section) => (only ? section.body : `## ${section.version}\n\n${section.body}`)).join('\n\n')
    : `This version has no changes you would notice${previous ? ` since ${previous}` : ''}. See the [changelog](${url}/blob/v${version}/CHANGELOG.md) for earlier ones.`;
  const file = ({ label, name }) => `| ${label} | [${name}](${url}/releases/download/v${version}/${name}) |`;
  return `${changes}

## Downloads

| For | File |
| --- | --- |
${downloads(version).map(file).join('\n')}

See [how to install the app](${url}/blob/v${version}/docs/desktop-app.md#install), also if macOS or Windows warns you about it. To check the files you downloaded, run \`sha256sum --check --ignore-missing ${CHECKSUMS}\` next to them.${attested ? ` To check that they were built from this repository, run \`gh attestation verify <file> --repo ${repository}\`.` : ''}

## Container image

\`\`\`bash
docker pull ${image}:v${version}
\`\`\`

To pin exactly this image, use its digest:

\`\`\`bash
docker pull ${image}@${digest}
\`\`\`

See [how to run ${brand.name} on a server](${url}/blob/v${version}/docs/deployment.md).
`;
}

function gh(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
}

function list(path, jq) {
  return gh(['api', '--paginate', path, '--jq', jq]).split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function releases({ repository }) {
  return list(`repos/${repository}/releases?per_page=100`,
    '.[] | {id, tag: .tag_name, draft, prerelease, url: .html_url, assets: [.assets[] | {name, state, digest}]}');
}

// A version names one commit for good, whoever created its tag.
function checkTag({ repository, tag, commit }) {
  const [existing] = list(`repos/${repository}/git/matching-refs/tags/${tag}`, '.[] | {ref, object}')
    .filter(({ ref }) => ref === `refs/tags/${tag}`);
  if (!existing) return false;
  const target = existing.object.type === 'tag'
    ? JSON.parse(gh(['api', `repos/${repository}/git/tags/${existing.object.sha}`])).object.sha
    : existing.object.sha;
  if (target !== commit) throw new Error(`Tag ${tag} already names commit ${target}; increment the version instead of reusing it.`);
  return true;
}

function published(all, { repository, tag, commit }) {
  const release = all.find((entry) => entry.tag === tag && !entry.draft);
  if (release && !checkTag({ repository, tag, commit })) throw new Error(`Release ${tag} is published but its tag is missing.`);
  return release;
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function draft({ directory, version, ...target }) {
  const { repository, tag, commit } = target;
  checkTag(target);
  const all = releases(target);
  if (published(all, target)) {
    console.log(`${tag} is already published; leaving its files unchanged.`);
    output('drafted', 'false');
    return;
  }

  // A repeated run in the same directory starts from the files alone.
  rmSync(join(directory, CHECKSUMS), { force: true });
  const names = readdirSync(directory).sort();
  checkAssets(names, version);
  const lines = [];
  for (const name of names) lines.push(`${await sha256(join(directory, name))}  ${name}\n`);
  writeFileSync(join(directory, CHECKSUMS), lines.join(''));

  for (const { id } of all.filter((entry) => entry.tag === tag)) gh(['api', '--method', 'DELETE', `repos/${repository}/releases/${id}`]);
  gh(['release', 'create', tag, '--repo', repository, '--draft', '--target', commit, '--title', `${brand.name} ${version}`,
    '--notes', 'Being published.', ...[...names, CHECKSUMS].map((name) => join(directory, name))]);
  output('drafted', 'true');
  console.log(`Drafted ${tag} with ${names.length} files and ${CHECKSUMS}.`);
}

function publish({ directory, version, image, digest, attested, ...target }) {
  if (!image || !/^sha256:[a-f0-9]{64}$/.test(digest || '')) throw new Error('TURBO_IMAGE and TURBO_IMAGE_DIGEST must name the published image.');
  const { repository, tag } = target;
  const all = releases(target);
  const done = published(all, target);
  if (done) {
    console.log(`${tag} is already published: ${done.url}`);
    return;
  }
  checkTag(target);
  const drafts = all.filter((entry) => entry.tag === tag);
  if (drafts.length !== 1) throw new Error(`Expected one draft of ${tag}, found ${drafts.length}.`);
  const [release] = drafts;
  const checksums = join(directory, CHECKSUMS);
  if (!existsSync(checksums)) throw new Error(`${checksums} is missing; prepare the draft first.`);
  const sums = new Map(readFileSync(checksums, 'utf8').trim().split('\n').map((line) => [line.slice(66), line.slice(0, 64)]));
  const uploaded = release.assets.filter(({ state }) => state === 'uploaded');
  checkAssets(uploaded.map(({ name }) => name).filter((name) => name !== CHECKSUMS), version);
  if (!uploaded.some(({ name }) => name === CHECKSUMS)) throw new Error(`The draft has no ${CHECKSUMS}.`);
  for (const { name, digest: actual } of uploaded) {
    if (name !== CHECKSUMS && actual !== `sha256:${sums.get(name)}`) throw new Error(`${name} was not uploaded correctly.`);
  }

  const others = all.filter((entry) => !entry.draft && !entry.prerelease && entry.tag.startsWith('v'))
    .map((entry) => entry.tag.slice(1))
    .filter(parseVersion)
    .sort((left, right) => compareVersions(parseVersion(right), parseVersion(left)));
  const newer = (name) => compareVersions(parseVersion(name), parseVersion(version)) > 0;
  const previous = others.find((name) => !newer(name));
  const body = releaseNotes({ changelog: readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'),
    version, previous, repository, image, digest, attested });
  const result = JSON.parse(gh(['api', '--method', 'PATCH', `repos/${repository}/releases/${release.id}`, '--input', '-'],
    // A release that finishes late must not replace a newer one as the latest.
    JSON.stringify({ body, draft: false, make_latest: others.some(newer) ? 'false' : 'true' })));
  console.log(`Published ${tag}: ${result.html_url}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Published [${brand.name} ${version}](${result.html_url}) and \`${image}:v${version}\` (\`${digest}\`).\n`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, flag, directory, ...rest] = process.argv.slice(2);
    if (!['draft', 'publish'].includes(command) || flag !== '--assets' || !directory || rest.length) {
      throw new Error('Usage: node scripts/publish-release.mjs draft|publish --assets <directory>');
    }
    const { TURBO_VERSION: version, TURBO_COMMIT_SHA: commit, GITHUB_REPOSITORY: repository } = process.env;
    if (!parseVersion(version || '')) throw new Error('TURBO_VERSION must be MAJOR.MINOR.PATCH.');
    if (!/^[a-f0-9]{40}$/.test(commit || '')) throw new Error('TURBO_COMMIT_SHA must be a full commit SHA.');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw new Error('GITHUB_REPOSITORY must be owner/name.');
    const options = { directory: resolve(directory), version, tag: `v${version}`, commit, repository };
    if (command === 'draft') await draft(options);
    else {
      publish({ ...options, image: process.env.TURBO_IMAGE, digest: process.env.TURBO_IMAGE_DIGEST,
        attested: process.env.TURBO_ATTESTED === 'true' });
    }
  } catch (error) {
    console.error(`Release: ${error.message}`);
    process.exitCode = 1;
  }
}
