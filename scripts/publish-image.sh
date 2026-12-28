#!/bin/sh
# Give a tested image its release tags, without rebuilding it.
#
# TURBO_IMAGE                  image name without a tag, such as ghcr.io/owner/app
# TURBO_VERSION                the version being released, such as 1.2.3
# TURBO_VERIFIED_IMAGE_DIGEST  the digest that passed the smoke test
# TURBO_COMMIT_SHA             the full SHA of the commit it was built from
#
# Uses skopeo and the registry login that is already set up. Running it again for the same
# commit is safe. Runs must not overlap; the workflow calling this serializes them.
# In GitHub Actions, the output `digest` is the digest the version tag names.
set -eu

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

# Print the digest of a tag, or nothing if the tag does not exist. Any other answer
# from the registry stops the release: a tag that cannot be read may well exist.
tag_digest() {
  if reply="$(skopeo inspect --no-tags --format '{{.Digest}}' "docker://$TURBO_IMAGE:$1" 2>&1)"; then
    case "$reply" in
      sha256:*) printf '%s\n' "$reply" ;;
      *) fail "Unexpected digest for tag $1: $reply" ;;
    esac
  else
    case "$reply" in
      *": manifest unknown"*|"manifest unknown"*) ;;
      *) fail "Could not read tag $1: $reply" ;;
    esac
  fi
}

label() {
  skopeo inspect --no-tags --format "{{index .Labels \"org.opencontainers.image.$2\"}}" "docker://$TURBO_IMAGE$1"
}

plain_version() {
  printf '%s\n' "$1" | grep -Eqx '(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)'
}

: "${TURBO_IMAGE:?}" "${TURBO_VERSION:?}" "${TURBO_VERIFIED_IMAGE_DIGEST:?}" "${TURBO_COMMIT_SHA:?}"
plain_version "$TURBO_VERSION" || fail "Not a release version: $TURBO_VERSION"
printf '%s\n' "$TURBO_VERIFIED_IMAGE_DIGEST" | grep -Eqx 'sha256:[a-f0-9]{64}' || fail "Not an image digest: $TURBO_VERIFIED_IMAGE_DIGEST"
printf '%s\n' "$TURBO_COMMIT_SHA" | grep -Eqx '[a-f0-9]{40}|[a-f0-9]{64}' || fail "Not a full commit SHA: $TURBO_COMMIT_SHA"

# Reading the candidate first also proves that this login can read the package. GHCR
# denies access to a missing package, so only after this does "unknown" mean a missing tag.
revision="$(label "@$TURBO_VERIFIED_IMAGE_DIGEST" revision)"
version="$(label "@$TURBO_VERIFIED_IMAGE_DIGEST" version)"
if [ "$revision" != "$TURBO_COMMIT_SHA" ] || [ "$version" != "$TURBO_VERSION" ]; then
  fail "The tested image is $version from $revision, not $TURBO_VERSION from $TURBO_COMMIT_SHA."
fi

# A version names exactly one image and never moves. If an earlier run for this commit
# already released it, that tested image stays, and this run's rebuild of it is not used.
digest="$TURBO_VERIFIED_IMAGE_DIGEST"
released="$(tag_digest "v$TURBO_VERSION")"
if [ -n "$released" ] && [ "$released" != "$digest" ]; then
  revision="$(label "@$released" revision)"
  if [ "$revision" != "$TURBO_COMMIT_SHA" ]; then
    fail "Tag v$TURBO_VERSION already names $released, built from ${revision:-an unknown commit}. Increment the version instead of reusing it."
  fi
  echo "Keeping $released, already released as v$TURBO_VERSION from this commit."
  digest="$released"
fi

# An older release that finishes late, or is run again, must not move latest backward.
tags="v$TURBO_VERSION sha-$TURBO_COMMIT_SHA sha-$(printf '%.8s' "$TURBO_COMMIT_SHA")"
current="$(tag_digest latest)"
if [ -n "$current" ]; then
  current="$(label "@$current" version)"
  plain_version "$current" || fail "Tag latest has no release version: $current"
fi
newest="$(printf '%s\n' "${current:-$TURBO_VERSION}" "$TURBO_VERSION" | sort -t . -k 1,1n -k 2,2n -k 3,3n | tail -n 1)"
if [ "$newest" = "$TURBO_VERSION" ]; then
  tags="$tags latest"
else
  echo "Leaving latest at the newer version $current."
fi

for tag in $tags; do
  skopeo copy --preserve-digests "docker://$TURBO_IMAGE@$digest" "docker://$TURBO_IMAGE:$tag"
  echo "Published $TURBO_IMAGE:$tag"
done

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "digest=$digest" >> "$GITHUB_OUTPUT"
fi
