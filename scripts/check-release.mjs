import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Enforces the release rules in AGENTS.md against the branch being merged into
// (pull requests) or the previous default-branch head (default-branch pushes).
// Identical version bumps on two branches merge without a Git conflict, so only
// this comparison can tell that the second merge did not produce a new version.

const RELEASE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const HEADING = /^## (\S+) - (\d{4}-\d{2}-\d{2})$/m;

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
  if (current && previous) {
    const sameRelease = current[0] === previous[0] && current[1] === previous[1];
    if (compareVersions(current, previous) <= 0) {
      errors.push(`Version ${version} must be higher than ${baseVersion} on the target branch. If it moved since you branched, increment the patch again.`);
    } else if (sameRelease && current[2] !== previous[2] + 1) {
      errors.push(`Version ${version} must increment the patch of ${baseVersion} by exactly one (expected ${previous[0]}.${previous[1]}.${previous[2] + 1}).`);
    }
  }
  if (head.changelog !== base.changelog) {
    const heading = HEADING.exec(head.changelog);
    if (!heading || head.changelog.indexOf('\n## ') !== heading.index - 1) {
      errors.push('The first CHANGELOG.md section must be headed "## <version> - YYYY-MM-DD".');
    } else if (heading[1] !== version) {
      errors.push(`The newest CHANGELOG.md section is ${heading[1]}, but this change releases ${version}. Put new entries under "## ${version} - <UTC date>".`);
    } else if (base.changelog.includes(`\n## ${version} - `)) {
      errors.push(`CHANGELOG.md on the target branch already has a ${version} section.`);
    }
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
