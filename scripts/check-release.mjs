import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Enforces the release rules in AGENTS.md against the branch being merged into
// (pull requests) or the previous default-branch head (default-branch pushes).
// A change that keeps the version is an ordinary one, and may only add to the
// changelog's Unreleased section. A change that raises it is a release.

const RELEASE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const HEADING = /^## (\S+) - \d{4}-\d{2}-\d{2}\n/;
const UNRELEASED = '## Unreleased\n';

export function parseVersion(version) {
  const match = RELEASE.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

export function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

export function nextPatch(version) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`Version ${version} must be MAJOR.MINOR.PATCH.`);
  return `${parsed[0]}.${parsed[1]}.${parsed[2] + 1}`;
}

// The changelog as its introduction, the entries waiting for a release, and the
// sections of the versions that shipped.
export function splitChangelog(changelog) {
  const [intro, ...sections] = changelog.split(/^(?=## )/m);
  const waiting = sections[0]?.startsWith(UNRELEASED) ? sections.shift().slice(UNRELEASED.length).trim() : '';
  return { intro, unreleased: waiting, released: sections.join('') };
}

// Without a base (the first push of a repository), only the checkout itself is checked.
export function checkRelease({ head, base = null }) {
  const errors = [];
  const version = JSON.parse(head.packageJson).version;
  const lock = JSON.parse(head.packageLock);
  if (lock.version !== version || lock.packages?.['']?.version !== version) {
    errors.push(`package-lock.json root versions (${lock.version}, ${lock.packages?.['']?.version}) must match package.json (${version}).`);
  }
  const current = parseVersion(version);
  if (!current) errors.push(`package.json version ${version} must be MAJOR.MINOR.PATCH.`);
  if (!base) return { version, errors };
  const baseVersion = JSON.parse(base.packageJson).version;
  const previous = parseVersion(baseVersion);
  const log = splitChangelog(head.changelog);
  const baseLog = splitChangelog(base.changelog);
  if (log.released.includes(UNRELEASED)) errors.push('CHANGELOG.md must have one "## Unreleased" section at most, above all versions.');
  if (version === baseVersion) {
    // Git can also merge an entry into a section that was released in the meantime.
    if (log.released.trim() !== baseLog.released.trim()) {
      errors.push('CHANGELOG.md sections of released versions must stay as they are. Put new entries under "## Unreleased", above them.');
    }
    return { version, errors };
  }
  if (current && previous) {
    const sameRelease = current[0] === previous[0] && current[1] === previous[1];
    if (compareVersions(current, previous) < 0) {
      errors.push(`Version ${version} must not be lower than ${baseVersion} on the target branch.`);
    } else if (sameRelease && current[2] !== previous[2] + 1) {
      errors.push(`Version ${version} must increment the patch of ${baseVersion} by exactly one (expected ${nextPatch(baseVersion)}).`);
    }
  }
  const heading = HEADING.exec(log.released);
  const added = heading?.[1] === version;
  if (log.unreleased) {
    errors.push(`This change releases ${version}, so rename "## Unreleased" in CHANGELOG.md to "## ${version} - <UTC date>".`);
  } else if (baseLog.unreleased && !added) {
    errors.push(`The newest CHANGELOG.md section must be headed "## ${version} - <UTC date>" and hold the entries that were under "## Unreleased".`);
  }
  const [, ...older] = log.released.split(/^(?=## )/m);
  if ((added ? older.join('') : log.released).trim() !== baseLog.released.trim()) {
    errors.push(`CHANGELOG.md may only gain a section headed "## ${version} - <UTC date>". Sections of released versions must stay as they are.`);
  }
  return { version, errors };
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function fromWorkingTree(directory) {
  const read = (name) => readFileSync(resolve(directory, name), 'utf8');
  return { packageJson: read('package.json'), packageLock: read('package-lock.json'), changelog: read('CHANGELOG.md') };
}

function fromRevision(revision) {
  const read = (name) => git('show', `${revision}:${name}`);
  return { packageJson: read('package.json'), changelog: read('CHANGELOG.md') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const first = args.length === 1 && args[0] === '--no-base';
  if (!first && (args.length !== 2 || args[0] !== '--base')) {
    console.error('Usage: node scripts/check-release.mjs --base <git revision> | --no-base');
    process.exit(2);
  }
  const { version, errors } = checkRelease({ head: fromWorkingTree(process.cwd()), base: first ? null : fromRevision(args[1]) });
  if (errors.length) {
    for (const error of errors) console.error(`Release check: ${error}`);
    process.exit(1);
  }
  console.log(`Release check passed for ${version}.`);
}
