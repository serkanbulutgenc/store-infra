#!/usr/bin/env bash
# Exercises scripts/deploy.sh against a fake docker, on a throwaway "server" clone of a
# throwaway origin repo: tag deploys (before the first Release), release deploys, rollback,
# failures and the refusals. Needs no network or Docker daemon.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export GIT_CONFIG_GLOBAL=/dev/null
upstream=$work/upstream
server=$work/server
log=$work/log
cat >"$work/fake-docker" <<'FAKE'
#!/usr/bin/env bash
at=$(git tag --points-at HEAD 2>/dev/null | head -n1)
echo "$* | API_IMAGE=${API_IMAGE:-} WEB_IMAGE=${WEB_IMAGE:-} | AT=${at:-main} | REL=${STORE_RELEASE-unset}" >>"$FAKE_LOG"
if [ "$1 $2" = "volume ls" ]; then echo "${PG_VOLUME:-}"; exit 0; fi
if [[ "$*" == *"config --services"* ]]; then
  [ -z "${FAIL_CONFIG:-}" ] || exit 1
  printf '%s\n' caddy web api worker beat postgres redis ${SEARCH:+elasticsearch}
  exit 0
fi
# A broken Elasticsearch fails every `up` that includes it: by name, or by naming nothing.
if [[ -n "${SEARCH_BROKEN:-}" && "$*" == *" up -d "* ]]; then
  named=${*##*--wait-timeout }
  if [[ "$named" != *" "* || "$named" == *elasticsearch* ]]; then exit 1; fi
fi
if [[ "$*" == *"up -d --remove-orphans"* && -n "${FAIL_ON:-}" && "${API_IMAGE:-}" == *"$FAIL_ON" ]]; then exit 1; fi
if [[ -n "${FAIL_STEP:-}" && "$*" == *"$FAIL_STEP"* && "${API_IMAGE:-}" == *"${FAIL_STEP_ON:-}" ]]; then exit 1; fi
FAKE
chmod +x "$work/fake-docker"
export DOCKER="$work/fake-docker" FAKE_LOG="$log"

fail() { echo "FAIL: $*"; echo "--- log"; cat "$log" 2>/dev/null; echo "--- stderr"; cat "$work/err" 2>/dev/null; exit 1; }

world() { # a fresh origin and a server cloned from it, before any release exists
  cd "$work"
  rm -rf "$upstream" "$server" "$log" "$work/err"
  git init -q -b main "$upstream"
  mkdir -p "$upstream/scripts" "$upstream/caddy"
  cp "$here/scripts/deploy.sh" "$upstream/scripts/"
  cp "$here/.env.example" "$upstream/"
  cp "$here/.gitignore" "$upstream/"
  echo "services: {}" >"$upstream/compose.yaml"
  echo ":80" >"$upstream/caddy/Caddyfile"
  git -C "$upstream" add -A
  git -C "$upstream" commit -qm main
  git clone -q "$upstream" "$server"
  cd "$server"
  cp .env.example .env
}

release() { # release NAME API WEB [WITHDRAWS]: as the workflow does, a commit on no branch.
  # An empty WEB leaves its line out of the release file. ROLLBACK=no marks the release.
  # EDIT holds shell commands that change the server files of this release only.
  (
    cd "$upstream"
    git checkout -q --detach main
    eval "${EDIT:-}"
    {
      echo "API_IMAGE=ghcr.io/acme/store-backend:$2"
      [ -z "$3" ] || echo "WEB_IMAGE=ghcr.io/acme/store-frontend:$3"
      printf 'WITHDRAWS=%s\nROLLBACK=%s\n' "${4:-}" "${ROLLBACK:-yes}"
    } >release.env
    git add -A
    git commit -qm "Release $1"
    git tag "$1"
    git checkout -q main
  )
}

live() { sed -n 's/^API_IMAGE=//p' .env; }
expect_live() { [ "$(live)" = "$1" ] || fail "expected live $1, got $(live)"; }
state() { cat ".deploy/$1" 2>/dev/null || true; }
expect_state() { [ "$(state "$1")" = "$2" ] || fail ".deploy/$1 should be '$2', not '$(state "$1")'"; }
at() { git tag --points-at HEAD | head -n1; }
expect_at() { [ "$(at)" = "$1" ] || fail "checkout should be at $1, not '$(at)'"; }

# --- Before the first Release: deploys by image tag, as before ------------------------------
world
scripts/deploy.sh v1 >/dev/null
expect_live ghcr.io/OWNER/store-backend:v1
grep -q "run --rm --no-deps api python manage.py migrate --noinput" "$log" || fail "no migrate"
migrate_line=$(grep -n "migrate" "$log" | head -1 | cut -d: -f1)
restart_line=$(grep -n "remove-orphans" "$log" | head -1 | cut -d: -f1)
[ "$migrate_line" -lt "$restart_line" ] || fail "migrate must run before the restart"

chown_line=$(grep -n "run --rm --no-deps -u root api chown -R django:django /app/store_backend/media" "$log" | head -1 | cut -d: -f1)
[ -n "$chown_line" ] || fail "no media ownership fix"
[ "$migrate_line" -lt "$chown_line" ] && [ "$chown_line" -lt "$restart_line" ] || fail "chown must run after migrate and before the restart"

scripts/deploy.sh v2 >/dev/null
expect_live ghcr.io/OWNER/store-backend:v2
grep -F "remove-orphans" "$log" | tail -n1 | grep -q "REL=$" || fail "a tag deploy has no release name"
grep -qx "STORE_RELEASE=" .env || fail "a tag deploy has no release name in .env"
expect_state previous "v1 v1"

scripts/deploy.sh --rollback >/dev/null
expect_live ghcr.io/OWNER/store-backend:v1
expect_state current "v1 v1"
grep -F "remove-orphans" "$log" | tail -n1 | grep -q "REL=$" || fail "a tag rollback has no release name"
grep -c "migrate" "$log" | grep -qx 2 || fail "rollback must not migrate"
grep -c "chown" "$log" | grep -qx 2 || fail "rollback must not touch media ownership"
scripts/deploy.sh --rollback >/dev/null
expect_live ghcr.io/OWNER/store-backend:v2

: >"$log"
if FAIL_ON=:v3 scripts/deploy.sh v3 >/dev/null 2>&1; then fail "a failed start must fail the deploy"; fi
expect_live ghcr.io/OWNER/store-backend:v2
expect_state current "v2 v2"
tail -n1 "$log" | grep -q "API_IMAGE=ghcr.io/OWNER/store-backend:v2" || fail "previous release not restarted"

for step in "pull api" "migrate --noinput" "chown -R"; do
  : >"$log"
  if FAIL_STEP=$step FAIL_STEP_ON=:v3 scripts/deploy.sh v3 >/dev/null 2>&1; then fail "a failed '$step' must fail the deploy"; fi
  expect_live ghcr.io/OWNER/store-backend:v2
  expect_state current "v2 v2"
  if grep "remove-orphans" "$log" | grep -q ":v3"; then fail "after a failed '$step' the new images must not start"; fi
done

# Search suggestions are optional: Elasticsearch starts after the shop and never decides
# whether a release is healthy.
shop="up -d --remove-orphans --wait --wait-timeout 180 caddy web api worker beat postgres redis |"
search="up -d --wait --wait-timeout 180 elasticsearch |"

: >"$log"
scripts/deploy.sh v4 >/dev/null
grep -qF "$shop" "$log" || fail "every service must be named when the profile is off"
if grep -q "up -d.*elasticsearch" "$log"; then fail "profile off: Elasticsearch must not be started"; fi

: >"$log"
SEARCH=1 scripts/deploy.sh v5 >/dev/null 2>"$work/err" || fail "deploy with search"
grep -qF "$shop" "$log" || fail "the shop must be waited for without Elasticsearch"
shop_line=$(grep -nF "$shop" "$log" | head -1 | cut -d: -f1)
search_line=$(grep -nF "$search" "$log" | head -1 | cut -d: -f1)
[ -n "$search_line" ] && [ "$shop_line" -lt "$search_line" ] || fail "Elasticsearch must start after the shop"
if grep -qi "warning" "$work/err"; then fail "a healthy Elasticsearch must not warn"; fi

: >"$log"
SEARCH=1 SEARCH_BROKEN=1 scripts/deploy.sh v6 >/dev/null 2>"$work/err" || fail "a broken Elasticsearch must not fail a deploy"
expect_live ghcr.io/OWNER/store-backend:v6
expect_state current "v6 v6"
grep -qi "warning.*Elasticsearch" "$work/err" || fail "a broken Elasticsearch must be reported"

SEARCH=1 SEARCH_BROKEN=1 scripts/deploy.sh --rollback >/dev/null 2>"$work/err" || fail "a broken Elasticsearch must not fail a rollback"
expect_live ghcr.io/OWNER/store-backend:v5
grep -qi "warning.*Elasticsearch" "$work/err" || fail "rollback must report a broken Elasticsearch"

: >"$log"
if FAIL_CONFIG=1 scripts/deploy.sh v7 >/dev/null 2>&1; then fail "an unreadable Compose configuration must fail the deploy"; fi
expect_live ghcr.io/OWNER/store-backend:v5
if grep -q "remove-orphans" "$log"; then fail "nothing must be restarted without the service list"; fi

if scripts/deploy.sh latest >/dev/null 2>&1; then fail "latest must be refused"; fi
if scripts/deploy.sh >/dev/null 2>&1; then fail "a tag is required"; fi
rm -rf .deploy
if scripts/deploy.sh --rollback >/dev/null 2>&1; then fail "rollback needs history"; fi

# --- Release deploys ------------------------------------------------------------------------
# The releases are published after the server was cloned, so the deploy has to fetch them.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release on a new server"
expect_at v0.21.0
expect_live ghcr.io/acme/store-backend:sha-aaaaaaa
grep -qx "WEB_IMAGE=ghcr.io/acme/store-frontend:sha-bbbbbbb" .env || fail ".env must keep the web image"
expect_state release v0.21.0
expect_state current "sha-aaaaaaa sha-bbbbbbb"
grep -F "remove-orphans" "$log" | grep -q "REL=v0.21.0\$" || fail "the containers must start knowing their release"
grep -qx "STORE_RELEASE=v0.21.0" .env || fail ".env must name the release, for a later up"
grep -q "pull api worker beat web | API_IMAGE=ghcr.io/acme/store-backend:sha-aaaaaaa WEB_IMAGE=ghcr.io/acme/store-frontend:sha-bbbbbbb" "$log" || fail "must pull the release's images"
grep -q "migrate --noinput | API_IMAGE=ghcr.io/acme/store-backend:sha-aaaaaaa" "$log" || fail "no migrate"

# The release's own deploy.sh finishes the upgrade.
first=$(git rev-parse HEAD)
EDIT='sed -i "s/^main() {\$/main() {\n  echo handed over to v0.21.9/" scripts/deploy.sh' release v0.21.9 sha-ccccccc sha-bbbbbbb
scripts/deploy.sh v0.21.9 >"$work/out" 2>"$work/err" || fail "upgrade"
grep -qx "handed over to v0.21.9" "$work/out" || fail "the new copy of deploy.sh must take over"
expect_at v0.21.9
expect_live ghcr.io/acme/store-backend:sha-ccccccc
expect_state release v0.21.9
expect_state previous-release v0.21.0
expect_state previous-checkout "$first"
expect_state previous "sha-aaaaaaa sha-bbbbbbb"

# A release that changes only server files still moves the previous release along.
second=$(git rev-parse HEAD)
release v0.21.10 sha-ccccccc sha-bbbbbbb
scripts/deploy.sh v0.21.10 >/dev/null 2>"$work/err" || fail "upgrade to a release with the same images"
expect_state previous-release v0.21.9
expect_state previous-checkout "$second"
expect_state previous "sha-ccccccc sha-bbbbbbb"

# The live release may be deployed again; what came before it is not forgotten.
scripts/deploy.sh v0.21.10 >/dev/null 2>"$work/err" || fail "the live release may be deployed again"
expect_state previous-release v0.21.9
expect_state previous-checkout "$second"

# --- Refusals -------------------------------------------------------------------------------
refused() { # refused WHAT ARG...: the deploy stops, says WHAT, and touches nothing
  local what=$1 head
  shift
  head=$(git rev-parse HEAD)
  cp .env "$work/env.before"
  : >"$log"
  if scripts/deploy.sh "$@" >/dev/null 2>"$work/err"; then fail "'$*' must be refused"; fi
  grep -qF -- "$what" "$work/err" || fail "'$*' should say: $what"
  [ "$(git rev-parse HEAD)" = "$head" ] || fail "'$*' must not move the checkout"
  cmp -s .env "$work/env.before" || fail "'$*' must not change .env"
  if grep -qE "pull|up -d|run --rm" "$log"; then fail "'$*' must not touch the containers"; fi
}

# The first release is the lowest version, not the first name.
world
release v0.21.9 sha-aaaaaaa sha-bbbbbbb
release v0.21.10 sha-ccccccc sha-bbbbbbb
mkdir .deploy
echo "sha-1111111 sha-2222222" >.deploy/current
refused "next one is v0.21.9" v0.21.10
# One release at a time, in version order (.10 comes after .9).
world
release v0.21.9 sha-aaaaaaa sha-bbbbbbb
release v0.21.10 sha-ccccccc sha-bbbbbbb
release v0.21.11 sha-ddddddd sha-bbbbbbb
scripts/deploy.sh v0.21.9 >/dev/null 2>"$work/err" || fail "a new server may take an older release"
refused "next one is v0.21.10" v0.21.11
refused "no release v9.9.9" v9.9.9
refused "no release sha-eeeeeee" sha-eeeeeee
refused "no release latest" latest
refused "name one release" sha-eeeeeee sha-fffffff
refused "name one release"
scripts/deploy.sh v0.21.10 >/dev/null 2>"$work/err" || fail "the next release"
refused "older than the live v0.21.10" v0.21.9

# Local changes to tracked files stop the deploy, also when git could carry them over.
echo "# mine" >>caddy/Caddyfile
refused "caddy/Caddyfile" v0.21.11
grep -qx "# mine" caddy/Caddyfile || fail "a local change must not be overwritten"
git checkout -q caddy/Caddyfile
: >untracked-note
scripts/deploy.sh v0.21.11 >/dev/null 2>"$work/err" || fail "an untracked file is no reason to stop"

# A withdrawn release is passed over, wherever it was withdrawn.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
release v0.22.0 sha-ccccccc sha-bbbbbbb
release v0.22.1 sha-ddddddd sha-bbbbbbb
release v0.22.2 sha-eeeeeee sha-bbbbbbb v0.22.0
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
refused "v0.22.0 is withdrawn" v0.22.0
refused "next one is v0.22.1" v0.22.2
scripts/deploy.sh v0.22.1 >/dev/null 2>"$work/err" || fail "pass over a withdrawn release"
release v0.22.3 sha-fffffff sha-bbbbbbb v0.22.1
scripts/deploy.sh v0.22.1 >/dev/null 2>"$work/err" || fail "the live release may be deployed again after being withdrawn"
scripts/deploy.sh v0.22.2 >/dev/null 2>"$work/err" || fail "leave a withdrawn release"

# A server still on a pair of image tags may go to the first release only.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
release v0.22.0 sha-ccccccc sha-bbbbbbb v0.21.0
release v0.22.1 sha-ddddddd sha-bbbbbbb
mkdir .deploy
echo "sha-1111111 v0.20.1" >.deploy/current
refused "next one is v0.22.0" v0.22.1
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "from a tag pair to the first release"
expect_state release v0.22.0
expect_state previous "sha-1111111 v0.20.1"
expect_state previous-release ""
expect_state previous-checkout main

# A store whose deploy state was lost is not a new installation.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
PG_VOLUME=store_postgres_data refused ".deploy/release" v0.21.0
grep -q "volume ls -q --filter label=com.docker.compose.project=store --filter label=com.docker.compose.volume=postgres_data" "$log" || fail "must look for this project's database volume"

# A first installation that failed has a database volume, and may still be tried again.
if FAIL_ON=:sha-aaaaaaa scripts/deploy.sh v0.21.0 >/dev/null 2>&1; then fail "the failed first start must fail the deploy"; fi
PG_VOLUME=store_postgres_data scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "retry a failed first installation"
expect_state release v0.21.0
[ ! -e .deploy/installing ] || fail "the installation is over"

# --- Failures put the server back -------------------------------------------------------------
shop_up="up -d --remove-orphans"
caddy_up="up -d --force-recreate --no-deps --wait --wait-timeout 180 caddy |"
old_start="API_IMAGE=ghcr.io/acme/store-backend:sha-aaaaaaa WEB_IMAGE=ghcr.io/acme/store-frontend:sha-bbbbbbb | AT=v0.21.0 | REL=v0.21.0"
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
EDIT='echo "# new" >>caddy/Caddyfile; echo "# new" >>compose.yaml' release v0.22.0 sha-ccccccc sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
if grep -q -- "--force-recreate" "$log"; then fail "a new installation needs no Caddy recreate"; fi
cp .env "$work/env.before"
put_back() { # put_back WHAT: after a failed upgrade nothing says v0.22.0 any more
  expect_at v0.21.0
  cmp -s .env "$work/env.before" || fail "$1: .env must keep the live images"
  expect_state release v0.21.0
  expect_state current "sha-aaaaaaa sha-bbbbbbb"
  expect_state previous-release ""
}

: >"$log"
if FAIL_STEP="pull api" scripts/deploy.sh v0.22.0 >/dev/null 2>&1; then fail "a failed pull must fail the deploy"; fi
put_back "failed pull"
if grep -q "up -d" "$log"; then fail "nothing was touched, so nothing is restarted"; fi

for step in "migrate --noinput" "$shop_up" "--force-recreate"; do
  : >"$log"
  if FAIL_STEP=$step FAIL_STEP_ON=$([ "$step" = --force-recreate ] || echo sha-ccccccc) \
    scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err"; then fail "a failed '$step' must fail the deploy"; fi
  put_back "failed '$step'"
  grep "$shop_up" "$log" | tail -n1 | grep -qF "$old_start" || fail "after a failed '$step': old images, started with the old server files"
done

# A release file that does not name both images stops the upgrade before anything runs.
release v0.22.1 sha-ccccccc ""
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade"
cp .env "$work/env.before"
: >"$log"
if scripts/deploy.sh v0.22.1 >/dev/null 2>"$work/err"; then fail "a release without a web image must be refused"; fi
grep -qF "does not name both images" "$work/err" || fail "should say the release file is incomplete"
expect_at v0.22.0
cmp -s .env "$work/env.before" || fail "incomplete release: .env must keep the live images"
expect_state release v0.22.0
if grep -qE "pull|up -d|run --rm" "$log"; then fail "incomplete release: the containers must not be touched"; fi

world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
EDIT='echo "# new" >>caddy/Caddyfile; echo "# new" >>compose.yaml' release v0.22.0 sha-ccccccc sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"

# A changed Caddyfile only takes effect in a new container, in both directions.
: >"$log"
if FAIL_ON=:sha-ccccccc scripts/deploy.sh v0.22.0 >/dev/null 2>&1; then fail "a failed start must fail the deploy"; fi
grep -F -- "$caddy_up" "$log" | grep -q "AT=v0.21.0" || fail "Caddy must be recreated from the old files"

: >"$log"
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade with a new Caddyfile"
grep -F -- "$caddy_up" "$log" | grep -q "AT=v0.22.0" || fail "Caddy must be recreated from the new files"
shop_line=$(grep -n -- "$shop_up" "$log" | head -1 | cut -d: -f1)
caddy_line=$(grep -nF -- "$caddy_up" "$log" | head -1 | cut -d: -f1)
[ "$shop_line" -lt "$caddy_line" ] || fail "Caddy is recreated after the shop is up"

release v0.22.1 sha-ddddddd sha-bbbbbbb
git -C "$upstream" show v0.22.1:caddy/Caddyfile | grep -q "# new" && fail "test setup: v0.22.1 changes the Caddyfile back"
EDIT='echo "# new" >>caddy/Caddyfile; echo "# new" >>compose.yaml' release v0.22.2 sha-ddddddd sha-bbbbbbb
EDIT='echo "# new" >>caddy/Caddyfile; echo "# new" >>compose.yaml' release v0.22.3 sha-eeeeeee sha-bbbbbbb
scripts/deploy.sh v0.22.1 >/dev/null 2>"$work/err" || fail "upgrade"
scripts/deploy.sh v0.22.2 >/dev/null 2>"$work/err" || fail "upgrade"
: >"$log"
scripts/deploy.sh v0.22.3 >/dev/null 2>"$work/err" || fail "upgrade"
if grep -q -- "--force-recreate" "$log"; then fail "an unchanged Caddyfile needs no recreate"; fi

# A server leaving its tag pair: back on its branch after a failure, and a fresh Caddy
# afterwards, because a git pull may have replaced the Caddyfile under the running one.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
mkdir .deploy
echo "sha-1111111 sha-2222222" >.deploy/current
sed -i 's|^API_IMAGE=.*|API_IMAGE=ghcr.io/acme/store-backend:sha-1111111|; s|^WEB_IMAGE=.*|WEB_IMAGE=ghcr.io/acme/store-frontend:sha-2222222|' .env
: >"$log"
if FAIL_ON=:sha-aaaaaaa scripts/deploy.sh v0.21.0 >/dev/null 2>&1; then fail "a failed start must fail the deploy"; fi
[ "$(git symbolic-ref --short HEAD)" = main ] || fail "the server must be back on its branch"
grep "$shop_up" "$log" | tail -n1 | grep -q "store-backend:sha-1111111" || fail "the tag pair must be restarted"
: >"$log"
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "from a tag pair"
grep -qF -- "$caddy_up" "$log" || fail "Caddy must be recreated when leaving the tag pair"

# --- Rolling back a release -------------------------------------------------------------------
nothing_left() { # nothing_left: no second step back is recorded
  [ ! -e .deploy/previous ] && [ ! -e .deploy/previous-release ] && [ ! -e .deploy/previous-checkout ] ||
    fail "nothing must remain to roll back to: $(ls .deploy)"
}
new_start="API_IMAGE=ghcr.io/acme/store-backend:sha-ccccccc WEB_IMAGE=ghcr.io/acme/store-frontend:sha-bbbbbbb | AT=v0.22.0 | REL=v0.22.0"

world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
EDIT='echo "# new" >>caddy/Caddyfile; echo "# new" >>compose.yaml' release v0.22.0 sha-ccccccc sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade"
cp .env "$work/env.before"

# One that does not come up leaves the live release in place.
: >"$log"
if FAIL_ON=:sha-aaaaaaa scripts/deploy.sh --rollback >/dev/null 2>"$work/err"; then fail "a rollback that does not start must fail"; fi
grep -qF "not rolled back" "$work/err" || fail "should say it was not rolled back"
expect_at v0.22.0
cmp -s .env "$work/env.before" || fail "failed rollback: .env must keep the live images"
expect_state release v0.22.0
expect_state previous-release v0.21.0
grep "$shop_up" "$log" | tail -n1 | grep -qF "$new_start" || fail "failed rollback: the live release must be started again"
grep -F -- "$caddy_up" "$log" | tail -n1 | grep -q "AT=v0.22.0" || fail "failed rollback: Caddy back on the live files"

# Rolling back needs neither the origin nor the database changed.
mv "$upstream" "$upstream.away"
: >"$log"
scripts/deploy.sh --rollback >/dev/null 2>"$work/err" || fail "rollback to the previous release"
mv "$upstream.away" "$upstream"
expect_at v0.21.0
expect_live ghcr.io/acme/store-backend:sha-aaaaaaa
expect_state release v0.21.0
expect_state current "sha-aaaaaaa sha-bbbbbbb"
grep -qx "STORE_RELEASE=v0.21.0" .env || fail ".env must name the release rolled back to"
nothing_left
grep "$shop_up" "$log" | grep -qF "$old_start" || fail "old images, started with the old server files"
grep -F -- "$caddy_up" "$log" | grep -q "AT=v0.21.0" || fail "Caddy must be recreated from the old files"
if grep -qE "migrate|chown| pull " "$log"; then fail "a rollback must not migrate, chown or pull"; fi
if grep -qi "withdrawn" "$work/err"; then fail "no warning for a release that stands"; fi
refused "nothing to roll back to" --rollback
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade again after a rollback"
expect_state previous-release v0.21.0

# A file that is the same in both releases: git alone would carry the change across.
echo "# mine" >>.env.example
refused ".env.example" --rollback
git checkout -q .env.example
git tag -d v0.21.0 >/dev/null
refused "no release v0.21.0" --rollback

# A release marked as not rollbackable.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
ROLLBACK=no release v0.22.0 sha-ccccccc sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade"
refused "v0.22.0 cannot be rolled back" --rollback
grep -qF "backup" "$work/err" || fail "must point to the backup"
# The runbook's way back after restoring that backup: write the older release into the state
# and deploy it as the live one. Nothing is then left to roll back to.
rm .deploy/previous .deploy/previous-release .deploy/previous-checkout
echo v0.21.0 >.deploy/release
sed -i "/^STORE_RELEASE=/d" .env
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "redeploy the older release after a restore"
expect_at v0.21.0
expect_live ghcr.io/acme/store-backend:sha-aaaaaaa
grep -qx "STORE_RELEASE=v0.21.0" .env || fail "redeploying the live release must name it again"
refused "nothing to roll back to" --rollback

# The previous release may have been withdrawn since: it ran here, so allowed, with a warning.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
release v0.22.0 sha-ccccccc sha-bbbbbbb v0.21.0
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade"
scripts/deploy.sh --rollback >/dev/null 2>"$work/err" || fail "rollback to a withdrawn release"
grep -qi "warning.*v0.21.0.*withdrawn" "$work/err" || fail "should warn that v0.21.0 is withdrawn"

# From the first release back to the pair of image tags and the server's branch.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
mkdir .deploy
echo "sha-1111111 sha-2222222" >.deploy/current
sed -i 's|^API_IMAGE=.*|API_IMAGE=ghcr.io/acme/store-backend:sha-1111111|; s|^WEB_IMAGE=.*|WEB_IMAGE=ghcr.io/acme/store-frontend:sha-2222222|' .env
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "from a tag pair"
: >"$log"
scripts/deploy.sh --rollback >/dev/null 2>"$work/err" || fail "back to the tag pair"
[ "$(git symbolic-ref --short HEAD)" = main ] || fail "the server must be back on its branch"
expect_live ghcr.io/acme/store-backend:sha-1111111
grep -qx "WEB_IMAGE=ghcr.io/acme/store-frontend:sha-2222222" .env || fail "the web image of the pair"
expect_state current "sha-1111111 sha-2222222"
[ ! -e .deploy/release ] || fail "a server on a tag pair has no live release"
grep -qx "STORE_RELEASE=" .env || fail "a tag pair has no release name"
grep "$shop_up" "$log" | tail -n1 | grep -q "REL=$" || fail "a tag pair is started without a release name"
nothing_left
grep "$shop_up" "$log" | grep -q "store-backend:sha-1111111" || fail "the tag pair must be started"
refused "nothing to roll back to" --rollback
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "upgrade again from the tag pair"

# A new installation has nothing before its first release.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
refused "nothing to roll back to" --rollback

# --- Upgrading to a release that cannot be rolled back ---------------------------------------
apps_stop="compose -f compose.yaml stop web api worker beat |"
line_of() { grep -nF -- "$1" "$log" | head -1 | cut -d: -f1; }
no_return_world() { # a server on v0.21.0; v0.22.0 cannot be rolled back
  world
  release v0.21.0 sha-aaaaaaa sha-bbbbbbb
  EDIT='echo "# new" >>caddy/Caddyfile; echo "# new" >>compose.yaml' ROLLBACK=no release v0.22.0 sha-ccccccc sha-bbbbbbb
  scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
  cp .env "$work/env.before"
  : >"$log"
}

# The apps stop once the new images are here, before the database changes.
no_return_world
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade"
[ -n "$(line_of "$apps_stop")" ] || fail "web, api, worker and beat must be stopped"
[ "$(line_of "pull api")" -lt "$(line_of "$apps_stop")" ] || fail "pull while the old release still serves"
[ "$(line_of "$apps_stop")" -lt "$(line_of "migrate --noinput")" ] || fail "stop before migrating"

# From the migration on, the old images stay down, and the files and .env name the new release.
no_start() { # no_start WHAT: no old image is started again
  if grep "up -d" "$log" | grep -q "sha-aaaaaaa"; then fail "$1: the old images must not start"; fi
}
left_new() { # left_new WHAT: apps stopped, new files and images, the old release still the live one
  expect_at v0.22.0
  expect_live ghcr.io/acme/store-backend:sha-ccccccc
  grep -qx "STORE_RELEASE=v0.22.0" .env || fail "$1: .env must name the new release"
  expect_state release v0.21.0
  expect_state current "sha-aaaaaaa sha-bbbbbbb"
  expect_state migrating v0.22.0
  tail -n1 "$log" | grep -qF "$apps_stop" || fail "$1: the apps must be left stopped"
  grep -qF "scripts/deploy.sh v0.22.0" "$work/err" || fail "$1: should say how to try again"
  grep -qF "backup" "$work/err" && grep -qF "A failed upgrade" "$work/err" || fail "$1: should say how to restore"
}
for step in "migrate --noinput" "chown -R" "up -d --remove-orphans"; do
  no_return_world
  if FAIL_STEP=$step FAIL_STEP_ON=sha-ccccccc scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err"; then fail "a failed '$step' must fail the deploy"; fi
  no_start "failed '$step'"
  left_new "failed '$step'"
done

# Before the migration the old release comes back, as ever.
for step in "pull api" "stop web api worker beat" "up -d --wait --wait-timeout 180 postgres redis"; do
  no_return_world
  if FAIL_STEP=$step scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err"; then fail "a failed '$step' must fail the deploy"; fi
  expect_at v0.21.0
  cmp -s .env "$work/env.before" || fail "failed '$step': .env must keep the live images"
  expect_state migrating ""
  if [ "$step" = "pull api" ]; then
    if grep -qE "stop |up -d" "$log"; then fail "a failed pull stops and restarts nothing"; fi
  else
    grep "$shop_up" "$log" | tail -n1 | grep -qF "$old_start" || fail "failed '$step': the old release must be started again"
  fi
done

# A release that can be rolled back never stops its apps first.
world
release v0.21.0 sha-aaaaaaa sha-bbbbbbb
release v0.22.0 sha-ccccccc sha-bbbbbbb
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "upgrade"
if grep -q "compose.* stop " "$log"; then fail "no stop before a release that can be rolled back"; fi

# After a failure past the migration, nothing leads back to the old images.
failed_upgrade() {
  no_return_world
  if FAIL_STEP="migrate --noinput" scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err"; then fail "a failed migration must fail the deploy"; fi
}
failed_upgrade
refused "A failed upgrade" --rollback
refused "A failed upgrade" v0.21.0
if FAIL_STEP="pull api" scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err"; then fail "a retry whose pull fails must fail"; fi
no_start "a retry whose pull fails"
left_new "a retry whose pull fails"

# Trying again finishes the upgrade, with the Caddy recreate the failed run never reached.
: >"$log"
scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "retry the upgrade"
grep -qF -- "$caddy_up" "$log" || fail "a retry must recreate Caddy"
expect_state release v0.22.0
expect_state previous-release v0.21.0
expect_state previous "sha-aaaaaaa sha-bbbbbbb"
expect_state migrating ""
refused "v0.22.0 cannot be rolled back" --rollback

# The restore: with the marker removed, the older release is deployed again.
failed_upgrade
rm .deploy/migrating
read -r api web <.deploy/current # the runbook's own commands
sed -i "s|^\(API_IMAGE=.*\):[^:]*$|\1:$api|; s|^\(WEB_IMAGE=.*\):[^:]*$|\1:$web|" .env
cmp -s <(grep _IMAGE= .env) <(grep _IMAGE= "$work/env.before") || fail "the runbook's commands must point .env back at the old images"
scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "deploy the older release after a restore"
expect_at v0.21.0
expect_live ghcr.io/acme/store-backend:sha-aaaaaaa

# Only Caddy failing, after the new apps came up healthy: the upgrade stands, with a warning.
no_return_world
FAIL_STEP=--force-recreate scripts/deploy.sh v0.22.0 >/dev/null 2>"$work/err" || fail "a Caddy failure must not fail this upgrade"
grep -qi "warning.*Caddy" "$work/err" || fail "must warn about Caddy"
expect_at v0.22.0
expect_state release v0.22.0
expect_state migrating ""
if grep -qF "$apps_stop" <(tail -n1 "$log"); then fail "healthy new apps stay up"; fi

# A withdrawn release that cannot be rolled back marks the upgrade that passes over it.
passed_over_world() {
  world
  release v0.21.0 sha-aaaaaaa sha-bbbbbbb
  ROLLBACK=no release v0.22.0 sha-ccccccc sha-bbbbbbb
  release v0.22.1 sha-ddddddd sha-bbbbbbb v0.22.0
  scripts/deploy.sh v0.21.0 >/dev/null 2>"$work/err" || fail "first release"
  : >"$log"
}
passed_over_world
scripts/deploy.sh v0.22.1 >/dev/null 2>"$work/err" || fail "upgrade past a withdrawn release"
[ -n "$(line_of "$apps_stop")" ] || fail "passing over a release that cannot be rolled back stops the apps"
refused "v0.22.1 cannot be rolled back" --rollback

# The fix for a failed upgrade may be a later release that withdraws it.
failed_upgrade
EDIT='echo "# new" >>caddy/Caddyfile; echo "# new" >>compose.yaml' release v0.22.1 sha-ddddddd sha-bbbbbbb v0.22.0
: >"$log"
scripts/deploy.sh v0.22.1 >/dev/null 2>"$work/err" || fail "the release that withdraws the failed one"
grep -qF -- "$caddy_up" "$log" || fail "the fixing release must recreate Caddy"
expect_state release v0.22.1
expect_state migrating ""
refused "v0.22.1 cannot be rolled back" --rollback

echo OK
