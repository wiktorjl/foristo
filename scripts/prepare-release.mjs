import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelease, nextPatch, splitChangelog } from './check-release.mjs';

// Turns the checkout into a release: raises the version and gives the changelog's
// Unreleased section that version and today's date. Merging the result publishes it.

export function prepareRelease({ packageJson, packageLock, changelog }, { version = null, date = new Date() } = {}) {
  const manifest = JSON.parse(packageJson);
  const lock = JSON.parse(packageLock);
  const next = version ?? nextPatch(manifest.version);
  manifest.version = next;
  lock.version = next;
  lock.packages[''].version = next;
  const { intro, unreleased, released } = splitChangelog(changelog);
  const head = {
    packageJson: `${JSON.stringify(manifest, null, 2)}\n`,
    packageLock: `${JSON.stringify(lock, null, 2)}\n`,
    // Without entries there is no section: nothing changed that people would notice.
    changelog: unreleased ? `${intro}## ${next} - ${date.toISOString().slice(0, 10)}\n\n${unreleased}\n\n${released}` : `${intro}${released}`
  };
  const { errors } = checkRelease({ head, base: { packageJson, changelog } });
  if (JSON.parse(packageJson).version === next) errors.push(`${next} is the current version. Choose a higher one.`);
  if (errors.length) throw new Error(errors.join('\n'));
  return { version: next, ...head };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1) throw new Error('Usage: node scripts/prepare-release.mjs [version]');
    const read = (name) => readFileSync(name, 'utf8');
    const { version, packageJson, packageLock, changelog } = prepareRelease(
      { packageJson: read('package.json'), packageLock: read('package-lock.json'), changelog: read('CHANGELOG.md') },
      { version: args[0] });
    writeFileSync('package.json', packageJson);
    writeFileSync('package-lock.json', packageLock);
    writeFileSync('CHANGELOG.md', changelog);
    console.log(`Prepared ${version}. Merging this change publishes it.`);
  } catch (error) {
    console.error(`Prepare release: ${error.message}`);
    process.exitCode = 1;
  }
}
