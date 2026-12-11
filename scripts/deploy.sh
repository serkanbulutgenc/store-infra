#!/usr/bin/env bash
# One-command deploy and rollback, run on the server from the store-infra checkout.
#
#   scripts/deploy.sh v1.4.0              that Release: its server files and its images
#   scripts/deploy.sh --rollback          back one release, server files and images
#
# Until the first Release exists, images are named by tag, as before:
#
#   scripts/deploy.sh v1.4.0              api and web both at v1.4.0
#   scripts/deploy.sh v1.4.0 v1.3.2       api and web at different tags
#
# A Release deploy fetches the tags, refuses a release this server may not take, checks it
# out and hands over to the release's own copy of this script. Releases go one at a time,
# passing over withdrawn ones; a new installation may take any.
#
# Steps: pull the images, start Postgres and Redis, run migrations with the NEW api
# image, make sure the media volume belongs to the app user, restart everything on the
# new images and wait for healthchecks, and recreate Caddy if its files changed. If a step
# fails, the server files go back and, once containers were touched, the previous images
# are started again, except once a release that cannot be rolled back has begun to migrate
# (below). Elasticsearch (profile `search`) is optional: it is started
# afterwards and only warns when unhealthy.
#
# A rollback goes to the release before the live one, or from a server's first release to
# the pair of image tags and the checkout it had. Never two releases back, and not from a
# release marked as one that cannot be rolled back. An upgrade is also treated so when a
# release it passes over is marked. Before the first Release, --rollback
# restarts the previous pair of images, and running it again flips back.
#
# Migrations must stay backwards compatible with the previous release for one deploy
# (add before you use, drop only in a later release), because a rollback restarts the
# old images against the already-migrated database and never un-migrates.
#
# A release marked ROLLBACK=no breaks that rule. web, api, worker and beat are stopped before
# it migrates, and a failure from there on leaves them stopped on the new files and images
# (runbook, "A failed upgrade"). .deploy/migrating names that release until a deploy of it,
# or of a later one, succeeds; meanwhile rollback and older releases are refused. Only a
# failed Caddy recreate is then just a warning.
#
# State: .deploy/current and .deploy/previous hold "api_tag web_tag". On releases,
# .deploy/release and previous-release name them and previous-checkout says what was
# checked out before. .env also gets STORE_RELEASE (empty on a pair), which the Dashboard
# shows the Owner. .env is rewritten so a plain `docker compose -f compose.yaml up -d`
# after a reboot uses the live images.
# Test hooks: DOCKER overrides the docker binary, WAIT_TIMEOUT the healthcheck wait.
set -euo pipefail

# Checking out a release rewrites this file while bash runs it, so everything is in
# functions that bash has read in full before it starts.
main() {
cd "$(dirname "$0")/.."

DOCKER=${DOCKER:-docker}
WAIT_TIMEOUT=${WAIT_TIMEOUT:-180}
STATE=.deploy
COMPOSE_FILES=(-f compose.yaml)
if [ -f .env ] && grep -q '^PROXY_NETWORK=.' .env; then COMPOSE_FILES+=(-f compose.proxy.yaml); fi
compose() { "$DOCKER" compose "${COMPOSE_FILES[@]}" "$@"; }
die() { echo "deploy: $*" >&2; exit 1; }

[ -f .env ] || die ".env is missing (cp .env.example .env, then scripts/init-env.sh)"
mkdir -p "$STATE"

env_value() { sed -n "s/^$1=//p" .env | tail -n1; }

image_repo() { # image_repo API_IMAGE -> ghcr.io/acme/store-backend (tag stripped)
  local value
  value=$(env_value "$1")
  [ -n "$value" ] || die "$1 is not set in .env"
  echo "${value%:*}"
}

check_tag() {
  case "$1" in
    "" | latest) die "refusing tag '$1': deploy a pinned version (a release tag or sha-<commit>)" ;;
    *[!A-Za-z0-9._-]*) die "invalid tag '$1'" ;;
  esac
}

set_env() { # set_env KEY VALUE, rewriting .env in place (mode kept)
  if grep -q "^$1=" .env; then
    sed -i "s|^$1=.*|$1=$2|" .env
  else
    echo "$1=$2" >>.env
  fi
}

# Elasticsearch is optional: started after the shop, never a reason to fail or roll back.
SEARCH_SERVICE=elasticsearch

start() { # start API_IMAGE WEB_IMAGE RELEASE: bring the shop up on these images
  local services
  services=$(compose config --services) || return 1
  # shellcheck disable=SC2046  # one argument per service name
  # RELEASE is what the Dashboard shows the Owner; empty for a pair of image tags. It is
  # passed here because .env is only rewritten once these containers are healthy.
  API_IMAGE=$1 WEB_IMAGE=$2 STORE_RELEASE=$3 \
    compose up -d --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT" \
    $(grep -vx "$SEARCH_SERVICE" <<<"$services")
}

start_search() { # with the `search` profile on, bring Elasticsearch up too
  compose config --services | grep -x "$SEARCH_SERVICE" >/dev/null || return 0
  compose up -d --wait --wait-timeout "$WAIT_TIMEOUT" "$SEARCH_SERVICE" ||
    echo "deploy: warning: Elasticsearch is not healthy; the shop is up without Search suggestions (see the runbook)" >&2
}

record() { # record API_IMAGE WEB_IMAGE RELEASE: make these the live images
  if [ -f "$STATE/current" ] && [ "$(cat "$STATE/current")" != "${1##*:} ${2##*:}" ]; then
    cp "$STATE/current" "$STATE/previous"
  fi
  echo "${1##*:} ${2##*:}" >"$STATE/current"
  set_env API_IMAGE "$1"
  set_env WEB_IMAGE "$2"
  set_env STORE_RELEASE "$3"
}

set_live() { # set_live RELEASE: this release is the live one; empty for a pair of image tags
  if [ -n "$1" ]; then echo "$1" >"$STATE/release"; else rm -f "$STATE/release"; fi
}

record_release() { # record_release RELEASE BEFORE: also what --rollback goes back to
  local live
  live=$(cat "$STATE/release" 2>/dev/null || true)
  [ "$live" != "$1" ] || return 0
  echo "$live" >"$STATE/previous-release" # empty: what came before was a pair of tags
  echo "$2" >"$STATE/previous-checkout"
  # A release may change only server files, so the pair moves along even when unchanged.
  [ ! -f "$STATE/current" ] || cp "$STATE/current" "$STATE/previous"
  set_live "$1"
}

load_releases() { # the releases among the local tags, in order, and those withdrawn
  local release
  RELEASES=$(git tag --list 'v*' | while read -r tag; do
    if [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] && git cat-file -e "refs/tags/$tag:release.env" 2>/dev/null; then
      echo "$tag"
    fi
  done | sort -V)
  WITHDRAWN=$(for release in $RELEASES; do
    git show "refs/tags/$release:release.env" | sed -n 's/^WITHDRAWS=//p' | tr ' ' '\n'
  done)
}

rollbackable() { # rollbackable RELEASE: whether it is not marked as one that cannot be rolled back
  local file
  file=$(git show "refs/tags/$1:release.env") || die "no release $1 to read"
  ! grep -qx 'ROLLBACK=no' <<<"$file"
}

no_return() { # no_return AFTER UPTO: a release after AFTER, up to UPTO, cannot be rolled back
  # One passed over counts: the releases after it still carry its database changes.
  local release
  for release in $RELEASES; do
    if older "$1" "$release" && ! older "$2" "$release" && ! rollbackable "$release"; then return 0; fi
  done
  return 1
}

require_clean() { # stop on local changes to tracked files: a checkout could carry them along
  local dirty
  dirty=$(git status --porcelain --untracked-files=no)
  [ -z "$dirty" ] || die "tracked files have local changes; nothing was touched:
$dirty"
}

require_finished() { # require_finished [TARGET]: refuse to leave an upgrade that stopped past migrating
  local target
  target=$(cat "$STATE/migrating" 2>/dev/null) || return 0
  [ $# -eq 1 ] && ! older "$1" "$target" && return 0 # that release again, or one past it
  die "the upgrade to $target stopped after the database may have changed, and the old images cannot run
on it. Run scripts/deploy.sh $target again, or restore the backup (runbook, \"A failed upgrade\")."
}

older() { # older A B: A comes before B (an empty A comes before everything)
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n1)" = "$1" ]
}

withdrawn() { grep -qxF -- "$1" <<<"$WITHDRAWN"; }

next_release() { # next_release LIVE: the first release after it that is not withdrawn
  local release
  for release in $RELEASES; do
    if older "$1" "$release" && ! withdrawn "$release"; then
      echo "$release"
      return 0
    fi
  done
}

check_release() { # check_release LIVE TARGET: refuse a target this server may not take
  local next
  grep -qxF -- "$2" <<<"$RELEASES" || die "there is no release $2"
  [ "$1" != "$2" ] || return 0 # the live release may always be deployed again
  if [ -n "$1" ] && older "$2" "$1"; then
    die "$2 is older than the live $1; to go back one release use --rollback"
  fi
  next=$(next_release "$1")
  if withdrawn "$2"; then die "$2 is withdrawn${next:+; the next one is $next}"; fi
  # A new installation may take any release. A server that runs something takes the next one.
  if [ -n "$1" ] || [ -f "$STATE/current" ]; then
    [ "$2" = "$next" ] || die "one release at a time: the next one is $next"
  fi
}

has_database() { # whether Compose already made this project's database volume
  local project volumes
  project=${COMPOSE_PROJECT_NAME:-$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' .env | tail -n1)}
  volumes=$("$DOCKER" volume ls -q --filter "label=com.docker.compose.project=${project:-store}" \
    --filter label=com.docker.compose.volume=postgres_data) || die "could not list the Docker volumes"
  [ -n "$volumes" ]
}

release_images() { # release_images RELEASE: set API_REF and WEB_REF from its release file
  local file
  file=$(git show "refs/tags/$1:release.env")
  API_REF=$(sed -n 's/^API_IMAGE=//p' <<<"$file")
  WEB_REF=$(sed -n 's/^WEB_IMAGE=//p' <<<"$file")
  [[ $API_REF == *:sha-* && $WEB_REF == *:sha-* ]] || die "release $1 does not name both images"
}

recreate_caddy() { # a changed Caddyfile is a new file: the running container keeps the old one
  compose up -d --force-recreate --no-deps --wait --wait-timeout "$WAIT_TIMEOUT" caddy
}

caddy_failed() { # fail the deploy, unless the new apps are up and there is no way back
  [ -n "${NO_RETURN:-}" ] || return 1
  echo "deploy: warning: Caddy was not recreated; run: docker compose up -d --force-recreate --no-deps caddy" >&2
}

# Undo a deploy that stopped partway. Set as the EXIT trap, so it also covers any step that
# fails and an interrupted run.
put_back() {
  local status=$?
  trap - EXIT
  # Once the database may have changed, nothing goes back: not the images, not the files.
  [ ! -e "$STATE/migrating" ] || stay_stopped "$status"
  echo "deploy: $FAILED" >&2
  if [ -n "$BEFORE" ]; then
    echo "deploy: putting the server files back to $BEFORE" >&2
    git checkout --quiet "$BEFORE" || echo "deploy: could not put the server files back" >&2
  fi
  if [ -n "$TOUCHED" ] && [ -n "$OLD_API" ]; then
    echo "deploy: restarting the previous release api=$OLD_API web=$OLD_WEB" >&2
    start "$OLD_API" "$OLD_WEB" "$OLD_NAME" || echo "deploy: previous release did not come up either" >&2
    [ -z "$CADDY" ] || recreate_caddy || echo "deploy: warning: Caddy was not recreated" >&2
  fi
  exit "$status"
}

stay_stopped() { # stay_stopped STATUS: a failure past the migration of a release with no way back
  local target
  target=$(cat "$STATE/migrating")
  compose stop web api worker beat || echo "deploy: warning: could not stop the apps; stop them by hand" >&2
  cat >&2 <<EOF
deploy: $target was not deployed, and the database may already be changed. The old images
cannot run on it, so web, api, worker and beat are stopped. The server files and .env stay
on $target. Fix the cause and run: scripts/deploy.sh $target
Or restore the backup taken before the upgrade: runbook, "A failed upgrade".
EOF
  exit "$1"
}

mark_migrating() { # mark_migrating API_IMAGE WEB_IMAGE RELEASE: from here there is no going back
  echo "$3" >"$STATE/migrating"
  # .env names the new images now, so a plain `docker compose up -d` cannot start the old ones.
  set_env API_IMAGE "$1"
  set_env WEB_IMAGE "$2"
  set_env STORE_RELEASE "$3"
}

deploy() { # deploy API_IMAGE WEB_IMAGE RELEASE: pull, migrate, restart; BEFORE and CADDY are optional
  TOUCHED="" OLD_API="" OLD_WEB="" OLD_NAME=""
  if [ -f "$STATE/current" ] || [ -f "$STATE/release" ]; then # something is running
    OLD_API=$(env_value API_IMAGE)
    OLD_WEB=$(env_value WEB_IMAGE)
    OLD_NAME=$(env_value STORE_RELEASE)
  fi
  trap put_back EXIT

  API_IMAGE=$1 WEB_IMAGE=$2 compose pull api worker beat web
  TOUCHED=1
  # The old apps cannot run on the new database, so they stop before it changes.
  [ -z "${NO_RETURN:-}" ] || compose stop web api worker beat
  compose up -d --wait --wait-timeout "$WAIT_TIMEOUT" postgres redis
  [ -z "${NO_RETURN:-}" ] || mark_migrating "$1" "$2" "$3"
  echo "== migrating"
  API_IMAGE=$1 compose run --rm --no-deps api python manage.py migrate --noinput

  # The media volume is shared with Caddy (read-only). If Caddy's mount creates it first, or
  # a restore ran as root, it is root-owned and photo uploads fail with a 500 (PermissionError
  # on media/products). Idempotent, so it runs on every deploy.
  echo "== media volume ownership"
  API_IMAGE=$1 compose run --rm --no-deps -u root api chown -R django:django /app/store_backend/media

  echo "== restarting"
  start "$1" "$2" "$3"
  [ -z "$CADDY" ] || recreate_caddy || caddy_failed
  trap - EXIT
  rm -f "$STATE/migrating"
}

# Go back one release: the previous release, or the pair of image tags the server ran before
# its first one. The live release's copy of this script does all of it, offline, and never
# migrates: the database stays one release ahead.
rollback_release() { # rollback_release LIVE
  local to api_tag web_tag dest
  to=$(cat "$STATE/previous-release" 2>/dev/null || true)
  # Back to a pair takes both the pair and what was checked out then.
  if [ -z "$to" ] && { [ ! -f "$STATE/previous" ] || [ ! -f "$STATE/previous-checkout" ]; }; then
    die "nothing to roll back to; to upgrade, name a release"
  fi
  require_clean
  load_releases
  if no_return "$to" "$1"; then
    die "$1 cannot be rolled back: restore the backup taken before the upgrade (runbook, \"Going back without a rollback\")"
  fi
  if [ -n "$to" ]; then
    grep -qxF -- "$to" <<<"$RELEASES" || die "there is no release $to here to roll back to"
    release_images "$to"
    dest=refs/tags/$to
    if withdrawn "$to"; then echo "deploy: warning: $to has since been withdrawn" >&2; fi
  else
    read -r api_tag web_tag <"$STATE/previous"
    API_REF=$(image_repo API_IMAGE):$api_tag
    WEB_REF=$(image_repo WEB_IMAGE):$web_tag
    dest=$(cat "$STATE/previous-checkout")
  fi

  echo "== rolling back from $1 to ${to:-api=$api_tag web=$web_tag}"
  FAILED="not rolled back"
  BEFORE=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
  CADDY="" TOUCHED=""
  OLD_API=$(env_value API_IMAGE)
  OLD_WEB=$(env_value WEB_IMAGE)
  OLD_NAME=$(env_value STORE_RELEASE)
  trap put_back EXIT
  # A tag is checked out detached; a branch, such as the server's main, by its name.
  git checkout --quiet "$dest"
  git diff --quiet "$BEFORE" HEAD -- caddy || CADDY=1
  TOUCHED=1
  start "$API_REF" "$WEB_REF" "$to"
  [ -z "$CADDY" ] || recreate_caddy
  trap - EXIT

  set_live "$to"
  record "$API_REF" "$WEB_REF" "$to"
  # Nothing is left to go back to: never two releases.
  rm -f "$STATE/previous" "$STATE/previous-release" "$STATE/previous-checkout"
  start_search
  echo "== rolled back"
}

deploy_release() { # deploy_release RELEASE: the checkout is already at the release
  local live
  # From here on, whatever fails, the server files go back.
  FAILED="the new release was not deployed"
  BEFORE=$DEPLOY_FROM CADDY="" TOUCHED="" OLD_API="" OLD_WEB="" OLD_NAME=""
  trap put_back EXIT
  live=$(cat "$STATE/release" 2>/dev/null || true)
  # From a tag pair, recreate Caddy regardless: a git pull may have replaced its file already.
  if [ -f "$STATE/current" ] || [ -n "$live" ]; then
    if [ -z "$live" ] || ! git diff --quiet "$BEFORE" HEAD -- caddy; then CADDY=1; fi
  fi
  # With nothing running, there are no old images to keep down.
  load_releases
  if { [ -f "$STATE/current" ] || [ -n "$live" ]; } && no_return "$live" "$1"; then NO_RETURN=1; fi
  # A retry is already on the new files, so the diff cannot tell: Caddy may still run the old.
  [ ! -e "$STATE/migrating" ] || CADDY=1
  release_images "$1"
  echo "== deploying $1: api=$API_REF web=$WEB_REF"
  deploy "$API_REF" "$WEB_REF" "$1"
  record_release "$1" "$BEFORE"
  record "$API_REF" "$WEB_REF" "$1"
  rm -f "$STATE/installing"
  start_search
  echo "== deployed $1"
}

# The copy of the script that fetched and checked the release has handed over to this one,
# the release's own. DEPLOY_FROM and the release name are all it passes on: every release
# must keep accepting exactly that.
if [ -n "${DEPLOY_FROM:-}" ]; then
  deploy_release "$1"
  exit 0
fi

if [ "${1:-}" = "--rollback" ]; then
  require_finished
  live=$(cat "$STATE/release" 2>/dev/null || true)
  if [ -n "$live" ]; then
    rollback_release "$live"
    exit 0
  fi
  # A server on a pair of image tags, before its first release.
  API_REPO=$(image_repo API_IMAGE)
  WEB_REPO=$(image_repo WEB_IMAGE)
  [ -f "$STATE/previous" ] || die "nothing to roll back to (no .deploy/previous)"
  read -r api_tag web_tag <"$STATE/previous"
  echo "== rolling back to api=$api_tag web=$web_tag"
  start "$API_REPO:$api_tag" "$WEB_REPO:$web_tag" "" || die "rollback did not come up healthy; see: docker compose logs"
  # Swap, so running --rollback twice flips back.
  cp "$STATE/current" "$STATE/swap"
  echo "$api_tag $web_tag" >"$STATE/current"
  mv "$STATE/swap" "$STATE/previous"
  set_env API_IMAGE "$API_REPO:$api_tag"
  set_env WEB_IMAGE "$WEB_REPO:$web_tag"
  start_search
  echo "== rolled back"
  exit 0
fi

git fetch --quiet --tags origin || die "could not fetch the releases"
load_releases

if [ -n "$RELEASES" ]; then
  live=$(cat "$STATE/release" 2>/dev/null || true)
  next=$(next_release "$live")
  [ $# -eq 1 ] || die "name one release${next:+; the next one is $next}"
  target=$1
  require_clean
  require_finished "$target"
  check_release "$live" "$target"
  # No state at all is a new installation, unless there is already a database. The marker
  # lets a first installation that failed be tried again.
  if [ -z "$live" ] && [ ! -f "$STATE/current" ] && [ ! -f "$STATE/installing" ]; then
    if has_database; then
      die "this server has a database but no deploy state. Write the release it runs first: echo vX.Y.Z > $STATE/release"
    fi
    : >"$STATE/installing"
  fi
  before=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
  git checkout --quiet --detach "refs/tags/$target"
  DEPLOY_FROM=$before exec scripts/deploy.sh "$target"
fi

# No Release exists yet: deploy by image tag.
api_tag=${1:-}
web_tag=${2:-$api_tag}
check_tag "$api_tag"
check_tag "$web_tag"
API_REPO=$(image_repo API_IMAGE)
WEB_REPO=$(image_repo WEB_IMAGE)

echo "== deploying api=$api_tag web=$web_tag"
FAILED="the new release was not deployed" BEFORE="" CADDY=""
deploy "$API_REPO:$api_tag" "$WEB_REPO:$web_tag" ""
record "$API_REPO:$api_tag" "$WEB_REPO:$web_tag" ""
start_search
echo "== deployed api=$api_tag web=$web_tag"
}

main "$@"; exit
