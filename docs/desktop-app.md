# Foristo desktop app

[← README](../README.md)

The desktop app is Foristo in its own window on macOS, Windows or Linux, with no Docker, Podman or browser involved. It contains Foristo's server and starts it when you open the app. Your projects, uploads, version history and settings stay in your user account's application data folder. It works offline, except for AI features, which contact the provider you configure.

To run Foristo in a container instead, see [Run Foristo on your desktop](desktop.md).

## Install

Download the file for your computer from the [latest release](https://github.com/wiktorjl/foristo/releases/latest). While the repository is private, sign in to GitHub with an account that has access to it first.

| Your computer | File |
| --- | --- |
| Windows (x64) | `Foristo-<version>-win-x64.exe` |
| Mac with Apple Silicon (M1 or later) | `Foristo-<version>-mac-arm64.dmg` |
| Mac with an Intel processor | `Foristo-<version>-mac-x64.dmg` |
| Debian, Ubuntu and distributions based on them (x64) | `Foristo-<version>-linux-amd64.deb` |
| Other Linux distributions (x64) | `Foristo-<version>-linux-x86_64.AppImage` |

To see which processor a Mac has, open **Apple menu → About This Mac**. For Linux on ARM, [build the app](#build-the-app) yourself.

The downloads are not signed with an Apple or Microsoft certificate yet, so macOS and Windows warn you the first time. The steps below show how to continue. Check the download first.

### Check the download

Each release has a file named `SHA256SUMS`. Download it to the same folder as the installer and open a terminal there.

- **Linux:** `sha256sum --check --ignore-missing SHA256SUMS`
- **macOS:** `shasum -a 256 --check --ignore-missing SHA256SUMS`
- **Windows (PowerShell):** run `Get-FileHash Foristo-*.exe` and compare the hash with the installer's line in `SHA256SUMS`. Upper and lower case do not matter.

On Linux and macOS, the installer's name followed by `OK` means that the download is intact.

### macOS

Foristo requires macOS 13 Ventura or later. Open the `.dmg` and drag **Foristo** to **Applications**.

macOS blocks the first launch of an unsigned download because Apple cannot check it. To allow it, try to open Foristo once, then open **System Settings → Privacy & Security** and choose **Open Anyway** next to the message about Foristo. Alternatively, run `xattr -dr com.apple.quarantine /Applications/Foristo.app` in Terminal.

The first time you record a voice note, macOS asks whether Foristo may use the microphone.

### Windows

Run the installer. SmartScreen warns about an unsigned installer: choose **More info → Run anyway**. The installer asks whether to install Foristo for you or for everyone on the computer, and where.

### Linux

On Debian and Ubuntu, install the `.deb` with `sudo apt install ./Foristo-<version>-linux-amd64.deb`, then start **Foristo** from your applications. The package includes the AppArmor profile that Ubuntu 24.04 and later need for Chromium's sandbox.

On other distributions, make the AppImage executable (`chmod +x Foristo-*.AppImage`) and run it. Where the system blocks unprivileged user namespaces, as Ubuntu 24.04 and later do, the AppImage runs without Chromium's sandbox. Use the `.deb` there.

## Use

On first launch, choose **Create account**. The account belongs to this computer's copy of Foristo, and Foristo keeps you signed in between launches. The first account is the administrator.

- **Forgotten password.** Choose **File → Reset Password…**, pick the account if there are several, and confirm. Foristo shows a new password; sign in with it and choose your own in the account settings. Your projects and files stay as they are. Anyone who can use your account on this computer can do this, because they can open the data folder anyway.
- **One copy at a time.** Opening Foristo while it is running brings its window forward.
- **Quitting on macOS.** Closing the window keeps Foristo running in the Dock; quit with **⌘Q**.
- **Unsaved changes.** Closing while changes or uploads are still saving asks before discarding them.
- **Links.** Web links in notes open in your default browser.
- **Network access.** Foristo's built-in server listens only on this computer and answers only Foristo's own window, so other programs and web pages cannot reach your data through it.

### Where your data is

**File → Show Data Folder** opens the folder, and **File → Show Logs** opens the server's log.

| Platform | Data folder | Logs |
| --- | --- | --- |
| macOS | `~/Library/Application Support/Turbo/data` | `~/Library/Logs/Foristo` |
| Windows | `%APPDATA%\Turbo\data` | `%APPDATA%\Turbo\logs` |
| Linux | `~/.config/Turbo/data` | `~/.config/Turbo/logs` |

The data folder keeps the name Turbo, which the app had before version 1.1.35, so your projects stay where they are.

The data folder holds `turbo.db` (and SQLite's `-wal`/`-shm` files while Foristo runs), `uploads/`, `backups/` (copies made before upgrades) and, once you save AI credentials, `turbo.db.ai-key`, which is needed to decrypt them. If that file is ever lost, enter your AI keys again; Foristo then adds `turbo.db.replacement.ai-key`. Files in `uploads/quarantine/` are ones that no project uses; Foristo deletes them after 30 days.

## Back up, move or restore

Quit Foristo, then copy the whole data folder somewhere private. To restore, quit Foristo and replace the data folder with your copy.

To go back to a copy that Foristo made in `backups/`, for example because the database is damaged:

1. Quit Foristo.
2. Move `turbo.db`, and `turbo.db-wal` and `turbo.db-shm` if they exist, out of the data folder. Keep them.
3. Copy `turbo.db` from the newest folder in `backups/` into the data folder.
4. Copy the files from that backup's `uploads` folder into `uploads`, without removing any that are there.
5. Open Foristo. Changes made after that backup are only in the files you moved.

If Foristo cannot start, it says why, whether anything was changed, and what to do.

The data folder has the same layout as the container's `/data` volume, so you can move an existing container installation into the app:

1. [Back up the container](desktop.md#back-up-and-restore), for example with `docker compose -p turbo-desktop cp turbo:/data ./turbo-backup`.
2. Open and quit Foristo once, so that the data folder exists.
3. Replace the folder's contents with the contents of `turbo-backup`.

Your accounts and passwords come with the data. Run only one of the two installations against a copy of the data afterwards.

## Update or uninstall

There are no automatic updates yet. To update, download the [latest release](https://github.com/wiktorjl/foristo/releases/latest) and install it over the old version: replace the app in Applications, run the new installer, or install the new `.deb`. Your data folder is kept. On a Mac, updating from version 1.1.31 or older leaves the old **Turbo** app in Applications: quit it and move it to the Trash. Both apps use the same projects. On start, Foristo first saves a backup in `backups/`, then upgrades the database. The backup from before an upgrade is kept for at least 90 days, unless a later upgrade replaces it. If uploaded files are missing or damaged, Foristo still starts, and **File → Show Logs** lists them. An older version of Foristo refuses to open data that a newer version has upgraded, and changes nothing. Install the newer version again, or restore the backup from before the upgrade.

Uninstalling (moving the app to the Trash, using **Apps & features**, or `sudo apt remove turbo`) leaves the data folder in place. Delete it yourself only when you no longer need your projects.

## Build the app

You need this only to change Foristo, or for a computer that the releases do not cover. Build on the operating system you are building for. A Mac app can only be signed and packed into a disk image on macOS; Windows and Linux builds are made on Windows and Linux. You need **Node.js 24+** and this repository:

```bash
npm ci
npm ci --prefix desktop
npm run package:desktop-app
```

`npm ci --prefix desktop` installs Electron and the packaging tools. They are kept apart from the server's dependencies, so container builds never download them. The first build downloads Electron for the target platform (about 100 MB) and caches it.

The installers appear in `release/app/`:

| Platform | Files |
| --- | --- |
| macOS | `Foristo-<version>-mac-<arch>.dmg` |
| Windows | `Foristo-<version>-win-<arch>.exe` (installer) |
| Linux | `Foristo-<version>-linux-<arch>.AppImage` and `.deb` |

`<arch>` is `x64` or `arm64`. Linux packages use their formats' own names for x64: `x86_64` for the AppImage and `amd64` for the `.deb`.

The app is built for the computer's own processor. Add `-- --arch x64` or `-- --arch arm64` to build for the other one, for example an Intel Mac build on Apple Silicon: `npm run package:desktop-app -- --arch x64`. `-- --dir` builds only the unpacked app, which is quicker for testing. `-- --prerelease <label>` labels an unmerged build as a prerelease, as the [container bundle](desktop.md#produce-a-distributable-bundle) does.

A Mac app built without an Apple Developer ID is signed only ad hoc. It opens normally on the Mac that built it, and other Macs [must allow it once](#macos).

### Sign the app

To build a signed and notarized Mac app, use a Mac that has a **Developer ID Application** certificate:

- Set `CSC_NAME` to the certificate's name in your keychain, or set `CSC_LINK` and `CSC_KEY_PASSWORD` to a `.p12` file and its password. The app then runs under the hardened runtime.
- To notarize it as well, also set either `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`, or `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`.

To sign the Windows installer, set `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` to a `.pfx` file and its password. Certificate authorities now issue most code-signing keys only on hardware or in a cloud service, which this build does not support yet.

If a certificate is set but cannot be used, the build fails instead of producing an unsigned app.

### Release builds

The [release workflow](deployment.md#continuous-integration) builds every file in the table under [Install](#install) on its own operating system, installs it and runs the [app test](#develop-and-test) on it. Pull requests do the same with prerelease builds and never publish them.

Releases are unsigned until you add these secrets to the GitHub repository, under **Settings → Secrets and variables → Actions**. Encode a certificate file as one line, for example with `base64 -w0 certificate.p12` on Linux or `base64 -i certificate.p12` on macOS.

| Secret | Value |
| --- | --- |
| `MACOS_CSC_LINK` | Developer ID Application certificate (`.p12`), base64 |
| `MACOS_CSC_KEY_PASSWORD` | Its password |
| `APPLE_ID` | Apple Account email, for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | [App-specific password](https://support.apple.com/102654) of that account |
| `APPLE_TEAM_ID` | Apple Developer team ID |
| `WINDOWS_CSC_LINK` | Windows code-signing certificate (`.pfx`), base64 |
| `WINDOWS_CSC_KEY_PASSWORD` | Its password |

Pull request builds never receive them.

## Develop and test

Run the app from the checkout. It keeps its data in a separate **Turbo Development** folder next to the installed app's:

```bash
npm run start:desktop-app
```

On Linux systems where Chromium's sandbox is unavailable, such as containers and Ubuntu 24.04 without the `.deb`'s AppArmor profile, add `-- --no-sandbox` for development only.

`npm run test:desktop-app` launches the app and checks it end to end:

- signing up, uploads and thumbnails;
- the server's refusal of requests from outside the window;
- links, the prompt about unsaved changes, and recovery from a crashed window;
- resetting a forgotten password from the menu;
- a single running copy and a clean shutdown;
- a second launch that keeps the session and the data.

To test a packaged build instead, pass its executable:

```bash
npm run test:desktop-app -- --executable release/app/mac-arm64/Foristo.app/Contents/MacOS/Foristo   # macOS (mac/ on Intel)
npm run test:desktop-app -- --executable release\app\win-unpacked\Foristo.exe                     # Windows
npm run test:desktop-app -- --executable release/app/linux-unpacked/turbo                       # Linux (linux-arm64-unpacked on ARM)
```

Other arguments go to Electron. On Linux without a display, add `--ozone-platform=headless`; where the sandbox is unavailable, add `--no-sandbox`.

The [architecture overview](architecture.md#desktop-app) explains how the app is put together. To change the name or icon, see [branding](branding.md).
