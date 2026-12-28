import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brand } from '../shared/branding.mjs';
import { nextPatch } from './check-release.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));

// Deliberately list distributable inputs: never archive a working directory,
// which can contain a user's database, uploads, .env, or saved AI credentials.
const inputs = [
  'Containerfile', 'compose.yaml', '.dockerignore', '.env.example',
  'package.json', 'package-lock.json', 'vite.config.mjs', 'index.html', 'eslint.config.mjs', 'tsconfig.contracts.json',
  'README.md', 'LICENSE', 'CHANGELOG.md', 'AGENTS.md', 'branding', 'docs', 'public', 'src', 'server', 'shared', 'scripts'
];

// The checkout's version has usually been released already. A prerelease label
// keeps the archive name and About dialog of a test build from claiming to be it.
export function withPrerelease(file, version) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.version = version;
  if (manifest.packages?.['']) manifest.packages[''].version = version;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

// The version a bundle or app built from this release reports. The desktop
// app's packaging (package-desktop-app.mjs) labels prereleases the same way.
// 1.2.4-pre.gabc1234 sorts after 1.2.3, which it was built on, and before 1.2.4.
export function bundleVersion(release, prerelease = null) {
  if (typeof release !== 'string' || !/^[0-9A-Za-z.+-]+$/.test(release)) throw new Error('Invalid package version.');
  if (prerelease !== null && (release.includes('-') || !/^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/.test(prerelease))) {
    throw new Error('Invalid prerelease label.');
  }
  return prerelease === null ? release : `${nextPatch(release)}-${prerelease}`;
}

export function packageDesktop({ sourceDirectory = repository, outputDirectory = join(repository, 'release'), prerelease = null } = {}) {
  const { version: release } = JSON.parse(readFileSync(join(sourceDirectory, 'package.json'), 'utf8'));
  const version = bundleVersion(release, prerelease);
  const name = `${brand.slug}-desktop-${version}`;
  const temporary = mkdtempSync(join(tmpdir(), 'turbo-package-'));
  const archive = resolve(outputDirectory, `${name}.tar.gz`);
  const checksum = `${archive}.sha256`;
  // Keep a partial archive out of the final release path if tar fails.
  const partial = `${archive}.${process.pid}.tmp`;
  try {
    const bundle = join(temporary, name);
    mkdirSync(bundle);
    for (const input of inputs) {
      cpSync(join(sourceDirectory, input), join(bundle, input), {
        recursive: true,
        filter(source) {
          if (lstatSync(source).isSymbolicLink()) {
            throw new Error(`Refusing to package a symbolic link: ${source}`);
          }
          const name = basename(source);
          if (name !== '.env.example' && (name === '.env' || name.startsWith('.env.'))) return false;
          if (/\.(?:db|sqlite3?)(?:-.*)?$|\.ai-key$|\.log$/i.test(name)) return false;
          return !['.git', '.npm', '.vite', 'node_modules', 'dist', 'release', 'uploads', 'coverage'].includes(name);
        }
      });
    }
    if (prerelease !== null) {
      withPrerelease(join(bundle, 'package.json'), version);
      withPrerelease(join(bundle, 'package-lock.json'), version);
    }
    mkdirSync(dirname(archive), { recursive: true });
    execFileSync('tar', ['-czf', partial, '-C', temporary, name], { stdio: 'pipe' });
    const hash = createHash('sha256').update(readFileSync(partial)).digest('hex');
    renameSync(partial, archive);
    writeFileSync(checksum, `${hash}  ${name}.tar.gz\n`);
    return { archive, checksum };
  } finally {
    rmSync(partial, { force: true });
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const options = {};
    while (args.length) {
      const [flag, value] = args.splice(0, 2);
      if (flag === '--output' && value) options.outputDirectory = resolve(value);
      else if (flag === '--prerelease' && value) options.prerelease = value;
      else throw new Error('Usage: node scripts/package-desktop.mjs [--output directory] [--prerelease label]');
    }
    const result = packageDesktop(options);
    console.log(`Desktop bundle: ${result.archive}\nSHA-256: ${result.checksum}`);
  } catch (error) {
    console.error(`Desktop packaging failed: ${error.message}`);
    process.exitCode = 1;
  }
}
