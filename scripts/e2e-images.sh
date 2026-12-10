#!/usr/bin/env bash
# Pull the two published images an e2e run is to test, naming the one that does not exist.
#
#   scripts/e2e-images.sh API_IMAGE WEB_IMAGE      full references, e.g. ghcr.io/acme/store-backend:sha-1a2b3c4
#
# Test hook: DOCKER overrides the docker binary.
set -euo pipefail
DOCKER=${DOCKER:-docker}
die() { echo "e2e: $*" >&2; exit 1; }

[ -n "${1:-}" ] && [ -n "${2:-}" ] || die "give both images (API and web), or neither"
# Both are checked before either is pulled. The tag is looked for after the last "/", so a
# registry port (localhost:5000/app) does not count as one.
for image in "$1" "$2"; do
  case "${image##*/}" in
    *:latest) die "refusing image $image: name a pinned version, not latest" ;;
    *:*) ;;
    *) die "refusing image $image: it has no tag" ;;
  esac
done
for image in "$1" "$2"; do
  "$DOCKER" pull "$image" || die "image $image not found"
done
