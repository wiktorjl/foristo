import { execFileSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleVersion } from './package-desktop.mjs';
import { writeBuildInfo } from './write-build-info.mjs';
import { brand } from '../shared/branding.mjs';

// Builds the desktop app (Electron): installers in release/app/, or with
// --dir only the unpacked app. It builds for this computer's operating system
// and architecture unless --platform (mac, linux or win) or --arch (x64 or
// arm64) says otherwise; build each platform's installers on that platform
// (a Mac app can be signed and put in a disk image only on macOS). The
// Electron tooling lives in desktop/, apart from the root dependencies, so
// container builds never download it: run `npm ci --prefix desktop` once first.

const repository = fileURLToPath(new URL('../', import.meta.url));
const desktop = join(repository, 'desktop');

// The operating systems recognize the installed app by these. A rebranded build
// that kept neither would install beside the old one instead of updating it.
export const APP_ID = 'app.turbo.desktop';
const PACKAGE_NAME = 'turbo';

// What the packaged app runs: the Containerfile's runtime stage (the server,
// shared code, the frontend build, the changelog and the license) plus the Electron shell.
// Never a working directory, which can hold a database, uploads or keys.
export const APP_INPUTS = [
  'server', 'shared', 'branding/brand.json', 'dist', 'CHANGELOG.md', 'LICENSE',
  'desktop/main.cjs', 'desktop/server.cjs', 'desktop/icons/png/512x512.png'
];

// Root dependencies that only the browser bundle uses; Vite compiled them into dist/.
export const FRONTEND_PACKAGES = ['react', 'react-dom', 'lucide-react', 'scheduler'];

// The packaged app's package.json: Electron starts desktop/main.cjs, and the
// server reads its version (the About dialog) from here.
export function appManifest(root, version) {
  return {
    name: PACKAGE_NAME,
    productName: brand.name,
    version,
    description: root.description,
    homepage: root.homepage,
    license: root.license,
    author: { name: brand.name },
    // Linux docks match the window to the installed .desktop entry by this.
    desktopName: `${PACKAGE_NAME}.desktop`,
    main: 'desktop/main.cjs',
    dependencies: Object.fromEntries(Object.entries(root.dependencies).filter(([name]) => !FRONTEND_PACKAGES.includes(name)))
  };
}

const PLATFORMS = { mac: 'darwin', linux: 'linux', win: 'win32' };
const ARCHES = ['x64', 'arm64'];

// npm options that install the target's build of sharp, the one dependency
// with native code. On Linux, Electron exposes the system's GLib to every
// native module it loads, which conflicts with the GLib inside sharp's native
// libvips (electron/electron#46323); sharp's WebAssembly build has none.
export function dependencyTarget(platform, arch) {
  return platform === 'linux' ? ['--os=linux', '--cpu=wasm32'] : [`--os=${platform}`, `--cpu=${arch}`];
}

// macOS signing. With a Developer ID (CSC_NAME names one in the keychain, or
// CSC_LINK and CSC_KEY_PASSWORD supply a certificate) the app runs under the
// hardened runtime and is notarized when the APPLE_* variables are set.
// Without one it is signed ad hoc, which Apple Silicon requires: it runs on
// the Mac that built it, and other Macs must allow it once (docs/desktop-app.md).
// The hardened runtime would refuse ad hoc signed libraries such as sharp's.
// With a certificate, a build that cannot sign fails instead of coming out unsigned.
// codesign exists only on macOS, so a Mac app built elsewhere stays unsigned
// and serves only for inspection.
export function macSigning({ onMac = process.platform === 'darwin', env = process.env } = {}) {
  if (!onMac) return { identity: null, hardenedRuntime: false };
  if (env.CSC_LINK || env.CSC_NAME) return { hardenedRuntime: true, forceCodeSigning: true };
  return { identity: '-', hardenedRuntime: false, notarize: false };
}

// CI passes a signing secret that is not configured as an empty string, which
// electron-builder would take for a certificate path.
export function dropEmptySigningVariables(env = process.env) {
  for (const name of Object.keys(env)) {
    if (/^(?:WIN_)?CSC_|^APPLE_/.test(name) && !env[name].trim()) delete env[name];
  }
  return env;
}

export function builderConfig({ outputDirectory, electronVersion, signing = macSigning(), env = process.env }) {
  const icons = join(desktop, 'icons');
  const entitlements = join(desktop, 'entitlements.mac.plist');
  return {
    appId: APP_ID,
    productName: brand.name,
    electronVersion,
    directories: { output: outputDirectory, buildResources: icons },
    // The server starts worker threads from its own files and sharp loads
    // native libraries, so the app ships as plain files, not an asar archive.
    asar: false,
    npmRebuild: false,
    nodeGypRebuild: false,
    buildDependenciesFromSource: false,
    artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
    // The default AppImage runtime needs FUSE 2, which current distributions
    // no longer install; this one brings its own.
    toolsets: { appimage: '1.0.3' },
    mac: {
      target: ['dmg'],
      icon: join(icons, 'icon.icns'),
      category: 'public.app-category.productivity',
      ...signing,
      entitlements,
      entitlementsInherit: entitlements,
      extendInfo: { NSMicrophoneUsageDescription: `${brand.name} records voice notes when you ask it to.` }
    },
    // Block maps serve only automatic updates.
    dmg: { writeUpdateInfo: false },
    win: { target: ['nsis'], icon: join(icons, 'icon.ico'), forceCodeSigning: Boolean(env.WIN_CSC_LINK || env.CSC_LINK) },
    nsis: { differentialPackage: false, oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false },
    linux: {
      target: ['AppImage', 'deb'],
      icon: join(icons, 'png'),
      executableName: PACKAGE_NAME,
      syncDesktopName: true,
      category: 'Office',
      synopsis: 'Mind mapping and idea capture',
      maintainer: brand.name
    },
    // electron-builder's own list, and the sound library that Electron links to.
    deb: {
      depends: ['libgtk-3-0', 'libnotify4', 'libnss3', 'libxss1', 'libxtst6', 'xdg-utils', 'libatspi2.0-0', 'libuuid1', 'libsecret-1-0',
        'libasound2t64 | libasound2']
    }
  };
}

// npm is a script on Windows (npm.cmd): run its JavaScript entry with this Node when known.
function npm(args, cwd) {
  const cli = process.env.npm_execpath;
  if (cli && /\.[cm]?js$/.test(cli)) execFileSync(process.execPath, [cli, ...args], { cwd, stdio: 'inherit' });
  else execFileSync('npm', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
}

function copyInputs(appDirectory) {
  for (const input of APP_INPUTS) {
    cpSync(join(repository, input), join(appDirectory, input), {
      recursive: true,
      filter(source) {
        if (lstatSync(source).isSymbolicLink()) throw new Error(`Refusing to package a symbolic link: ${source}`);
        return true;
      }
    });
  }
}

// macOS can keep a new disk image busy for a moment, for example to scan it. The image
// tool then fails to eject it and discards the image, so build again.
export async function retryWhileBusy(build, { attempts = 3, wait = 10_000 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await build();
    } catch (error) {
      if (attempt >= attempts || !/Resource busy/.test(error.message)) throw error;
      console.warn(`macOS was still using the disk image. Building again (attempt ${attempt + 1} of ${attempts}).`);
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

export async function packageDesktopApp({ prerelease = null, unpackedOnly = false, outputDirectory = join(repository, 'release', 'app'),
  platform = process.platform, arch = process.arch } = {}) {
  if (!Object.values(PLATFORMS).includes(platform)) throw new Error(`Unsupported platform ${platform}.`);
  if (!ARCHES.includes(arch)) throw new Error(`Unsupported architecture ${arch}: use x64 or arm64.`);
  const desktopRequire = createRequire(join(desktop, 'package.json'));
  let builder;
  try {
    builder = desktopRequire('electron-builder');
  } catch {
    throw new Error('The desktop tooling is not installed. Run `npm ci --prefix desktop` first.');
  }
  // electron-builder downloads (and caches) this version for the target platform.
  const electronVersion = desktopRequire('electron/package.json').version;

  const root = JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8'));
  const version = bundleVersion(root.version, prerelease);
  execFileSync(process.execPath, [join(repository, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: repository, stdio: 'inherit' });

  dropEmptySigningVariables();
  const signing = macSigning();
  // electron-builder skips signing in pull request builds to protect certificates.
  // Ad hoc signing uses none, and the app needs it to start on Apple Silicon.
  if (signing.identity === '-') process.env.CSC_FOR_PULL_REQUEST = 'true';

  // The real path: Windows can give the temporary folder's short name (RUNNER~1),
  // which electron-builder does not match with the long paths npm reports.
  const stage = mkdtempSync(join(realpathSync.native(tmpdir()), 'turbo-app-'));
  try {
    const appDirectory = join(stage, 'app');
    mkdirSync(appDirectory);
    // Install exactly the locked production dependencies, then drop the ones
    // only the browser bundle needed.
    cpSync(join(repository, 'package.json'), join(appDirectory, 'package.json'));
    cpSync(join(repository, 'package-lock.json'), join(appDirectory, 'package-lock.json'));
    npm(['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', ...dependencyTarget(platform, arch)], appDirectory);
    for (const name of FRONTEND_PACKAGES) rmSync(join(appDirectory, 'node_modules', name), { recursive: true, force: true });
    rmSync(join(appDirectory, 'package-lock.json'));
    writeFileSync(join(appDirectory, 'package.json'), `${JSON.stringify(appManifest(root, version), null, 2)}\n`);
    copyInputs(appDirectory);
    // Reads the version, prerelease label included, from the manifest above.
    writeBuildInfo({ directory: appDirectory });

    const target = builder.Platform.fromString(platform);
    const artifacts = await retryWhileBusy(() => builder.build({
      projectDir: appDirectory,
      publish: 'never',
      targets: target.createTarget(unpackedOnly ? 'dir' : null, builder.Arch[arch]),
      config: builderConfig({ outputDirectory, electronVersion, signing })
    }));
    return { version, outputDirectory, artifacts };
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const options = {};
    while (args.length) {
      const flag = args.shift();
      if (flag === '--dir') options.unpackedOnly = true;
      else if (flag === '--prerelease' && args[0]) options.prerelease = args.shift();
      else if (flag === '--output' && args[0]) options.outputDirectory = resolve(args.shift());
      else if (flag === '--platform' && PLATFORMS[args[0]]) options.platform = PLATFORMS[args.shift()];
      else if (flag === '--arch' && ARCHES.includes(args[0])) options.arch = args.shift();
      else {
        throw new Error('Usage: node scripts/package-desktop-app.mjs [--dir] [--platform mac|linux|win] [--arch x64|arm64] '
          + '[--prerelease label] [--output directory]');
      }
    }
    const result = await packageDesktopApp(options);
    console.log(`${brand.name} ${result.version} desktop app in ${result.outputDirectory}:`);
    for (const artifact of result.artifacts) console.log(`  ${artifact}`);
  } catch (error) {
    console.error(`Desktop app packaging failed: ${error.message}`);
    // electron-builder can leave work scheduled that would end the process with 0.
    process.exit(1);
  }
}
