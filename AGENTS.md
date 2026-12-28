# Working on Foristo

## Versioning

The app version shown in the About dialog comes from `package.json` and is embedded
in image metadata at build time. It is the version of the last release. Leave it
alone in ordinary changes: only a release raises it, and merging a change that
raises it publishes that release.

Only the user decides when to release, and when to increment the major (first) or
minor (second) number. When the user asks for a release, run
`node scripts/prepare-release.mjs` on a new branch from the current default branch and
open a pull request with nothing else in it. It raises the patch number (the third
number) by one, or sets the exact version the user chose if you pass one, in
`package.json` and both root `version` fields of `package-lock.json`, and dates the
changelog. The **Prepare a release** workflow does the same. If the default branch
moved before the release was merged, prepare it again.

Versions use plain `MAJOR.MINOR.PATCH`. Builds that are not a release get a
`-pre.g<sha>` prerelease label of the next patch, applied by CI, never in
`package.json`. The `release-check` job in `.github/workflows/checks.yml`
(`scripts/check-release.mjs`) enforces these rules and the changelog's.

## Changelog

For every user-visible feature or fix, update `CHANGELOG.md` in the same change.
Add a concise bullet under `## Unreleased`, using `### Added`, `### Changed`, or
`### Fixed`. If the file has no such section, add it above the newest version. A change
with no user-visible effect adds nothing. Never edit the section of a released version,
which describes a build that already shipped; if the version you branched from was
released meanwhile, move your entry back under `## Unreleased`. Describe the behavior and its
benefit to users; combine related implementation details into one entry. Do not
add entries for test-only changes, internal refactors, or documentation edits
unless they change how users install or operate the app. Preserve older entries.
Do not invent release dates or commit SHAs. The image embeds this file as-is,
so only describe features and fixes present in the checkout.

## Releases

Merging a change that raises the version in `package.json` publishes it: a GitHub
Release tagged `v<version>` with the desktop installers and source bundle, and the
container image. Its notes are the version's changelog section, so write entries for
the people who read them there. Other merges only run the tests. Pull requests build
the same files without publishing, except that the Mac app is built only when the
desktop app or its packaging changes. `docs/deployment.md` describes the workflows.

`scripts/publish-release.mjs` lists the files a release must contain; change it
together with the packaging. Pin every action to a full commit SHA with its
version in a comment.

## Branding

The product name, texts, colors and logo come from `branding/` (see
`docs/branding.md`). In code, use `brand` from `shared/branding.mjs`; never write
the name out in text people read. Identifiers that contain `turbo` (settings,
storage keys, file names, the desktop data folder) are not branding: renaming
them would break existing installations.

## Build and deployment information

`scripts/write-build-info.mjs` writes immutable image metadata during the
container build. CI supplies `TURBO_COMMIT_SHA` and `TURBO_BUILD_DATE` as build
arguments. Keep the embedded date and OCI creation label aligned. The image's
`org.opencontainers.image.version` label and `v<version>` registry tag come from
the same `package.json`; a version tag names one digest and is never moved. Never replace
the image build date with a commit date or server startup time. A source checkout
or image without a supplied SHA must show missing values honestly.

`server/appInfo.js` records a deployment only after the HTTP listener is ready.
Keep deployment dates in the persistent database: restarting the same image must
preserve the live date, while switching images or rolling back must add a record.
The live date means this server began serving, not a reverse proxy cutover.

## Verification

Run `npm test` for backend/build changes (it builds the frontend first). For UI
changes, also run the relevant `tests/*.browser.mjs` tests against that build.
Use `TURBO_BROWSER_EXECUTABLE` if Chromium isn't installed as the Chrome channel.
If the container recipe changes and an engine is available, run
`npm run test:container -- --engine docker` (or `podman`). Keep packaging inputs
in `scripts/package-desktop.mjs` aligned with `Containerfile`. For changes to
`desktop/` or the desktop app's packaging (`scripts/package-desktop-app.mjs`),
also run `npm run test:desktop-app` (see `docs/desktop-app.md`).
