# Run Foristo on your desktop

[← README](../README.md)

For Foristo in its own window without Docker or Podman, see the [desktop app](desktop-app.md). This page runs Foristo's server in a container on your computer.

Foristo runs as one Linux container and opens in your browser at **http://localhost:3000**. SQLite, uploads, version history, accounts, and saved AI credential keys live together in a persistent named volume. No separate database service is required.

## Prerequisites

Choose one container engine:

- **Docker:** install and start [Docker Desktop](https://docs.docker.com/desktop/), which [includes Compose](https://docs.docker.com/compose/install/). On Linux, Docker Engine with the Compose plugin also works. Use Linux containers on Windows.
- **Podman:** install [Podman](https://podman.io/docs/installation) or Podman Desktop and start the engine. On macOS and Windows, [create and start a Podman machine](https://docs.podman.io/en/stable/markdown/podman-machine-init.1.html) if one is not already running: `podman machine init --now`. On later launches, use `podman machine start`. Linux can run rootless Podman directly.

The first build needs internet access to download the public Node image and npm dependencies. Users do not need Node.js, Git, or access to Foristo's private container registry. The build uses the engine's native Linux architecture, including ARM64 on Apple Silicon; it does not force the AMD64 architecture of the published image.

## Install with Docker Compose

Extract `foristo-desktop-<version>.tar.gz` using an archive utility, or `tar -xzf foristo-desktop-<version>.tar.gz`. Open a terminal in the extracted directory containing `compose.yaml`. The following commands work in PowerShell, macOS Terminal, and Linux shells:

```bash
docker compose -p turbo-desktop up -d --build
docker compose -p turbo-desktop ps
```

Wait for the service to become healthy, then open **http://localhost:3000**. Choose **Create account** and set a username and a password of at least eight characters. The first account is the administrator and can turn off further sign-ups in **Settings and account**. If you forget your password, [reset it from the terminal](deployment.md#reset-a-password): `docker compose -p turbo-desktop exec turbo node scripts/reset-password.mjs /data/turbo.db <username>`.

The fixed `-p turbo-desktop` project name keeps management commands working when you extract a later release into a different directory. Keep using the same engine: Docker and Podman store images and volumes separately. Only run one Foristo deployment against a data volume at a time.

The supplied settings bind to `127.0.0.1`, run the app as UID 1000 with a read-only container filesystem, and write application data to the `turbo-data` volume. A reverse proxy and HTTPS are unnecessary for this localhost setup. Leave `TURBO_TRUST_PROXY=0` and `TURBO_BASE_PATH=/` for desktop use.

## Install with Podman

If a [Compose provider](https://docs.podman.io/en/latest/markdown/podman-compose.1.html) is installed, use:

```bash
podman compose -p turbo-desktop up -d --build
podman compose -p turbo-desktop ps
```

Use `podman` in place of `docker` in the remaining Compose commands. If `podman compose` reports a missing external provider, you can run directly without installing one:

```bash
podman build -f Containerfile -t localhost/turbo:latest .
podman run -d --name turbo-desktop --restart unless-stopped --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true -p 127.0.0.1:3000:3000 -v turbo-data:/data localhost/turbo:latest
```

These are single-line commands so they work in PowerShell as well as Unix shells. The direct run uses the image's desktop defaults; it does not read `.env`. To customize it, pass `-e` environment settings and change `-p` or `-v` explicitly. For example, use `-p 127.0.0.1:3001:3000` to open Foristo at `http://localhost:3001`.

## Everyday use

Open **Settings and account → About Foristo** for recent features and fixes, the
image build date, and when this build went live. Restarts keep the live date.
The commit SHA is unavailable in local builds unless supplied as described in
[build information](deployment.md#build-information-and-changelog).

For Compose installations:

| Action | Docker command (use `podman` for Podman) |
| --- | --- |
| Stop | `docker compose -p turbo-desktop stop` |
| Start again | `docker compose -p turbo-desktop up -d` |
| See status | `docker compose -p turbo-desktop ps` |
| Follow logs | `docker compose -p turbo-desktop logs -f turbo` |
| Remove containers, keep data | `docker compose -p turbo-desktop down` |

For direct Podman installations, use `podman stop --time 15 turbo-desktop`, `podman start turbo-desktop`, `podman ps -a`, and `podman logs -f turbo-desktop` instead.

Keep Docker Desktop or the Podman machine running while using Foristo. If you stop the engine or restart the computer, start the engine and then start Foristo again. The `unless-stopped` restart policy does not start the desktop engine itself. Closing the browser does not stop Foristo.

Your browser can offer to install Foristo as an app using its address-bar or menu installation option, opening it in a separate window. The local container must still run to load and save maps. Maps and uploaded files stay local; configured AI or transcription providers receive the content you send to them. Fonts are bundled with the app and work without internet access.

## Change the port or other settings

Copy `.env.example` to `.env` using your file manager or editor. To use another port, set `TURBO_PORT=3001`, then rerun your Compose `up -d` command and open `http://localhost:3001`. Other settings, including upload limits and allowed local AI origins, are described in `.env.example` and the [guide](guide.md). When an AI provider runs on the host, `localhost` inside the app container refers to the container itself; configure an engine-supported host address and allow that exact origin via `TURBO_AI_ALLOWED_ORIGINS`.

## Back up and restore

Back up before upgrades. For Compose, stop the app so SQLite and uploaded files form a consistent snapshot, copy **all** of `/data` into a new backup folder, then start it again:

```bash
docker compose -p turbo-desktop stop
docker compose -p turbo-desktop cp turbo:/data ./turbo-backup
docker compose -p turbo-desktop start
```

Use a new folder name for each backup. For direct Podman, stop with `podman stop --time 15 turbo-desktop`, copy with `podman cp turbo-desktop:/data ./turbo-backup`, and restart with `podman start turbo-desktop`. A full backup includes `turbo.db`, any SQLite sidecar files, `uploads/`, and any files ending in `.ai-key`. Keep these together: the AI key files are needed to decrypt saved credentials. Store backups privately.

To restore, stop Foristo and copy the backup into a **new** volume, preserving your existing data. For Docker (use `podman` throughout for Podman):

```bash
docker volume create turbo-data-restored
docker create --name turbo-restore --user 0 --entrypoint sh -v turbo-data-restored:/data localhost/turbo:latest -c "chown -R 1000:1000 /data"
docker cp ./turbo-backup/. turbo-restore:/data/
docker start -a turbo-restore
docker rm turbo-restore
```

For Compose, set `TURBO_DATA_VOLUME=turbo-data-restored` in `.env` and run `docker compose -p turbo-desktop up -d`. For direct Podman, remove the stopped container with `podman rm turbo-desktop` and rerun the installation's `podman run` command using `-v turbo-data-restored:/data`. Verify sign-in, maps, and file downloads before retiring the old volume. You can transfer the same backup between engines or computers using this procedure.

## Upgrade or uninstall

For Compose, back up and stop the old installation. Extract the new bundle, copy your existing `.env` into it if you customized settings, and run `docker compose -p turbo-desktop up -d --build` from the new directory. The same `turbo-data` volume (or your configured `TURBO_DATA_VOLUME`) is reused. The app migrates its database on startup; restoring an older image alone does not roll back database changes. If some uploaded files are missing or damaged, the app still starts and lists them in its log (`docker compose -p turbo-desktop logs turbo`). See [Backup](deployment.md#backup) for what to do.

For direct Podman, back up, rebuild with the installation's `podman build` command, stop and remove the old container, then rerun the `podman run` command with the same volume and settings.

To uninstall, use Compose `down` or stop and remove the direct Podman container. This keeps your data volume. `compose down --volumes` and `volume rm turbo-data` erase stored data; use them only when you intend to delete it. Removing a desktop engine's VM or resetting its storage can also delete its volumes, so keep backups outside the engine.

## Produce a distributable bundle

Maintainers with Node.js 24+ and `tar` available can run:

```bash
npm run package:desktop
```

This creates `release/foristo-desktop-<version>.tar.gz` and its `.sha256` checksum. The archive contains the source, lockfile, public assets, container recipe, Compose configuration, and documentation required to build locally. It deliberately excludes local databases, uploads, `.env`, dependencies, and build output. Share the archive and checksum with users. For checksum verification, use `sha256sum -c <archive>.sha256` on Linux, `shasum -a 256 <archive>` on macOS, or `Get-FileHash <archive> -Algorithm SHA256` in PowerShell and compare it with the checksum file.

Every [release](https://github.com/wiktorjl/foristo/releases) offers this bundle, with its checksum in that release's `SHA256SUMS`. Bundles from pull requests and other unmerged branches are prereleases, kept for a few days as the `source-bundle` artifact of their workflow run. They are named `foristo-desktop-<version>-pre.g<short-sha>.tar.gz` and report that version in **About Foristo**, because only the default-branch build is the release its version names. To label a local bundle the same way, run `npm run package:desktop -- --prerelease <label>`. This is a source bundle: the first installation needs network access. For a completely disconnected installation, build and tag the image as `localhost/turbo:latest` on a connected machine with the same Linux architecture, transfer it with your engine's `save` / `load` commands, and use `compose -p turbo-desktop up -d --no-build` or the direct `podman run` command. Compose's `pull_policy: never` keeps it using the local image. Application data is transferred separately through a backup.

To validate an actual container locally:

```bash
npm run test:container -- --engine docker
npm run test:container -- --engine podman
```

The check builds the image and verifies non-root startup, the frontend and manifest icons, account creation, map changes, and attachment downloads after container recreation. It creates uniquely named temporary containers, an image, and a data volume and removes them afterward. It requires a running engine and does not use your installed Foristo volume. macOS, Windows, and ARM64 builds should also be exercised on those machines before advertising a release as tested there.
