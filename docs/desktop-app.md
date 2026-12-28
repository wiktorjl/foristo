# Foristo desktop app

[← README](../README.md)

The desktop app is Foristo in its own window on macOS, Windows or Linux, with no Docker, Podman or browser involved. It contains Foristo's server and starts it when you open the app. Your projects, uploads, version history and settings stay in your user account's application data folder. It works offline, except for AI features, which contact the provider you configure.

To run Foristo in a container instead, see [Run Foristo on your desktop](desktop.md).

## Build the app

Build on the operating system you are building for. A Mac app can only be signed and packed into a disk image on macOS; Windows and Linux builds are made on Windows and Linux. You need **Node.js 24+** and this repository:

```bash
npm ci
npm ci --prefix desktop
npm run package:desktop-app
```

`npm ci --prefix desktop` installs Electron and the packaging tools. They are kept apart from the server's dependencies, so container builds never download them. The first build downloads Electron for the target platform (about 100 MB) and caches it.

The installers appear in `release/app/`:

| Platform | Files |
| --- | --- |
| macOS | `Foristo-<version>-mac-<arch>.dmg` and `.zip` |
| Windows | `Foristo-<version>-win-<arch>.exe` (installer) |
| Linux | `Foristo-<version>-linux-<arch>.AppImage` and `.deb` |

The app is built for the computer's own processor. Add `-- --arch x64` or `-- --arch arm64` to build for the other one, for example an Intel Mac build on Apple Silicon: `npm run package:desktop-app -- --arch x64`. `-- --dir` builds only the unpacked app, which is quicker for testing. `-- --prerelease <label>` labels an unmerged build as a prerelease, as the [container bundle](desktop.md#produce-a-distributable-bundle) does.

## Install

### macOS

Download the installer from the latest successful GitLab pipeline on `main` for [Apple Silicon (arm64)](https://gitlab.com/wiktorjl/turbo-maps/-/jobs/artifacts/main/download?job=build-macos-dmg%3A%20%5Barm64%5D) or [Intel (x64)](https://gitlab.com/wiktorjl/turbo-maps/-/jobs/artifacts/main/download?job=build-macos-dmg%3A%20%5Bx64%5D). Check **Apple menu → About This Mac** if you're unsure. Foristo requires macOS 13 Ventura or later.

Unzip the download and open `release/app/`. To check the download, run `shasum -a 256 -c *.dmg.sha256` in that folder. Open the `.dmg` and drag **Foristo** to **Applications**.

A build made without an Apple Developer ID is signed only ad hoc. It opens normally on the Mac that built it. Another Mac blocks its first launch because Apple cannot check it. To allow it, try to open Foristo once, then open **System Settings → Privacy & Security** and choose **Open Anyway** next to the message about Foristo. Alternatively, run `xattr -dr com.apple.quarantine /Applications/Foristo.app` in Terminal.

To distribute a signed and notarized app, build on a Mac that has a **Developer ID Application** certificate:

- Set `CSC_NAME` to the certificate's name in your keychain, or set `CSC_LINK` and `CSC_KEY_PASSWORD` to a `.p12` file and its password. The app then runs under the hardened runtime.
- To notarize it as well, also set either `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`, or `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`.

The first time you record a voice note, macOS asks whether Foristo may use the microphone.

### Windows

Run the installer. It asks whether to install Foristo for you or for everyone on the computer, and where. An installer without a code-signing certificate triggers a SmartScreen warning: choose **More info → Run anyway**.

### Linux

On Debian and Ubuntu, install the `.deb` with `sudo apt install ./Foristo-<version>-linux-<arch>.deb`, then start **Foristo** from your applications. The package includes the AppArmor profile that Ubuntu 24.04 and later need for Chromium's sandbox.

On other distributions, make the AppImage executable (`chmod +x Foristo-*.AppImage`) and run it. On Ubuntu 24.04 and later, an AppImage stops at start-up with a message about the "SUID sandbox helper", because AppArmor blocks the sandbox it needs. Use the `.deb` there.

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

There are no automatic updates yet. To update, install the newer build over the old one: replace the app in Applications, run the new installer, or install the new `.deb`. Your data folder is kept. On a Mac, updating from version 1.1.31 or older leaves the old **Turbo** app in Applications: quit it and move it to the Trash. Both apps use the same projects. On start, Foristo first saves a backup in `backups/`, then upgrades the database. The backup from before an upgrade is kept for at least 90 days, unless a later upgrade replaces it. If uploaded files are missing or damaged, Foristo still starts, and **File → Show Logs** lists them. An older version of Foristo refuses to open data that a newer version has upgraded, and changes nothing. Install the newer version again, or restore the backup from before the upgrade.

Uninstalling (moving the app to the Trash, using **Apps & features**, or `sudo apt remove turbo`) leaves the data folder in place. Delete it yourself only when you no longer need your projects.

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
