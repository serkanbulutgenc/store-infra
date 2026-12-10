#!/usr/bin/env bash
# Exercises scripts/release.py on a throwaway git repository. Needs no network or Docker.
set -euo pipefail
script=$(cd "$(dirname "$0")" && pwd)/release.py
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export GIT_CONFIG_GLOBAL=/dev/null
git init -q "$work/repo"
cd "$work/repo"
git commit -q --allow-empty -m main
out=$work/out
fail() { echo "FAIL: $*"; echo "--- output"; cat "$work/log" 2>/dev/null; cat "$out"/* 2>/dev/null; exit 1; }
app_tags=$'v0.9.0\nv0.19.0\nv0.20.1\nv0.20.0'
release() { # release KEY=value...: run the script with only these inputs
  rm -rf "$out"
  env OWNER=acme "$@" python3 "$script" "$out" <<<"$app_tags" >"$work/log" 2>&1
}
version() { cat "$out/version"; }
has() { grep -qxF -- "$2" "$out/$1" || fail "$1 lacks: $2"; }
publish() { # tag the planned release as the workflow does: a commit on no branch
  git checkout -q --detach
  cp "$out/release.env" . && git add release.env && git commit -qm "Release $(version)"
  git tag "$(version)"
  git checkout -q -
}

# The first release: one minor above the higher app tag, compared as numbers.
release API=sha-1111111 WEB=sha-2222222 || fail "first release"
[ "$(version)" = v0.21.0 ] || fail "first number should be v0.21.0, not $(version)"
has release.env API_IMAGE=ghcr.io/acme/store-backend:sha-1111111
has release.env WEB_IMAGE=ghcr.io/acme/store-frontend:sha-2222222
has release.env WITHDRAWS=
has release.env ROLLBACK=yes
release API=sha-1111111 WEB=sha-2222222 BUMP=major || fail "first release, major"
[ "$(version)" = v0.21.0 ] || fail "the first number does not depend on the bump"

# Later releases: bumped from the last release, a blank image kept from it.
release API=sha-1111111 WEB=sha-2222222 && publish
release API=sha-3333333 || fail "patch release"
[ "$(version)" = v0.21.1 ] || fail "patch is the default bump, got $(version)"
has release.env API_IMAGE=ghcr.io/acme/store-backend:sha-3333333
has release.env WEB_IMAGE=ghcr.io/acme/store-frontend:sha-2222222
publish
release WEB=sha-4444444 BUMP=minor || fail "minor release"
[ "$(version)" = v0.22.0 ] || fail "minor, got $(version)"
has release.env API_IMAGE=ghcr.io/acme/store-backend:sha-3333333
has release.env WEB_IMAGE=ghcr.io/acme/store-frontend:sha-4444444
release BUMP=major || fail "major release"
[ "$(version)" = v1.0.0 ] || fail "major, got $(version)"
refuse() { # refuse MESSAGE KEY=value...
  local message=$1
  shift
  release "$@" && fail "must be refused: $*"
  grep -qF -- "$message" "$work/log" || fail "expected '$message' for: $*"
  [ ! -e "$out/version" ] || fail "nothing must be planned for: $*"
}
for bad in latest v0.20.1 sha- sha-zzzzzzz ghcr.io/acme/store-backend:sha-1111111 "sha-1111111 x"; do
  refuse "the API image must be sha-<commit>" "API=$bad"
  refuse "web image must be sha-<commit>" "WEB=$bad"
done
refuse "bump must be patch, minor or major" BUMP=huge

# With no release yet there is nothing to keep an image from.
tags=$(git tag --list)
git tag -d $tags >/dev/null
refuse "the first release needs both images" API=sha-1111111
refuse "the first release needs both images" WEB=sha-2222222
app_tags="" refuse "no vX.Y.Z tag in the app repos" API=sha-1111111 WEB=sha-2222222
# Withdrawn releases, the rollback flag and the notes.
app_tags=$'v0.20.1'
release API=sha-1111111 WEB=sha-2222222 && publish
release API=sha-3333333 && publish
release API=sha-5555555 WEB=sha-2222222 "WITHDRAWS=v0.21.1, v0.21.0" CANNOT_ROLL_BACK=true \
  "MANUAL_STEPS=Take a backup | Stop api, worker and beat" "NEW_ENV_VALUES=SHIPPING_KEY in env/django.env" || fail "full release"
has release.env "WITHDRAWS=v0.21.0 v0.21.1"
has release.env ROLLBACK=no
has notes.md "- API: \`ghcr.io/acme/store-backend:sha-5555555\`"
has notes.md "- Web: \`ghcr.io/acme/store-frontend:sha-2222222\`"
has notes.md "**This release cannot be rolled back.** Take a backup first."
has notes.md "Withdraws v0.21.0, v0.21.1."
has notes.md "## Manual steps"
has notes.md "- Take a backup"
has notes.md "- Stop api, worker and beat"
has notes.md "## New env values"
has notes.md "- SHIPPING_KEY in env/django.env"
release CANNOT_ROLL_BACK=false || fail "plain release"
has release.env ROLLBACK=yes
has release.env WITHDRAWS=
if grep -Eq "cannot be rolled back|Withdraws" "$out/notes.md"; then fail "a plain release warns of nothing"; fi
[ "$(grep -cx None. "$out/notes.md")" = 2 ] || fail "empty sections must say None."
refuse "there is no release v0.9.0 to withdraw" WITHDRAWS=v0.9.0

# A blank image would be copied from the last release: not when that one is being withdrawn.
refuse "give both images: v0.21.1 is withdrawn" API=sha-6666666 WITHDRAWS=v0.21.1
refuse "give both images: v0.21.1 is withdrawn" WEB=sha-6666666 WITHDRAWS=v0.21.1
release API=sha-6666666 WEB=sha-7777777 WITHDRAWS=v0.21.1 || fail "both images given"
release API=sha-6666666 WITHDRAWS=v0.21.0 || fail "an older release withdrawn: the last one's image is kept"
echo OK
