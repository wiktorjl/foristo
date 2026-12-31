# Deployment and operations

[← README](../README.md)

For local Windows, macOS, or Linux installations with Docker or Podman, start with the [desktop installation guide](desktop.md).

## Continuous integration

GitHub Actions tests every change, and publishes a release when you decide to make one. The workflows are in [`.github/workflows/`](../.github/workflows/):

| Workflow | Runs | Does |
| --- | --- | --- |
| `ci.yml` | on pull requests to `main`, or started by hand | runs the checks and builds what a release contains, without publishing |
| `ci.yml` | after every merge to `main` | runs the checks only |
| `prepare-release.yml` | started by hand | raises the version and dates the changelog on a new branch |
| `release.yml` | when a merge to `main` raises the version, or started by hand | runs the checks, builds, and publishes the version in `package.json` |
| `stop-ci.yml` | when a pull request is merged or closed | stops its checks |

`ci.yml` and `release.yml` use the same building blocks:

- `checks.yml`: lint, JavaScript contract checks, formatting, `npm test`, every browser test in Chromium, the source bundle, and the release check. Builds start only after these pass.
- `firefox.yml`: the tests listed in `tests/firefox-tests.txt`, whose features depend on the browser engine. They must pass on a pull request, but a release does not wait for them.
- `image.yml`: the container image for Linux AMD64, started and tested with `scripts/smoke-container.mjs`.
- `desktop.yml`: the [desktop app](desktop-app.md) for Linux, Windows and macOS, each built and started on its own system.

Macs are the scarcest machines on GitHub, and a job that finds none is cancelled after a while. So a pull request builds the Mac app only if it changes the desktop app or its packaging. To build it for any other branch, start `ci.yml` by hand there (**Actions → CI → Run workflow**).

A pull request's builds are attached to its run for a few days. The installers and the source bundle are labelled as a test build of the next version, such as `1.2.4-pre.g1a2b3c4d`, in the filename and in **About Foristo**.

### Make a release

Merging does not release anything. Pull requests leave the version alone and describe what they change under `## Unreleased` in `CHANGELOG.md`. When you want to release what has been merged:

1. Open **Actions → Prepare a release** and choose **Run workflow**. Leave the version empty for the next patch, or enter one, such as `1.2.0`.
2. When the run finishes, open the pull request from the link in its summary. It contains only the new version number and the dated changelog section.
3. Merge it once **CI passed** is green. That starts `release.yml`, which publishes the version.

What you merge after that goes into the next release, and neither delays nor replaces this one. If something else with changelog entries is merged before the release's pull request, close it, delete its branch and start again. The release check fails if entries are left under `## Unreleased`.

### What a release contains

Each release is on the [Releases page](https://github.com/wiktorjl/foristo/releases) under the tag `v<version>`, with the installers, the [source bundle](desktop.md#produce-a-distributable-bundle), a `SHA256SUMS` file, and the version's changelog. If a version was never published, the next release lists its changes too.

The container image is `ghcr.io/wiktorjl/foristo`, tagged `v<version>`, `sha-<commit>`, `sha-<short commit>` and `latest`. The release build is pushed as `candidate-<run>` first and tested from the registry. The digest that passed then gets the release tags, so nothing is rebuilt after the test.

Don't delete `candidate-` versions of the package in bulk: GitHub deletes an image with all its tags, and a released image keeps its candidate tag next to `v<version>` and `latest`. Only an image with nothing but a candidate tag, left by a failed release, is safe to delete.

In a public repository, the files and the image also get [attestations](https://docs.github.com/en/actions/concepts/security/artifact-attestations). `gh attestation verify <file> --repo wiktorjl/foristo` checks that a file was built here.

### When a release fails

The files are uploaded to a draft release, then the image gets its tags, and last the draft is made public. Until then nobody sees a half-finished release. Choose **Re-run failed jobs** on the run: it replaces the draft and keeps an image that already has its version tag. A published version is never changed, and a tag that names another commit stops the release.

If the release needs a fix, merge the fix without raising the version. Then choose **Actions → Release → Run workflow** on `main`, which publishes the version that is still missing. If the image already has its version tag, that version belongs to the earlier commit, and you need to prepare the next one instead.

### Repository settings

These are not part of the workflows, so a fork must set them too:

- **Settings → Branches** (or **Rules**): protect `main`, require pull requests, and require the check **CI passed**. Requiring branches to be up to date before merging is optional: it finds conflicts between two changes before the merge, and the checks on `main` find them after it. Private repositories need GitHub Pro or Team for this.
- **Settings → General → Releases**: enable release immutability, so that nobody can change a published release or its tag.
- **Settings → Actions → General**: the workflows ask for the permissions they need, so the default can stay **Read repository contents**.
- After the first release, check under the package's settings that it is linked to this repository, and choose its visibility.
- To sign the desktop app, add the [signing secrets](desktop-app.md#release-builds).

In a private repository, runs use up the plan's included compute and storage. macOS runners cost about ten times as much per minute as Linux ones. A release deletes its build artifacts once the files are on the release page.

### Check an image yourself

Run the local image check with `npm run test:container -- --engine docker` (or `podman`). To check a published image without rebuilding or removing it:

```bash
npm run test:container -- --engine docker --image ghcr.io/wiktorjl/foristo@sha256:IMAGE_DIGEST
```

The image must carry its OCI source revision, version, and creation timestamp. For a remote Docker daemon, add `--host` with its address; local checks bind only to localhost. See [`benchmarks/README.md`](../benchmarks/README.md) for the separate save-path performance checks.

## Build information and changelog

Open **Settings and account → About Foristo** to see the app version, full commit SHA,
image build time, deployment live date, server startup time, and recent features
and fixes from [`CHANGELOG.md`](../CHANGELOG.md). The authenticated
`GET /api/app-info` endpoint provides the same data and the ten most recent deployments.
It also works under `TURBO_BASE_PATH`.

CI embeds `build-info.json` in the image using the full commit SHA and the UTC
time the image build begins. The OCI `created` label uses that same timestamp,
not the commit's date. Build completion and registry push can happen later.
The changelog is copied from the same checkout; it never fetches a newer log at runtime.

The **deployment live date** is recorded when the HTTP listener is ready, after
initialization. SQLite preserves it when the same image restarts or its container
is recreated. A different image, including a rollback, creates a new deployment
record. The **server startup time** changes on each restart. This is when Foristo
began serving on its own port; an external proxy or load balancer may route
traffic later. Only deployments made after installing this feature are recorded.
Keep the database volume to preserve deployment history, and run one instance per volume.

For a local build from a Git checkout, supply the SHA explicitly (Git metadata
is excluded from the build context):

```bash
docker build -f Containerfile --build-arg TURBO_COMMIT_SHA="$(git rev-parse HEAD)" -t localhost/turbo:latest .
```

Use `podman` in place of `docker` as needed. With Compose, set `TURBO_COMMIT_SHA`
in the build environment or `.env` before `up -d --build`. An optional
`TURBO_BUILD_DATE` build argument supplies an ISO 8601 UTC timestamp; otherwise,
local builds stamp the metadata step's current UTC time. Cached images retain
their original metadata. A build without a supplied SHA shows **Unavailable**;
a source-only `npm start` has no image build or deployment date. These build
arguments cannot change an already built image at runtime.

Contributors and agents should follow [`AGENTS.md`](../AGENTS.md) and update
`CHANGELOG.md` for user-visible changes in the same change.

## Deploy on a VPS with Podman

The image builds the frontend with Vite, serves it from Express, runs as non-root UID 1000, and stores SQLite at `/data/turbo.db` and uploaded files at `/data/uploads` in the same persistent volume. Only port `3000` is exposed.

### Compose

Install a Compose provider first if needed (Debian/Ubuntu: `sudo apt install podman-compose`).

```bash
cp .env.example .env
podman compose up -d --build
curl http://127.0.0.1:3000/healthz
```

By default the app binds to `127.0.0.1:3000`, so it is only reachable through a reverse proxy on the VPS. To expose it directly, set `TURBO_BIND_ADDR=0.0.0.0` in `.env` and restrict the port with your provider's firewall. Set `TURBO_TRUST_PROXY=1` when a reverse proxy terminates connections, so rate limits see real client IPs. If requests arrive with `X-Forwarded-For` while it is off, the server logs a one-time warning: every client of that proxy then shares one sign-in rate limit. Never enable it on a directly exposed port, where clients could spoof their address.

The container keeps data in the named volume `turbo-data`; it survives container rebuilds and restarts. If you replace the volume with a bind mount, make it writable by UID/GID `1000`.

### Serve under a URL prefix

Set `TURBO_BASE_PATH=/turbo/` in your existing `.env`, then recreate the container:

```bash
podman compose up -d --force-recreate turbo
```

This is a **runtime setting**: the same built image works at `/`, `/turbo/`, or a nested prefix such as `/apps/turbo/`. Prefixes must start with `/` and contain path segments made of letters, digits, `-`, or `_`; the first segment cannot be the reserved `api`, `assets`, or `healthz`. A trailing slash is added if omitted. The HTML base URL controls both frontend assets and API calls. The server accepts proxies that strip the prefix and proxies that preserve it; the root health endpoint remains `/healthz`.

Build the updated image once when upgrading from an older version: `podman compose up -d --build turbo`. Subsequent prefix changes only require recreating the container. Leave `TURBO_BASE_PATH=/` for a dedicated hostname or port.

For Tailscale Serve, also set `TURBO_TRUST_PROXY=1` in `.env` before recreating, then add the route:

```bash
sudo tailscale serve --bg --https=443 --set-path=/turbo http://127.0.0.1:3000
tailscale serve status
```

Open `https://YOUR-DEVICE.YOUR-TAILNET.ts.net/turbo/`. Other apps can use the same host at `/` or another path.

The supplied Quadlet unit already sets `Environment=TURBO_BASE_PATH=/turbo/`; edit that line for another prefix. With `podman run`, pass `-e TURBO_BASE_PATH=/turbo/`. Outside containers, build normally with `npm run build`, then start with `TURBO_BASE_PATH=/turbo/ npm start`. With `NODE_ENV=production` (as in the container image) the server refuses to start without a build instead of falling back to the development server. This setting applies to the production frontend; Vite development mode uses `/`.

### systemd Quadlet (no compose plugin required)

The supplied unit runs `ghcr.io/wiktorjl/foristo:latest`, published to the GitHub Container Registry (GHCR) by [the release workflow](#continuous-integration) after its checks pass. Every release moves that tag; to decide yourself when to update, [pin a release](#pin-a-release). The image is for Linux AMD64.

The image is public, so no registry login is needed. The unit names `~/.config/containers/auth.json` as its credentials file for startup pulls and automatic updates, and Podman can refuse to pull when a file named this way is missing. The commands below create an empty one unless you already have it.

If you publish your own build as a private package, log in with `podman login --authfile ~/.config/containers/auth.json ghcr.io`, using your GitHub username and a [personal access token (classic)](https://github.com/settings/tokens/new?scopes=read:packages) with only the `read:packages` scope. Updates stop when that token expires.

```bash
mkdir -p ~/.config/containers
[ -e ~/.config/containers/auth.json ] || echo '{}' > ~/.config/containers/auth.json
podman pull --authfile ~/.config/containers/auth.json ghcr.io/wiktorjl/foristo:latest
mkdir -p ~/.config/containers/systemd
cp deploy/turbo.container ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start turbo.service
loginctl enable-linger "$USER"
curl http://127.0.0.1:3000/healthz
```

For rootful Podman, create `/root/.config/containers/auth.json` the same way, run the pull command with `sudo` and `--authfile /root/.config/containers/auth.json`, copy the unit to `/etc/containers/systemd/`, and manage it with `sudo systemctl` without `--user`. The unit's `%h` resolves to the service user's home (`/root` for the system service). The supplied unit binds to localhost, enables proxy trust, and serves the app under `/turbo/`; change or remove its `TURBO_BASE_PATH` line for another prefix or a dedicated hostname. To run a locally built image instead, build it with `podman build -f Containerfile -t localhost/turbo:latest .`, set `Image=localhost/turbo:latest` in the unit, and remove `AutoUpdate=registry` and the `io.containers.autoupdate.authfile` label.

### Move an existing VPS from the GitLab registry

Releases from 1.1.52 on are published only to GHCR. A VPS whose unit still names an image on `registry.gitlab.com` keeps running, but gets no more updates.

Wait for the first successful release on GitHub, then run the `podman pull` command above on the VPS. Compare the version in **About Foristo** with that release: do not move to an older one, which cannot open a database that a newer version has upgraded. Back up the [data volume](#backup) before switching images. Keep the existing `turbo-data` volume and any local port, prefix, proxy, or storage settings.

Back up the installed unit outside the Quadlet directory before editing it:

```bash
cp ~/.config/containers/systemd/turbo.container ~/turbo.container.bak
```

In the installed `turbo.container`, change the `Image=` line. The auth settings name a file, not a registry, so they stay as they are; add them if your unit has none:

```ini
[Container]
Image=ghcr.io/wiktorjl/foristo:latest
AutoUpdate=registry
Label=io.containers.autoupdate.authfile=%h/.config/containers/auth.json

[Service]
Environment=REGISTRY_AUTH_FILE=%h/.config/containers/auth.json
```

If you pinned a release, name one that exists on GHCR, `v1.1.52` or later. Recreate the service so the running container uses the new image:

```bash
systemctl --user daemon-reload
systemctl --user restart turbo.service
systemctl --user status turbo.service
curl http://127.0.0.1:3000/healthz
podman auto-update --dry-run
```

The auto-update timer follows the registry named by the container and needs no change. Check that the dry run lists the GHCR image without an error, then remove the GitLab login if no other containers need it:

```bash
podman logout --authfile ~/.config/containers/auth.json registry.gitlab.com
```

If you also logged in without `--authfile`, run `podman logout registry.gitlab.com` too. Revoke the GitLab deploy token or personal access token if it was only for Foristo. To go back, restore the saved unit, and restore the backup too if the newer version upgraded the database. Compose builds locally and needs no registry login.

### Pin a release

`:latest` moves with every release, so an automatic update or a new pull can bring a version you have not read about, and upgrade your database with it. Each release also has a `v<version>` tag that never moves. To stay on one until you choose otherwise, name it in the unit:

```ini
Image=ghcr.io/wiktorjl/foristo:v1.1.52
```

Then run `systemctl --user daemon-reload` and `systemctl --user restart turbo.service`. `AutoUpdate=registry` finds nothing to update while a release is pinned. To update, read `CHANGELOG.md`, change the version and restart again. Going back to an older version may also need the snapshot taken before the upgrade; see [Backup](#backup). Compose builds the checkout you have, so there you stay on a release by checking out its version.

### Automatic updates

With `AutoUpdate=registry`, `podman auto-update` restarts the service when a newer `:latest` is published. The unit's [`io.containers.autoupdate.authfile` label](https://docs.podman.io/en/latest/markdown/podman-auto-update.1.html#authfile-path) supplies the persistent registry credentials to the updater. `Notify=healthy` holds the start until `/healthz` passes, so an image that never becomes healthy fails the restart and Podman rolls back to the previous image. Rollback restores the image, not the data. If the failed image had already upgraded the database schema (migrations run on startup, before the health check can pass), the previous image refuses to start and says that a newer version has already upgraded this database, so the automatic rollback cannot bring the service back on its own. Either fix forward with a newer image or restore the snapshot the failed image took before upgrading — the newest one in `TURBO_BACKUP_DIR` whose `manifest.json` has `"reason": "schema-upgrade"` — together with the previous image, as described in [Backup](#backup). A failed image does not overwrite that snapshot when it restarts. To return to a specific release on purpose, set `Image=` to its `v<version>` tag.

The timer runs daily by default. To check every 10 minutes:

```bash
mkdir -p ~/.config/systemd/user/podman-auto-update.timer.d
printf '[Timer]\nOnCalendar=\nOnCalendar=*:0/10\nRandomizedDelaySec=0\n' \
  > ~/.config/systemd/user/podman-auto-update.timer.d/override.conf
systemctl --user daemon-reload
systemctl --user enable --now podman-auto-update.timer
```

`podman auto-update --dry-run` shows whether an update is pending, `podman auto-update` applies it immediately, and `journalctl --user -u podman-auto-update.service` lists past runs. Replaced images stay on disk until `podman image prune`.

### Remove automatic updates or uninstall

To stop automatic checks and pulls for Foristo while keeping it running, remove `AutoUpdate=registry` and any `Label=io.containers.autoupdate.authfile=...` line from the installed `turbo.container`, then recreate the container to remove its update labels:

```bash
systemctl --user daemon-reload
systemctl --user restart turbo.service
podman auto-update --dry-run
```

Foristo should no longer appear in the dry run. Keep the auth file and the `[Service]` auth environment setting if you still want manual pulls or startup pulls when the image is absent. The timer is shared by all auto-updated Podman containers. Only if no other containers need it, disable it and remove the ten-minute override created above:

```bash
systemctl --user disable --now podman-auto-update.timer
systemctl --user stop podman-auto-update.service
rm -f ~/.config/systemd/user/podman-auto-update.timer.d/override.conf
systemctl --user daemon-reload
```

To uninstall the Quadlet deployment entirely, stop it through systemd, remove its source unit, and reload. Do not try to disable the generated `turbo.service`; Quadlet generates its startup links from the source file's `[Install]` section.

```bash
systemctl --user stop turbo.service
rm -f ~/.config/containers/systemd/turbo.container
systemctl --user daemon-reload
```

Remove any Foristo-specific Quadlet or service drop-ins you added, and use the timer cleanup above if Foristo was its only consumer. This leaves the `turbo-data` volume intact. To remove a Compose deployment instead, run `podman compose down` from its project directory, without `--volumes`. Do not delete `turbo-data` unless you intend to erase the database and uploads and have a verified backup.

If you logged in to the registry for Foristo, remove the saved login after uninstalling, unless other applications use it:

```bash
podman logout --authfile ~/.config/containers/auth.json ghcr.io
```

If you also logged in without `--authfile`, run `podman logout ghcr.io` to remove that login. Revoke the GitHub token if it was only for Foristo. If this server ever used the GitLab registry, do the same for `registry.gitlab.com` and its token. Do not delete the entire auth file, which may contain other registries. Cached images can be removed with `podman image rm <image-reference>` once no containers use them; the data volume is separate.

For a rootful installation, use `sudo podman`, `sudo systemctl` without `--user`, `/etc/containers/systemd/turbo.container`, `/etc/systemd/system/podman-auto-update.timer.d/override.conf`, and `/root/.config/containers/auth.json` instead. If lingering was enabled only for Foristo and no other user services need to run after logout, it can also be undone with `loginctl disable-linger "$USER"`.

### First account

On a new server, the first account created is its administrator. Create yours before the server is reachable by others, or choose the administrator in advance: set `TURBO_ADMIN_USERNAME` and `TURBO_ADMIN_PASSWORD` together in `.env` before the first Compose start. Set `TURBO_ALLOW_SIGNUPS=0` to close public registration at the same time. Sign in with those credentials, then clear both bootstrap values and recreate the container. Bootstrap creates a new non-demo administrator; it refuses to elevate an existing non-admin account and never resets an existing administrator's password.

Without an explicit registration override, new installations allow sign-ups and existing installations keep their saved policy. Administrators can change the saved policy in Settings. Leaving `TURBO_ALLOW_SIGNUPS` blank preserves it across restarts; setting it to `0` or `1` applies that policy each boot. Foristo never promotes an account of an existing installation by itself: if yours has no administrator, choose one with `scripts/reset-password.mjs <database> <username> --make-admin` as shown below.

The demo account `demo`/`demo` exists only when `TURBO_SEED_DEMO=1`. Its password is public, so visitors can neither change it nor delete the account. Versions up to 1.1.26 created it by default outside containers. With the setting off, such an account can no longer sign in with the password `demo` if it only holds the unchanged samples. If it holds projects of its own, it keeps working and the log warns at each start; change its password then.

### Reset a password

There is no reset by email. Whoever runs the server sets a new random password, which the command prints:

```bash
podman exec turbo node scripts/reset-password.mjs /data/turbo.db                       # list the accounts
podman exec turbo node scripts/reset-password.mjs /data/turbo.db <username>            # set a new password
podman exec turbo node scripts/reset-password.mjs /data/turbo.db <username> --make-admin   # make an administrator
```

The server can keep running. The account is signed out everywhere and its projects are not touched. Give the person the password and ask them to change it in the account settings. For Compose, use `podman compose exec turbo` in place of `podman exec turbo`, and `docker` as appropriate. Outside containers, run the script from the checkout with the path of your database. In the desktop app, use [File → Reset Password…](desktop-app.md#use).

Changing `TURBO_ADMIN_PASSWORD` does not change an existing password; the log says so at start.

### Sign-in limits

Each client address gets 100 failed sign-ins per 15 minutes, and 10 for one username. Someone who signed in from an address before can still sign in there when others use up its 100. Behind a reverse proxy, set `TURBO_TRUST_PROXY=1`; otherwise all visitors share the proxy's address and its limit. When very many people sign in at the same moment, Foristo asks some to try again in a few seconds. People who are signed in are not affected.

### Account limits

The account settings provide password changes, session revocation, and account deletion. Password changes revoke other sessions. An account stays signed in at up to 1000 places; one more sign-in ends the session that was used least recently. Uploaded bytes retained by history count toward the account storage quota until they can be reclaimed.

Text has its own limits, counted as UTF-8 bytes plus 512 for each idea: 64 MiB for the notes of one project and 1 GiB for an account's notes together with their version history, which also holds connections and presentation tours. At a limit, Foristo refuses changes that add text and keeps the unsaved text in the browser. Everything can still be opened, exported, shortened and deleted, including projects that were larger before the limits existed. With `TURBO_HISTORY_RETENTION_DAYS=0` history is kept for good, so it is not counted and you need to watch the disk yourself. Opening a large project takes little memory at any size. Restoring an old version of one takes about twice the project's text; when the server has too little memory for that, it refuses the restore and changes nothing.

AI request history is not part of the text limit. It keeps the latest 500 requests of each account, or fewer once their contents take more than 64 MiB together.

### Request limits

The sign-in routes accept at most 16 KiB, which must arrive within 30 seconds. Other request bodies are read only from signed-in accounts and must arrive within 5 minutes; attachments, imports and AI requests may take up to an hour. Requests that take longer are ended with HTTP 408.

### TLS reverse proxy

Terminate TLS at Caddy, Nginx, or Traefik and forward to `127.0.0.1:3000`. A minimal Caddyfile:

```caddyfile
turbo.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

### Install on Android

Serve Foristo over **HTTPS with a valid certificate**, then open its public URL in Chrome on Android. From Chrome's **⋮** menu, choose **Add to home screen → Install** (or **Install app**, depending on the Chrome version). Launching the home-screen icon opens Foristo in a standalone window.

Plain HTTP on a LAN IP address does not meet Chrome's [installation requirements](https://web.dev/articles/install-criteria). Use the TLS reverse proxy above or Tailscale Serve. The manifest, launcher icons, start URL, and installation scope follow `TURBO_BASE_PATH`, including nested prefixes; no separate build is needed.

Installation requires no app store or additional server configuration. Over HTTPS, installed or not, the browser keeps the projects opened on it so that they [open without a connection](guide.md#working-without-a-connection); changes are saved once the server answers again. Over plain HTTP, except on `localhost`, browsers do not allow this, and Foristo opens only while the server can be reached. To change the name or launcher artwork, see [branding](branding.md).

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port inside the container. |
| `TURBO_DB_PATH` | `./turbo.db` (`/data/turbo.db` in the image) | SQLite database file. |
| `TURBO_SEED_DEMO` | off | Set to `1` to offer sample projects under the public login `demo`/`demo`. |
| `TURBO_TRUST_PROXY` | off | Set to `1` behind exactly one reverse proxy; accepts an Express trust-proxy value otherwise. Forwarded requests while it is off log a one-time warning. |
| `TURBO_ADMIN_USERNAME`, `TURBO_ADMIN_PASSWORD` | unset | Create a new administrator on startup; supply both, then clear both after setup. |
| `TURBO_ALLOW_SIGNUPS` | unset | Blank preserves the database policy; `0`/`false` closes registration and `1`/`true` opens it on boot. |
| `TURBO_ACCOUNT_PROJECT_LIMIT` | `200` | Maximum projects per account. |
| `TURBO_ACCOUNT_STORAGE_BYTES` | `1073741824` | Per-account stored-upload quota, including history-retained files. |
| `TURBO_ACCOUNT_TEXT_BYTES` | `1073741824` | Text per account: notes plus their version history. From half of this, Foristo thins older versions to one an hour, then one a day. |
| `TURBO_PROJECT_TEXT_BYTES` | `67108864` | Text of the notes in one project. |
| `TURBO_REQUESTS_PER_MINUTE` | `1200` | Authenticated request budget per account. |
| `TURBO_TRANSFERS_PER_MINUTE` | `30` | Import/export request budget per account. |
| `TURBO_BACKUP_DIR` | `<database>.backups` (`/data/backups` in Compose) | Complete automatic snapshots before schema or known-image changes. |
| `TURBO_BACKUP_KEEP` | `3` | Newest automatic backups kept per database path. Up to two more are kept: the last one from before a schema upgrade (for 90 days) and the last complete one. |
| `TURBO_HISTORY_ALL_HOURS` | `24` | Keep every version this recent when running compaction. |
| `TURBO_HISTORY_HOURLY_DAYS` | `7` | Keep hourly checkpoints up to this age during compaction. |
| `TURBO_HISTORY_RETENTION_DAYS` | `90` | Retain daily checkpoints up to this age; `0` disables automatic compaction. `TURBO_HISTORY_DAILY_DAYS` is a compatibility alias outside Compose. |
| `TURBO_SCRYPT_N` | `131072` | Password hashing cost; power of two from 16384 to 1048576. Older stored hashes upgrade at sign-in. |
| `TURBO_SCRYPT_MAXMEM_BYTES` | `268435456` | Per-hash memory allowance; must exceed `128 * N * 8`, with at most two simultaneous hashes. |

Compose forwards these settings from `.env`; its backup directory stays on the persistent `/data` volume. For Quadlet, add the desired environment settings to the unit and recreate it. Hashed frontend assets use immutable caching, while HTML revalidates and private responses retain their private caching policy. JSON and frontend assets are compressed when the client accepts it. Server logs include request IDs, status, elapsed time, and event-loop delays without request bodies or credentials.

### Backup

The server creates a complete snapshot before startup migrations or a change to a known embedded image build ID. Schema versions are recorded in the database. If the snapshot cannot be written, for example because the disk is full, the new version stops before it changes any data and says why. Uploaded files are hard-linked into these automatic snapshots (they are written once and never modified), so a snapshot does not copy or double the uploads; where links are impossible they are copied, and manual backups always copy. Deployment live dates are still recorded only once the HTTP listener is ready. An image that upgraded the schema but never went live does not snapshot again when it restarts, so a restart loop cannot rotate the pre-upgrade snapshot out. Later versions do not rotate it out either for 90 days. Backups remain on the same volume by default; copy them to separate storage for protection against volume loss.

Rotation counts only automatic snapshots with a matching database path identifier in their manifest. Manual backups, snapshots created before 1.1.20 and snapshots from previous database paths stay in place. Review these separately when planning disk space. The backup command opens an existing Foristo database read-only and stops if it cannot recognize the source.

A missing or damaged upload, or a lost AI key file, does not stop an upgrade. Foristo starts, backs up everything that is left, and logs a warning. In that backup's `manifest.json`, `complete` is `false` and `missing` lists each file with its name, project and problem. To get a file back, copy `uploads/<id>.blob` from an older backup into the uploads folder. If no copy is left, remove the attachment from its idea and add the file again.

Create a complete online backup without stopping the server:

```bash
podman exec turbo node scripts/backup-database.mjs /data/turbo.db /data/manual-backups
```

For Compose, use `podman compose exec -T turbo` in place of `podman exec turbo`; desktop installations use `podman compose -p turbo-desktop exec -T turbo`. Substitute `docker` as appropriate. Outside containers, run the same command against the database and a backup directory outside the upload directory, with `TURBO_ASSET_DIR` set when uploads use a custom path. The command exits with status `0` only for a complete backup. Status `2` means the backup was written but is incomplete; the missing files are listed on standard error and in `manifest.json`. Status `1` means there is no backup. Make scheduled backups alert on any status other than `0`.

Each completed backup contains `turbo.db`, `uploads/`, the optional AI key files (`turbo.db.ai-key` and, if the first was ever lost, `turbo.db.replacement.ai-key`), and `manifest.json`. The backup holds a `<database>.backup-lock` while it copies a consistent database and its immutable uploads; physical file cleanup waits for that lock. The lock ends with the process that holds it, so a crash or power cut never leaves one that needs removing by hand. An empty `<database>.backup-lock.db` stays beside the database; ignore it.

Restore with the server stopped: copy the database, uploads, and AI key files from the same completed backup to a new volume, use the corresponding compatible image, and keep the previous volume until downloads and historical restores have been verified. An image rollback alone does not reverse schema changes, nor the password hashes upgraded at sign-in, which an older image cannot verify: to go back to an older image, restore the snapshot taken before the upgrade together with it.

You can also restore only an older `turbo.db` beside the current uploads folder. Remove the old `turbo.db-wal` and `turbo.db-shm` first. Files uploaded after that backup are then unknown to the database. Foristo moves them to `uploads/quarantine/` instead of deleting them, and moves them back when a database that uses them is opened again. It deletes them after 30 days in quarantine. Leftovers of interrupted uploads take the same path.

The uploads folder records which database it belongs to in `.turbo-database.json`. Another database started beside it by mistake can store files there but deletes none, and the server logs a warning at start. If you replaced the database on purpose, cleanup starts by itself 30 days after the old database last used the folder. Give a test copy its own uploads folder: files you delete in a copy of the same database are deleted for the original too.

If the AI key file is lost, projects are unaffected, but saved provider keys cannot be decrypted. Each account can enter its keys again under **AI models**. Foristo encrypts them with `turbo.db.replacement.ai-key` and never overwrites the original file, so if you find it and put it back, the old keys work again too. Keep both files.

History compaction runs in a worker after the first minute of serving, then hourly. To run it immediately with the configured retention windows, use `node scripts/compact-history.mjs /data/turbo.db` inside the container. The compactor preserves retained restore points and referenced files; take a backup before applying a different retention policy.

The stop-and-export procedure remains available for a complete volume archive:

```bash
podman stop turbo
podman volume export turbo-data -o turbo-data.tar
podman start turbo
```

With the Quadlet unit, use `systemctl --user stop turbo.service` and `systemctl --user start turbo.service` instead of `podman stop` and `podman start`, here and when restoring: `Restart=always` immediately restarts a container stopped with `podman stop`.

The archive includes **SQLite, version history, uploaded bytes, pending file cleanup, and the AI credential key files** (`turbo.db.ai-key`, created when an API key is first saved, and `turbo.db.replacement.ai-key` if the first was ever lost). Keep them together from the same stopped instance. A SQLite-only backup cannot restore working file downloads or decrypt saved AI credentials without the original key file; copying uploads while writes continue can also produce an inconsistent backup. If `TURBO_ASSET_DIR` is on a separate mount, stop the app and archive that mount at the same time. Never put uploads in the image, an ephemeral container layer, `dist/`, or `public/`.

To restore, stop the app and import the archive into a new volume, preserving the existing volume for recovery:

```bash
podman stop turbo
podman volume create turbo-data-restored
podman volume import turbo-data-restored turbo-data.tar
```

Change the Compose volume's `name` to `turbo-data-restored` (or the Quadlet `Volume` to `turbo-data-restored:/data`), then recreate the container. Keep `TURBO_DB_PATH=/data/turbo.db` and `TURBO_ASSET_DIR=/data/uploads`, and ensure both are writable by UID 1000. Sign in, restore a version containing a file, and check that its authenticated download works before retiring the previous volume. Database migrations run on startup without changing existing asset identifiers. Restoring SQLite and files together preserves references across historical versions and node undo.

Outside containers, stop the Node process and back up the database **including any remaining `-wal` and `-shm` sidecars**, the adjacent `<database path>.ai-key` and `<database path>.replacement.ai-key` files if present, and the entire configured upload directory. Restore that matching set before starting the app with the same paths. Store backup archives outside the upload directory. A missing/unreadable file returns an actionable storage error rather than a broken success response.

