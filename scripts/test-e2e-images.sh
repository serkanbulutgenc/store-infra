#!/usr/bin/env bash
# Exercises scripts/e2e-images.sh against a fake docker. Needs no Docker daemon.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cat >"$work/fake-docker" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_LOG"
[[ "$*" != *missing* ]] || { echo "manifest unknown" >&2; exit 1; }
FAKE
chmod +x "$work/fake-docker"
export DOCKER="$work/fake-docker" FAKE_LOG="$work/log"
fail() { echo "FAIL: $*"; echo "--- output"; cat "$work/out" 2>/dev/null; exit 1; }
run() { : >"$FAKE_LOG"; scripts/e2e-images.sh "$@" >"$work/out" 2>&1; }

api=ghcr.io/acme/store-backend:sha-1111111
web=ghcr.io/acme/store-frontend:sha-2222222

run "$api" "$web" || fail "two published images must pass"
grep -qx "pull $api" "$FAKE_LOG" && grep -qx "pull $web" "$FAKE_LOG" || fail "both images must be pulled"

gone=ghcr.io/acme/store-frontend:sha-missing
run "$api" "$gone" && fail "a missing image must fail"
grep -qxF "e2e: image $gone not found" "$work/out" || fail "the missing image must be named"
grep -q "manifest unknown" "$work/out" || fail "docker's own reason must be shown"

for pair in "$api|" "|$web" "|"; do
  run "${pair%|*}" "${pair#*|}" && fail "one image alone must fail: '$pair'"
  grep -q "both" "$work/out" || fail "must say that both images are needed: '$pair'"
  [ ! -s "$FAKE_LOG" ] || fail "nothing must be pulled for: '$pair'"
done
for bad in ghcr.io/acme/store-frontend ghcr.io/acme/store-frontend:latest localhost:5000/store-frontend; do
  run "$api" "$bad" && fail "an unpinned image must fail: $bad"
  grep -qF "$bad" "$work/out" || fail "the refused image must be named: $bad"
  [ ! -s "$FAKE_LOG" ] || fail "nothing must be pulled when one is refused: $bad"
done
echo OK
