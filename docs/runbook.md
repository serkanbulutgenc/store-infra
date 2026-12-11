# Runbook

Status: deploy and rollback (ticket 33) were exercised on the live home server on 2026-11-11: `deploy.sh sha-49c4a62 sha-fb6f8f4` came up healthy, `--rollback` restored `sha-653bbcc`. A scan of the common leaked ports showed only 80 and 443 (no `nmap`, so not a full-range scan). The VPS server baseline script has not been run, since this host is a home server. Backups (ticket 34) are written but not yet exercised. Other sections are stubs.

## Server layout

One VPS (2 vCPU, 8 GB recommended minimum, 40 GB SSD, EU region) running this Compose stack. 4 GB is enough only without Search suggestions. `caddy` is the only service that publishes ports (80, 443). `postgres`, `redis` and the optional `elasticsearch` are on an internal network with no route to the host or the internet.

## Secrets

- Real values live only in `env/*.env` and `.env` on the server, mode 600, owner = the deploy user. Nothing secret is committed; `.gitignore` excludes them.
- Create them from the templates with `scripts/init-env.sh`, then fill in the blanks. Generate secrets with `openssl rand -base64 48`.
- Encryption keys for backups are held off the VPS (see Backups).
- CI secrets live in GitHub Actions secrets.
- Rotation: TODO (manual procedure per secret).

## DNS

The public domain is `auraagiyim.com`. `www.auraagiyim.com` redirects to it (see "Public domain").

TODO: the A/AAAA record values and the TTL to lower before a cutover.

## Public domain

The public address is `https://auraagiyim.com`. To move the shop to a domain (this one or a later one), change every item below.

**Before releasing a version with the address check.** `env/web.env` must have `SITE_URL`, and neither `STOREFRONT_URL` nor `DJANGO_FRONTEND_ORIGIN` in `env/django.env` may be `http` or `localhost`. Otherwise the backend stops the deploy at the migration step, and a web server that will not start rolls the release back. Any public `https` domain passes, so the values can name the old domain until DNS is switched.

1. **DNS.** Point A/AAAA records for the domain and for `www` at the server. Lower the TTL a day before.
2. **Mail DNS.** Publish SPF, DKIM and DMARC for the domain with your SMTP provider (sections below). Until then set `DJANGO_DEFAULT_FROM_EMAIL` to an address the provider already allows: unset, the shop sends as `noreply@auraagiyim.com`.
3. **Certificate and proxy.** With this stack's Caddy facing the internet, set `SITE_ADDRESS` in `.env` and add the `www` redirect block to `caddy/Caddyfile`. Behind an existing Caddy, leave `SITE_ADDRESS=:80` and change the proxy's own site blocks:

   ```
   www.auraagiyim.com {
   	redir https://auraagiyim.com{uri} permanent
   }
   ```

4. **`env/django.env`.**

   | Setting | Value |
   |---|---|
   | `STOREFRONT_URL` | `https://auraagiyim.com` (links in emails and the Product feed) |
   | `DJANGO_FRONTEND_ORIGIN` | delete the line: it follows `STOREFRONT_URL`. If kept, it must be the same address |
   | `DJANGO_ALLOWED_HOSTS` | `auraagiyim.com,api` (`api` stays) |
   | `DJANGO_DEFAULT_FROM_EMAIL`, `DJANGO_SERVER_EMAIL` | update if set and they name the old domain |
   | `DJANGO_EMAIL_SUBJECT_PREFIX` | update if set and it names the old shop name |

5. **`env/web.env`.** `SITE_URL=https://auraagiyim.com`.
6. **Apply.** `docker compose up -d` recreates the services whose settings changed (a plain `restart` does not reread env files). Reload the proxy if you changed it.
7. **Site record.** The shop's name and domain in the database (used by account emails) are set by a migration, run by `scripts/deploy.sh`. A later domain needs a new migration in `store-backend`.
8. **Outside the server.** Point the external uptime checks at the new domain, and update the address wherever it was registered (Search Console, Merchant Center).
9. **Check.** Open `https://auraagiyim.com/sitemap.xml` and the Product feed and confirm every link starts with the new domain; send a password reset to yourself and open its link. Signed-in customers must sign in again, since cookies belong to the old domain.

## SPF

TODO: SPF record authorising the SMTP provider.

## DKIM

TODO: DKIM selector and key published by the SMTP provider.

## DMARC

TODO: `_dmarc` record, starting at `p=none` with a reporting mailbox, tightening after monitoring.

## Deploy and rollback

**Publishing.** `store-backend` and `store-frontend` each have a `publish.yml` workflow: every merge to `main` pushes `ghcr.io/<owner>/store-<app>:sha-<commit>`, and pushing a `v*` git tag also pushes that tag. Production never runs `latest`. The frontend workflow is kept in `docs/templates/store-frontend-publish.yml` until it is copied to `store-frontend/.github/workflows/publish.yml`. If the packages are private, run `docker login ghcr.io` once on the server with a read-only token (`read:packages`).

**Branches and releases.** Work lands on `dev` (the default branch of `store-backend` and `store-frontend`) through squash-merged PRs; Dependabot PRs target `dev` too. When `dev` is green, open a PR `dev` into `main` (`gh pr create --base main --head dev`) and merge it with a merge commit; that publishes `sha-<commit>`. To cut a version, run the **Release** workflow in the app's repo (Actions, Release, pick patch/minor/major): it tags `vX.Y.Z` on `main`, creates the GitHub release and publishes that tag's image. Backend and frontend have independent versions, so `scripts/deploy.sh v1.4.0 v0.9.2` is normal. See `docs/adr/0001-dev-branch-and-tag-versioning.md`.

**Deploy** (on the server, as the deploy user, outside trading hours):

```sh
cd ~/store-infra
scripts/deploy.sh v0.21.0             # a Release: its server files and images. No git pull
```

A Release is a tag in this repo (see "Releases" in the README). The script fetches the tags, checks the release out and hands over to that release's copy of itself. It refuses:

- a name that is not a release, including `sha-` tags and `latest`;
- skipping a release (the message names the next one), going back to an older one, or a withdrawn one. Withdrawn releases are passed over. A new installation may take any release that is not withdrawn, and the live release may always be deployed again;
- tracked files with local changes (`git status` shows them). Nothing is overwritten.

The checkout then sits on the release's tag, not on `main`: do not `git pull` there. The backup and alert scripts run from this checkout, so a fix to them reaches a server with the next release. If `.deploy/` is lost on a live server, the script refuses to treat it as new; write the release it runs first (`mkdir -p .deploy && echo vX.Y.Z > .deploy/release`).

**Until the first Release exists**, update the server files and name image tags:

```sh
cd ~/store-infra && git pull
scripts/deploy.sh v1.4.0              # api and web on the same tag
scripts/deploy.sh sha-1a2b3c4 v1.3.2  # or on different tags
```

**Moving a server to its first release** (store-infra#336): check that `git status` shows no changed tracked file, `git pull` one last time to get this script, then `scripts/deploy.sh <first release>`.

Either way it pulls the images, starts Postgres and Redis, runs `manage.py migrate` with the new api image, makes sure the `media` volume is owned by the app user (a root-owned volume makes photo uploads fail with a 500), restarts everything and waits for healthchecks (the optional Elasticsearch is started afterwards and only warns, see "Search suggestions"). A release that changes `caddy/` also recreates Caddy, which drops connections for a few seconds. If any step fails, the script exits non-zero, puts the old server files back and, once containers were touched, starts the previous images again. Brief downtime during the restart is accepted. The live tags are in `.deploy/current` and `.env`, the live release in `.deploy/release`. The release is also `STORE_RELEASE` in `.env`, which the Owner sees at the foot of the Dashboard sidebar (empty before the first Release).

**First Release, practised on Auraa** (store-infra#336, 2026-12-11). The Release workflow made `v0.21.0` from `sha-` images with e2e green (about 20 minutes). On the server: database backup, `scripts/deploy.sh v0.21.0`, `scripts/deploy.sh --rollback` to the image tags it ran before, then `v0.21.0` again, with the release shown at the foot of the Dashboard sidebar. No problems and no surprises.

**Rollback:**

```sh
scripts/deploy.sh --rollback          # back one release: server files and images together
```

It checks out the release before the live one, starts its images and records it as live. To upgrade again, `scripts/deploy.sh <release>`. It never goes two releases back: a second `--rollback` finds nothing. From a server's first release it returns to the image tags it ran before, on the checkout it had then (`main`, as after your last `git pull`). It needs no network unless an old image has been removed from the server. It refuses:

- a release marked as one that cannot be rolled back (see "Going back without a rollback");
- a new installation's first release, which has nothing before it;
- tracked files with local changes.

If the older release has since been withdrawn it warns and goes on. If the rollback does not come up healthy, the live release is started again.

**Before the first Release**, `--rollback` restarts the images that were live before, and running it again flips back. `scripts/deploy.sh v1.3.2` deploys any earlier tag by name.

A rollback restarts the old images and does not run migrations backwards. So every migration must work with the previous release for one deploy: add columns and tables nullable or defaulted before the code uses them, and drop or rename only in a later release once nothing reads them. A release that breaks this rule cannot be rolled back; restore from backup instead (see "Going back without a rollback").

**Releases that cannot be rolled back.** The Static pages release (store-infra#210, backend `shop` 0032) removes the `/api/legal-pages` API and deletes the old `legal_page` search items, and the new web no longer calls the old API. Release `store-backend` and `store-frontend` together, take a database backup first (`scripts/backup.sh`, note the file), and do not use `--rollback` back to an older backend image: restore from the backup instead. The launch checklist lists what to check afterwards.

**Suppliers removal, second release** (store-infra#282, backend `store_catalog` 0044). It drops the Supplier table, the Products' supplier columns and the old fetch period in hours for good. Take a database backup first (`scripts/backup.sh`, note the file). `--rollback` to `v0.16.0` or later is safe; never go back to `v0.15.0` or earlier, which still reads these.

**Before a release that cannot be rolled back**, take a backup and copy it aside. Backups are named by date (UTC), so another run the same day, including the nightly one at 03:15 UTC, replaces the file. Pruning and the nightly run leave any other name alone:

```sh
scripts/backup.sh db
set -a; . env/backup.env; set +a
rclone copyto "$RCLONE_REMOTE/db-$(date -u +%F).sql.gz.age" "$RCLONE_REMOTE/before-vX.Y.Z.sql.gz.age"
```

**Going back without a rollback** (a release that cannot be rolled back). This puts the database back to the backup taken before the upgrade, so **everything since then is lost**: note Orders placed in between first. Behind an existing Caddy, add `-f compose.proxy.yaml` to the commands below.

1. Get the dump and check it **before** touching anything. The private key is kept off the server; copy it over and delete it afterwards.
   ```sh
   set -a; . env/backup.env; set +a
   # vX.Y.Z: the release you are leaving
   rclone cat "$RCLONE_REMOTE/before-vX.Y.Z.sql.gz.age" | age -d -i store-backup.key | gunzip >db.sql
   ls -l db.sql                          # must not be empty
   ```
2. Stop the apps: `docker compose -f compose.yaml stop web api worker beat`
3. Replace the database with the dump:
   ```sh
   docker compose -f compose.yaml exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
   docker compose -f compose.yaml exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <db.sql
   ```
4. Record the older release as the live one, and deploy it:
   ```sh
   rm -f .deploy/previous .deploy/previous-release .deploy/previous-checkout
   echo vA.B.C >.deploy/release          # vA.B.C: the release before vX.Y.Z
   scripts/deploy.sh vA.B.C
   ```
5. Delete `db.sql` and the key. Photos are left as they are.

`scripts/test-deploy.sh` checks the script's flow (tag and release deploys, the order of releases and the refusals, rollback, failures at each step, the Caddy recreate, the optional Elasticsearch) on a throwaway git clone against a fake docker, and runs inside `scripts/check.sh`.

## Backups and restore drill

**What and where.** Every night (03:15 UTC) `scripts/backup.sh` writes to an off-site bucket through rclone:

- `db-YYYY-MM-DD.sql.gz.age`: `pg_dump` of the store database, gzipped.
- `media-DATE-full.tar.age` on Sundays (and on the first run), `media-DATE-incr.tar.age` on other nights (only files changed since the last success). A restore needs the latest full plus the incrementals after it.
- Retention (`backup/retention.py`, run after each backup): newest 14 daily, 8 weekly, 6 monthly. Incrementals are kept 14 days with their full.
- **Weekly provider snapshot:** enable the VPS provider's automatic weekly snapshot in its console (a whole-machine fallback; the provider keeps it, not these scripts). Note the setting in the launch checklist.

**Encryption and keys.** Objects are encrypted on the server with [age](https://age-encryption.org) to a public key, so the server holds nothing that can decrypt them. The private key lives off the VPS: password manager plus one printed copy kept with the Owner's papers. Losing it makes every backup unreadable; the drill proves the copy works.

**One-time setup** (on the server, as `deploy`):

```sh
age-keygen -o store-backup.key          # on YOUR machine, not the VPS; note the "Public key: age1..." line
scripts/init-env.sh                     # creates env/backup.env; set RCLONE_REMOTE and AGE_RECIPIENT (the public key)
rclone config                           # create the off-site remote (S3/B2/etc.); use a key that can write but ideally not delete outside the bucket
scripts/backup.sh                       # first run by hand; check the bucket has db-* and media-*-full objects
sudo cp backup/systemd/*.service backup/systemd/*.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now store-backup.timer store-alerts.timer
```

The units assume the checkout is `/home/deploy/store-infra` and the user is `deploy`. On a home server (another user and path, `age` and `rclone` in `~/bin`), adapt them as described in "Home server (non-root user, OpenMediaVault)" below; prefer that over cron, because a user crontab can disappear on OpenMediaVault. Install `age` and `rclone` into `~/bin` with checksum-verified downloads when you have no root.

**Google Drive as the off-site remote** (what the home server uses). Three traps:

- Create your **own OAuth client ID** (Google Cloud, Drive API, Desktop app). rclone's built-in shared client is being retired in 2026 and is rate-limited.
- **Publish** the OAuth consent screen ("In production"). In "Testing" mode Google expires refresh tokens after 7 days and the nightly backup silently stops. With only the `drive.file` scope no Google verification is needed.
- Use scope `drive.file`: rclone can then see only files it created itself, not the rest of the Drive. The catch is that a different client ID cannot see files made by another one.

Headless sign-in without installing rclone on a laptop: `ssh -L 53682:127.0.0.1:53682 server 'rclone config create offsite2 drive scope=drive.file client_id=... client_secret=... --all=false > ~/.rclone-auth.log 2>&1'`, then open the `http://127.0.0.1:53682/auth?...` link from that log in the laptop's browser. Keep the log private and delete it afterwards: it can contain the token. `RCLONE_REMOTE` in `env/backup.env` names the remote.

**Age alert.** `store-alerts.timer` runs `scripts/alerts-check.sh` every 15 minutes, which includes `scripts/backup-check.sh`: the database or media backup having no success in 26 hours pushes an alert (see Monitoring and alerts). A dead server or stopped timer cannot report itself, so also set `PING_URL` to a dead-man's-switch check (e.g. healthchecks.io, period 24h, grace 2h): `backup.sh` pings it after each fully successful run and the service alerts you when the pings stop.

**Restore drill** (monthly, and before launch). On the server, copy the private key over for the drill:

```sh
scp store-backup.key deploy@server:/dev/shm/store-backup.key
scripts/restore.sh /dev/shm/store-backup.key            # latest backup; --date YYYY-MM-DD for an older one; --keep to leave it running
shred -u /dev/shm/store-backup.key
```

It downloads and decrypts the latest database and media chain, builds a scratch Compose project (`store-restore`, separate volumes, Caddy on `127.0.0.1:8081`, the live stack untouched), loads the data, starts every service and checks `/health`, the storefront through Caddy, applied migrations and media file count, then removes the scratch stack. `worker` and `beat` are deliberately not started, so the drill cannot send mail or call live APIs with the production credentials. Needs enough free disk for a second copy of the data. To restore for real after a disaster: provision a server (see Server baseline), run `scripts/deploy.sh <release the store ran>` to get an empty stack (before the first Release, `<tag>`), then load the dump into its `postgres` (stop the apps and recreate the database first, steps 2 and 3 of "Going back without a rollback", then start them again) and untar the media chain into the `media` volume the way `scripts/restore.sh` does.

**Drill log** (add a line per drill: date, backup used, who, result, time taken, problems):

| Date | Backup | By | Result | Notes |
| --- | --- | --- | --- | --- |
| 2026-11-30 | 2026-11-30 | Owner | pass | 1 min 37 s; details in [restore-drill-log.md](launch/restore-drill-log.md) |

## Monitoring and alerts

Five parts. The first three need accounts only the Owner can create; the code for all of them is in place and does nothing until the values below are set.

**1. Error tracking (Bugsink, self-hosted).** The apps use the Sentry SDK and send to a Sentry-compatible tracker that runs on the server itself, so no shopper data and no hostnames outside the server are involved (hosted Sentry's ingest hosts were blocked on the server's network). Setup, DSNs and checks are in "Error tracking (Bugsink)" below. The backend (`store_backend/observability.py`) never sends request bodies, cookies, headers or users, drops local variables, and replaces emails and phone numbers left in messages and exception text; the Start server does the same in `beforeSend`.

**2. Logs.** Backend logs are one JSON object per line on stdout; every service uses Docker `json-file` rotation (10 MB x 5). Read with `docker compose logs --since 1h api | jq -R 'fromjson? // .'`.

**3. Uptime and downtime alerts.** Two layers, both using the channels from part 4:

- *Internal probe.* `scripts/alerts-check.sh` (every 15 minutes) checks `api` (`/health`, which also fails if Postgres or Redis is down), the storefront home page inside the `web` container, and that `caddy` is running. It retries 3 times, 30 seconds apart, so a deploy restart does not page; a lasting failure pushes "Store: DOWN" (high priority) through ntfy, repeats hourly, and one "Store: back up" message follows recovery.
- *Heartbeat for a dead server.* A dead server, Docker or timer cannot report itself. Create a second healthchecks.io check (period 15 minutes, grace 20 minutes; separate from the backup one), connect its email and ntfy integrations, and put its ping URL in `env/alerts.env` as `HEARTBEAT_URL=`. `alerts-check.sh` pings it only while everything is healthy, so when the pings stop the service alerts you.

An external uptime service (UptimeRobot, Better Stack) is an optional extra: checks on `https://<domain>/` and `https://<domain>/api/health` expecting 200, at 1 to 5 minute intervals, with the Owner's email and the service's push app as contacts.

**Check:** `docker compose stop api`, then run `scripts/alerts-check.sh` by hand (about a minute of retries) or wait for the next timer run: "Store: DOWN" arrives on the phone. `docker compose start api` and the next run sends "Store: back up". To test the heartbeat, stop the timer (`sudo systemctl stop store-alerts.timer`) and wait past the grace period; start it again afterwards.

**4. Internal alerts (ntfy).** Install the ntfy app on the Owner's phone, choose a long random topic, and set `NTFY_URL=https://ntfy.sh/<topic>` in `env/alerts.env` (created by `scripts/init-env.sh`). For email as well, set `ALERT_EMAIL` plus `ALERT_SMTP_URL`, `ALERT_SMTP_USER` and `ALERT_SMTP_PASSWORD` (use a sender separate from the shop's own mail account, e.g. a second Gmail account with an app password, so alerts survive the shop's account hitting its daily limit): ntfy.sh no longer sends anonymous email, so `notify.sh` sends it over SMTP itself, with the credentials kept off the command line. The two channels are independent, and a failed one is printed, not fatal. Enable the timer:

```sh
sudo cp backup/systemd/store-alerts.* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now store-alerts.timer
scripts/notify.sh "Test" "If you can read this on your phone, alerts work"
```

`scripts/alerts-check.sh` then pushes when: the root disk is over 80% (`DISK_ALERT_PERCENT`), more emails have failed after all retries than at the last check (`manage.py outbox_failed_count`), or the last backup is older than 26 hours, or the stack is not healthy (part 3). Disk and backup alerts repeat every 6 hours until fixed. Failed units show in `systemctl --failed` and `journalctl -u store-alerts`.

**5. Acceptance, once, before launch.** Record in the launch checklist: the forced error event arrived in Bugsink scrubbed; stopping `api` raised a "Store: DOWN" push and recovery a "back up" one; the heartbeat check went down when the timer was stopped; `notify.sh` reached the phone; filling the disk is not tested, but `DISK_ALERT_PERCENT=1 scripts/alerts-check.sh` should push a disk alert.

## Error tracking (Bugsink)

Opt-in service `bugsink` (profile `errors`, image pinned in `compose.yaml`). It has no public port: the UI listens on `127.0.0.1:8000` of the host and is reached through an SSH tunnel. Registration and phone-home are off. It stores its data in a separate `bugsink` database in the store's Postgres. `scripts/backup.sh` dumps only the store's own database, so error history is not backed up, which is fine for disposable data.

**Set up once** (on the server, in the checkout):

```sh
scripts/init-env.sh                                   # creates env/bugsink.env from the template
sed -i "s|CHANGE-SECRET-KEY|$(openssl rand -hex 40)|" env/bugsink.env
nano env/bugsink.env                                  # set CREATE_SUPERUSER=<your email>:<a strong password>

# the database and role (the password is generated, written to env/bugsink.env, never printed)
export BUGSINK_DB_PASSWORD=$(openssl rand -hex 24)
docker compose exec -T -e BUGSINK_DB_PASSWORD postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v pw="$BUGSINK_DB_PASSWORD"' <<'SQL'
CREATE ROLE bugsink LOGIN PASSWORD :'pw';
CREATE DATABASE bugsink OWNER bugsink;
SQL
sed -i "s|CHANGE-DB-PASSWORD|$BUGSINK_DB_PASSWORD|" env/bugsink.env
unset BUGSINK_DB_PASSWORD

nano .env                                             # keep the service in every later `up` and deploy: one line,
                                                      # COMPOSE_PROFILES=errors (errors,search with Search suggestions)
docker compose up -d
docker compose logs --tail=30 bugsink                 # migrations ran; confirm phone-home is off
```

**Open the UI** from your laptop: `ssh -L 8000:localhost:8000 <deploy user>@<server>`, then http://localhost:8000 and log in with the `CREATE_SUPERUSER` credentials. Create two projects, `store-api` and `store-web`. The DSN shown for each uses the host `localhost:8000` (from `BASE_URL`); the apps reach Bugsink as `bugsink:8000` over the Docker network, so use that host instead:

```
SENTRY_DSN=http://<key>@bugsink:8000/<project id>
```

Put the `store-api` DSN in `env/django.env` and the `store-web` DSN in `env/web.env` (with `SENTRY_ENVIRONMENT=production`), then `docker compose up -d`.

**Checks.** `docker compose exec api python manage.py sentry_test` sends a forced exception whose text contains a fake email and phone; open the event in the UI and confirm neither appears and there are no cookies, headers or user fields. For the Start server, stop `api` and load the storefront: the failed page load should appear as an event, again with nothing personal in it. Start `api` again afterwards.

**Alerts.** Bugsink emails about new issues when `EMAIL_HOST` and the other `EMAIL_*` values in `env/bugsink.env` are set (the shop's SMTP relay works). If the server itself is down nothing reports, which is what the external uptime checks are for.

**Upgrades.** Change the image tag in `compose.yaml`, read Bugsink's upgrade notes, then `docker compose up -d bugsink`.

## Search suggestions (Elasticsearch)

Optional service `elasticsearch` (profile `search`, image pinned in `compose.yaml`). It serves the suggestions under the Storefront search box and, from the api release with store-infra#197, adds Product matches to the results page; `/ara` falls back to Postgres without it, and everything else works (ADR 0002). It needs an api release that includes Search suggestions, and the search box shows them only with a web release that has the panel.

It is on the internal `data` network with no published port, and has **no login and no TLS**: anything on that network can read or change the index. Never publish its port. The index is derived from Postgres, so it is **not backed up**, only rebuilt.

The commands below are for production. If `PROXY_NETWORK` is set, add `-f compose.proxy.yaml` after `-f compose.yaml`.

**Check the server before enabling.** It gets a 1 GB heap and a 2 GB memory limit (about 1.5 GB used with a nearly empty catalogue), and the image takes about 1.5 GB of disk.

```sh
free -h        # "available" must be at least 2.5 GB
nproc
df -h /        # keep the disk well under 85% full, see "Disk" below
cat /proc/sys/vm/max_map_count
```

An 8 GB server is the recommended minimum with this service on. Elasticsearch asks for `vm.max_map_count` of at least 1048576 on the host; if it is lower:

```sh
echo 'vm.max_map_count=1048576' | sudo tee /etc/sysctl.d/99-elasticsearch.conf
sudo sysctl --system
```

**Enable.**

1. In `.env`, set `COMPOSE_PROFILES=search`. Keep one such line and list every profile in use: `COMPOSE_PROFILES=errors,search`.
2. In `env/django.env`, set `ELASTICSEARCH_URL=http://elasticsearch:9200`.
3. Apply, then fill the index without waiting for the minute job:

```sh
docker compose -f compose.yaml up -d --wait          # also recreates api, worker and beat with the new setting
docker compose -f compose.yaml exec api python manage.py rebuild_suggestions
```

Check it: request `https://<domain>/api/store/suggestions?q=<start of a Category name>`. 200 means it works; 503 means off, unreachable or not indexed yet. With a web release that has the panel, typing in the search box shows them too.

**Day to day.** `beat` refreshes the index every minute, so a change shows up in about a minute. To build it afresh (the old one answers until the new one is complete):

```sh
docker compose -f compose.yaml exec api python manage.py rebuild_suggestions
```

If it says a refresh or rebuild is already running, try again in a minute. A release that changes the index format needs no manual step: suggestions answer 503 until the first refresh has built the new index. `api`, `worker` and `beat` must always run the same release, which `scripts/deploy.sh` does.

**Deploys.** `scripts/deploy.sh` waits for the shop first and starts Elasticsearch afterwards. An unhealthy Elasticsearch prints a warning and does not fail or roll back the release. `scripts/alerts-check.sh` does not watch it either, so check it after a deploy or a reboot.

**Check health.**

```sh
docker compose -f compose.yaml ps elasticsearch
docker compose -f compose.yaml logs --tail=50 elasticsearch worker
docker compose -f compose.yaml exec elasticsearch curl -s 'localhost:9200/_cluster/health?pretty'
```

`yellow` is normal on a single node (the replica copies have nowhere to go); `red` is not.

**Disk.** Elasticsearch's default limits are on: from 90% full it tries to move data away, and at 95% it makes the index read-only. The suggestions then go stale and the `worker` log says "Search suggestions were not refreshed". Free disk space; the block lifts by itself.

**Queries are not logged.** Neither Caddy nor gunicorn writes access logs. Keep it so: an access log would record what Shoppers type.

**Disable.**

1. In `env/django.env`, empty `ELASTICSEARCH_URL`.
2. Remove the container while the profile is still known (removing the profile alone leaves it running):

```sh
docker compose -f compose.yaml --profile search rm -sf elasticsearch
```

3. Take `search` out of `COMPOSE_PROFILES` in `.env`, then `docker compose -f compose.yaml up -d --wait`.
4. Optional, to free the disk: `docker volume rm store_elasticsearch_data`.

**Rolling back to a release without Search suggestions.** The refresh schedule is stored in the database, so the old `beat` keeps sending a task the old `worker` does not know, and logs an error every minute. After the rollback, remove it:

```sh
docker compose -f compose.yaml exec api python manage.py shell -c 'from django_celery_beat.models import PeriodicTask; PeriodicTask.objects.filter(name="refresh-search-suggestions").delete()'
```

A later release with suggestions creates it again.

**Upgrading.** Change the image tag in `compose.yaml` and in `scripts/check_search.py`, together with the versions `store-backend` tests against, and read Elasticsearch's upgrade notes. After a major upgrade, if it does not start on the old data, remove the volume and rebuild.

## Home server (non-root user, OpenMediaVault)

For a server where the checkout is not `/home/deploy/store-infra` and the user is not `deploy` (here: user `sekonet`, checkout `~/services/store`, `age` and `rclone` in `~/bin`).

**Schedule with systemd timers, not a user crontab.** OpenMediaVault can keep `/var/spool` and `/var/log` in RAM (the folder2ram plugin), so a crontab created with `crontab -e` can vanish: on this server a crontab installed on 2026-11-10 ran the 03:15 backup on 2026-11-11 and was gone hours later, with no backup or alert job scheduled anywhere. systemd units in `/etc/systemd/system` live on the real disk and survive reboots.

Adapt the shipped units to your user and checkout, put `~/bin` on their `PATH`, and run the backup at local time (the shipped timer says UTC):

```sh
CHECKOUT=/home/sekonet/services/store; RUN_AS=sekonet
cd "$CHECKOUT"
sudo cp backup/systemd/store-alerts.* backup/systemd/store-backup.* /etc/systemd/system/
sudo sed -i "s|/home/deploy/store-infra|$CHECKOUT|g; s|^User=deploy\$|User=$RUN_AS|" /etc/systemd/system/store-alerts.service /etc/systemd/system/store-backup.service
sudo sed -i "/^\[Service\]/a Environment=PATH=/home/$RUN_AS/bin:/usr/local/bin:/usr/bin:/bin" /etc/systemd/system/store-alerts.service /etc/systemd/system/store-backup.service
sudo sed -i 's/ UTC$//' /etc/systemd/system/store-backup.timer
systemd-analyze verify /etc/systemd/system/store-alerts.{service,timer} /etc/systemd/system/store-backup.{service,timer}   # prints nothing when fine
sudo systemctl daemon-reload
sudo systemctl enable --now store-alerts.timer store-backup.timer
systemctl list-timers 'store-*' --no-pager
```

The alerts timer runs once at once and then every 15 minutes; the backup runs at 03:15 local time plus up to 10 minutes of random delay. Run `date` to check the server's timezone.

**Check that the schedules are alive** (do this after the first night and after any reboot):

```sh
systemctl list-timers 'store-*' --no-pager            # both timers listed with a next run
journalctl -u store-alerts.service -n 15 --no-pager   # "stack check 1/3: healthy", no ALERT lines
ls -la --time-style=long-iso .backup/last-success-*   # written last night
ls -la --time-style=long-iso .alerts/outbox-failed    # rewritten every 15 minutes while api is healthy
```

`.alerts/outbox-failed` is the quickest tell: if its time is older than about 20 minutes while the stack is up, nothing is running the alert check. The heartbeat (`HEARTBEAT_URL`) also catches this: the dead-man's switch alerts when the pings stop.

**Stop and start the alert schedule** (for the heartbeat test or maintenance): `sudo systemctl stop store-alerts.timer`, and `sudo systemctl start store-alerts.timer` afterwards. Forgetting the second command silences every internal alert.

**If you have to use cron** (`backup/crontab.example`), check `crontab -l` after every reboot, and prefer one that is stored on disk.

## Behind an existing Caddy

Use this when the host already runs a reverse proxy container on 80/443 (a home server, say) and the shop shares it. Skip `scripts/server-baseline.sh` there; it rewrites SSH and firewall settings meant for a dedicated VPS.

The store's Caddy joins the proxy's Docker network instead of publishing ports, so the proxy reaches it by name and nothing new listens on the host. In `.env` on the server:

```
SITE_ADDRESS=:80
PROXY_NETWORK=caddy-net                     # the proxy container's network (docker network ls)
COMPOSE_FILE=compose.yaml:compose.proxy.yaml   # so plain `docker compose` matches the scripts
```

`scripts/deploy.sh`, `backup.sh` and `alerts-check.sh` add `compose.proxy.yaml` by themselves when `PROXY_NETWORK` is set. This stack's Caddy serves plain HTTP; the proxy owns the certificate. Add a block to the proxy's Caddyfile and reload it (`docker exec <proxy> caddy reload --config /etc/caddy/Caddyfile`):

```
auraagiyim.com {
	encode zstd gzip
	reverse_proxy store-caddy:80
}
```

The store's Caddy is reachable on that network as `store-caddy` (an alias, because a proxy's own service is usually called `caddy` too). Set the public address in `env/web.env` and `env/django.env` (see "Public domain"). The store's Caddyfile trusts `X-Forwarded-*` from private addresses, so the real client address and `https` scheme reach the app. `scripts/check-ports.sh` does not apply here; `docker compose ps` should show no published ports.

## Server baseline

Provision a VPS (2 vCPU, 8 GB, 40 GB SSD, EU region; see "Server layout") with Debian 12/13 or Ubuntu 24.04 and add your SSH public key at creation. Then:

1. As root: `git clone` this repo, then `DEPLOY_USER=deploy scripts/server-baseline.sh`. Keep the root session open.
2. In a new terminal, confirm `ssh deploy@<server>` works. Only then close the root session.
3. As `deploy`: clone the repo, `cp .env.example .env`, set `SITE_ADDRESS`, run `scripts/init-env.sh`, fill the env files, then `scripts/deploy.sh <latest release>`, which writes `API_IMAGE` and `WEB_IMAGE` itself. Before the first Release, set the owner part of those two, `docker login ghcr.io` if needed, and run `scripts/deploy.sh <tag>`.

The script sets: SSH keys only (no passwords, no root login, 3 tries), ufw allowing 22, 80, 443 (and 443/udp for HTTP/3), unattended security updates, fail2ban on sshd (4 failures in 10 minutes, 1 hour ban), Docker Engine. It is safe to re-run. Docker-published ports bypass ufw, so the guard is that only `caddy` publishes ports (`scripts/check.sh` asserts it).

**Verify from another machine:** `scripts/check-ports.sh <domain>` scans (all ports with `nmap` if installed) and fails on anything but 22, 80 and 443. Paste the output into the launch checklist.

## Troubleshooting

- Maintenance page showing: `web` is down or unhealthy. `docker compose ps`, then `docker compose logs web`.
- Photo shows "isleniyor" for long: the `worker` makes the WebP derivatives; check `docker compose logs worker`. Caddy sends the one-year `immutable` header only for files that exist, so a not-yet-made derivative is not cached as a 404.
- Media returns 404: the `media` volume is shared by `api` (read-write) and `caddy` (read-only); check the file exists under `/srv/media` in the `caddy` container.
- `password authentication failed` from `api`, `worker` or `beat`: Postgres reads `POSTGRES_USER`/`POSTGRES_PASSWORD` only when it first creates the `postgres_data` volume. Changing `env/postgres.env` afterwards (or switching between the placeholder override and the real images) leaves the old credentials in the volume.
  - Local or dev: `docker compose down -v` deletes the volume (and all its data), then `up` again.
  - Production: never `down -v`. Change the password inside Postgres instead (`docker compose exec postgres psql -U <user> -c "ALTER USER <user> PASSWORD '<new>'"`), then update `env/postgres.env` and restart the backend services.
- `/health` returns 503: Postgres or Redis is unreachable; the JSON body says which (`"postgres": "down"`).
