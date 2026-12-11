#!/usr/bin/env bash
# Static checks that need no running stack. Needs the docker CLI (and daemon for the Caddy step).
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== deploy script (fake docker)"
scripts/test-deploy.sh
echo "== backup scripts (fake docker, age, rclone) and retention"
scripts/test-backup.sh
python3 backup/test_retention.py
echo "== alerts (fake docker, notify)"
scripts/test-alerts.sh
echo "== stack status (sample compose output)"
scripts/test-stack-status.sh
echo "== e2e image check (fake docker)"
scripts/test-e2e-images.sh
echo "== release planning (throwaway git repo)"
scripts/test-release.sh
echo "== compose (placeholder + production)"
docker compose config -q
docker compose -f compose.yaml config -q
docker compose -f compose.yaml -f backup/compose.restore.yaml config -q
echo "== only caddy publishes public ports (the error tracker may bind 127.0.0.1)"
docker compose --profile errors --profile search -f compose.yaml config -q
published=$(docker compose --profile errors --profile search -f compose.yaml config --format json | python3 -c 'import json,sys; c=json.load(sys.stdin)["services"]; print(" ".join(sorted(n for n,s in c.items() if any(p.get("host_ip") not in ("127.0.0.1", "::1") for p in s.get("ports", [])))))')
[ "$published" = "caddy" ] || { echo "FAIL: services publishing public ports: $published"; exit 1; }
echo "== search service (optional, internal, nothing depends on it)"
# Piped, not saved: a resolved configuration holds the env files' secrets.
# An empty COMPOSE_PROFILES overrides one set in .env.
python3 scripts/check_search.py \
  <(docker compose --profile errors --profile search -f compose.yaml config --format json) \
  <(COMPOSE_PROFILES= docker compose -f compose.yaml config --format json)
echo "== published images overlay (no build, same test settings)"
dev=(-f compose.yaml -f compose.dev.yaml)
API_IMAGE=example/api:1 WEB_IMAGE=example/web:1 python3 scripts/check_images_overlay.py \
  <(docker compose "${dev[@]}" config --format json) \
  <(API_IMAGE=example/api:1 WEB_IMAGE=example/web:1 docker compose "${dev[@]}" -f compose.images.yaml config --format json) \
  example/api:1 example/web:1
echo "== release name reaches the api (empty when unset)"
for release in v9.9.9 ""; do
  STORE_RELEASE=$release docker compose -f compose.yaml config --format json |
    python3 -c 'import json,sys; got=json.load(sys.stdin)["services"]["api"]["environment"].get("STORE_RELEASE"); sys.exit(None if got == sys.argv[1] else f"FAIL: api STORE_RELEASE is {got!r}, not {sys.argv[1]!r}")' "$release"
done
echo "== caddyfile"
docker run --rm -e SITE_ADDRESS=example.com -v "$PWD/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2 caddy validate --config /etc/caddy/Caddyfile
echo OK
