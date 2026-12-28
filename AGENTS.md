# Working on Foristo

## Versioning

The app version shown in the About dialog comes from `package.json` and is embedded
in image metadata at build time. Every merge into the default branch must increment
the patch number (the third number) in the same change, so users can tell that a
build contains newly merged work. Update both root `version` fields in
`package-lock.json` with it; they must always match `package.json`.

The new patch must be exactly one higher than the target branch's version at
merge time, not when the branch started. Two branches making the same bump merge
without a Git conflict, so the `release-check` job in `.github/workflows/checks.yml`
(`scripts/check-release.mjs`) compares against the target branch and fails a
reused or skipped version. If the default branch moved after you bumped, bump
again (and rename your changelog section). Versions use plain
`MAJOR.MINOR.PATCH`; only unmerged desktop bundles get a `-pre.g<sha>`
prerelease label, applied by CI, never in `package.json`.

Only the user decides when to increment the major (first) or minor (second)
number. Never change those on your own; if the user asks for a major or minor
release, set the exact version they choose and keep the lockfile in sync.

## Changelog

For every user-visible feature or fix, update `CHANGELOG.md` in the same change.
Add a concise bullet under a section for the version this change sets, headed
`## <version> - YYYY-MM-DD` with today's UTC date, newest first, using
`### Added`, `### Changed`, or `### Fixed`. A change with no user-visible effect
still bumps the version but adds no section; readers take a missing version to
mean nothing they can see changed. Never add entries to an older version's
section, which describes a build that already shipped. Describe the behavior and its
benefit to users; combine related implementation details into one entry. Do not
add entries for test-only changes, internal refactors, or documentation edits
unless they change how users install or operate the app. Preserve older entries.
Do not invent release dates or commit SHAs. The image embeds this file as-is,
so only describe features and fixes present in the checkout.

## Releases

Every push to `main` publishes the version in `package.json`: a GitHub Release
tagged `v<version>` with the desktop installers and source bundle, and the
container image. Its notes are the version's changelog section, so write entries
for the people who read them there. Pull requests build the same files without
publishing. `docs/deployment.md` describes the workflows.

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
