# store-infra

Compose stack, Caddy config, env templates and runbook for the Auraa Giyim store. The apps live in `store-backend` and `store-frontend`.

| Service | Role | Network |
| --- | --- | --- |
| `caddy` | only public service: TLS, `/media/*` from a shared volume, maintenance page | edge |
| `web` | TanStack Start server (storefront and `/admin`), proxies `/api/**` to `api` | edge, app |
| `api` | Django + gunicorn on :5000 | app, data |
| `worker`, `beat` | Celery, same image as `api` | app, data |
| `postgres`, `redis` | data stores, not reachable from the host | data (internal) |
| `elasticsearch` | optional (profile `search`): Search suggestions and extra search result matches | data (internal) |

## Local

```sh
docker compose up                 # placeholder app images; Caddy on http://localhost:8080
docker compose stop web           # http://localhost:8080 now serves the 503 maintenance page
```

The bare command also loads `compose.override.yaml`, which swaps the apps for a placeholder image and Caddy to plain HTTP. Production never loads it.

## Local with the real apps

Builds from `../store-backend` and `../../Web/store-frontend` (change `BACKEND_DIR` / `FRONTEND_DIR` in `.env` if yours differ):

```sh
scripts/init-env.sh               # creates env/*.env (mode 600); fill in the blanks
docker compose -f compose.yaml -f compose.dev.yaml up --build
docker compose -f compose.yaml -f compose.dev.yaml exec api python manage.py migrate   # first start, and after pulling new migrations
```

The api's `/start` does not migrate (only `scripts/deploy.sh` does), so a fresh database stays empty until you run `migrate`; until then `beat` crash-loops and the API returns 500s. Postgres only reads `POSTGRES_PASSWORD` when it first creates the volume: if you regenerate `env/postgres.env` afterwards, the services fail with "password authentication failed", so reset the dev database with `docker compose -f compose.yaml -f compose.dev.yaml down -v` (this deletes its data).

Search suggestions are off by default. To try them, add `COMPOSE_PROFILES=search` to `.env`, set `ELASTICSEARCH_URL=http://elasticsearch:9200` in `env/django.env` and run `up` again (see the runbook, "Search suggestions").

Emails go to Mailpit at http://localhost:8025. The dev overlay sets `DJANGO_DEV_STACK=True`, `OWNER_MFA_REQUIRED=False` and `EMAIL_USE_TLS=False`; production refuses to start with either of the last two unless `DJANGO_DEV_STACK=True` is set, so never copy them into a server's `env/django.env`. `assign_owner` makes your account an Owner (`docker compose ... exec api python manage.py assign_owner you@example.com`).

## Production

```sh
cp .env.example .env              # SITE_ADDRESS, API_IMAGE, WEB_IMAGE
scripts/init-env.sh
docker compose -f compose.yaml up -d
```

## Deploy

`scripts/deploy.sh <release>` checks out that Release's server files, pulls its images, migrates and restarts (until the first Release exists, it takes image tags); `scripts/deploy.sh --rollback` returns to the previous images. `scripts/server-baseline.sh` hardens a new VPS and `scripts/check-ports.sh <host>` verifies only 22, 80 and 443 are open. See `docs/runbook.md`.

## Releases

A Release is one numbered version of the whole app (ADR 0004): a `vX.Y.Z` tag here whose commit holds `release.env`, naming the API and web images. Make one with Actions, **Release**, **Run workflow** on `main`:

- Give the bump and the new images as `sha-<commit>`, the tags `publish.yml` pushes on a merge to `main`. A blank image keeps the last Release's (not when this run withdraws that Release: give both); the first Release needs both, and its number is one minor above the apps' highest `vX.Y.Z` tag.
- Name any earlier Release this one withdraws, tick **cannot be rolled back** if it cannot, and list manual steps and new env values separated by `|`.
- **Dry run** runs e2e and shows the number, release file and notes in the run's summary, and tags nothing.

The workflow tags only after e2e passes on the two images, using the compose files and tests of the `main` commit being released, then creates the GitHub release. The tagged commit is on no branch. If creating the GitHub release fails after the tag was pushed, create it by hand (`gh release create vX.Y.Z --verify-tag`); running the workflow again makes the next number.

Until the first Release is made, the apps are released and deployed as in the runbook.

## Launch tasks

`scripts/launch-303-wizard.sh [before|golive]` walks the Owner through the SEO and Merchant Center launch tasks of store-infra#303: the server env and DNS, the Dashboard content, then, once the domain is live, the live feed and sitemap checks, Search Console and Merchant Center. It asks for no secrets and keeps only non-secret answers in `~/.local/state/store-infra-launch-303.state`. Menu names in Google's pages and in the Dashboard are written from memory and may differ a little.

## Backups

`scripts/backup.sh` writes encrypted nightly backups of Postgres and the media volume to an off-site rclone remote; `scripts/backup-check.sh` alerts when none succeeded in 26 hours; `scripts/restore.sh` rebuilds a scratch stack from them for the monthly drill. Setup, key handling and the drill log are in `docs/runbook.md`.

## Monitoring

Backend errors go to Sentry (scrubbed), logs are JSON with rotation, `scripts/alerts-check.sh` (timer, every 15 minutes) pushes disk, failed-email and backup-age alerts through ntfy, and an external service watches the storefront and `/api/health`. Setup and acceptance checks: `docs/runbook.md`.

## Checks

`scripts/check.sh` runs the deploy-script, backup/restore, stack-status, e2e image-check and release-planning tests (no running stack), validates both Compose configurations, asserts only `caddy` publishes ports, checks that `elasticsearch` is optional, internal and nothing depends on it, checks that `compose.images.yaml` changes only the app images and their build instructions, and validates the Caddyfile (the last step needs a Docker daemon).

## End-to-end smoke tests

Playwright tests in `e2e/` run against the real stack (both app images built from the sibling checkouts, or [two published images](#against-two-published-images)). The CI job `.github/workflows/e2e.yml` runs on pull requests: it builds the images, runs `up --wait`, asserts every service is up (with the `search` profile on, so `elasticsearch` must be healthy), runs the tests, asserts again, and dumps logs plus the Playwright report on failure.

Locally, with the dev stack already up (`docker compose -f compose.yaml -f compose.dev.yaml up -d --wait`):

```sh
scripts/assert-stack-up.sh        # fails if any service is down or unhealthy
cd e2e && pnpm install && pnpm exec playwright install chromium
pnpm test                         # E2E_BASE_URL defaults to http://localhost:8080
```

`e2e/tests/checkout.spec.ts` is the guest cash-on-delivery journey: it seeds a product and a Staff user through the api container's Django shell (`e2e/support/seed.ts`), browses, fills the basket, places the order and finds it in the Dashboard. The full page load of `/sepet` after adding to the basket checks that the Start server forwards the guest's session cookie to Django (the SSR cookie hop); if that breaks the basket is empty and the test fails. It also sets the shop-wide COD and shipping fees, so use a throwaway stack; it leaves its seeded product and Staff user behind (names are unique per run).

`e2e/tests/admin-product.spec.ts` checks the product editor tabs (Staff do not see cost price, unsaved edits survive tab switches and save in one request, the old photos URL lands on the Fotoğraflar tab).

`e2e/tests/admin-settings.spec.ts` checks the tabbed Settings form (one PATCH for edits in two tabs; an invalid field in a hidden tab marks it and blocks the save). It also covers the Owner's several bank accounts (store-infra#146): add, reorder and delete accounts, an IBAN typed with spaces is stored clean, a wrong IBAN names its row and blocks the save, and there is no home banner tab (the home page's images are managed in the Vitrin) and no free-shipping threshold field (only the "Yedek kargo ücreti" fallback fee). The spec restores the shop's bank accounts in `afterAll`. Specs log in once and reuse the session (`e2e/support/auth.ts`) because the login endpoint allows 10 a minute per IP.

`e2e/tests/admin-shell.spec.ts` logs in as a seeded Staff user (`seedStaff`, which leaves shop settings alone) and checks the Dashboard shell: grouped sidebar, Owner-only items hidden, collapse persisted across a reload, keyboard use, breadcrumbs, user menu, sign-out and the phone menu.

`e2e/tests/campaign-flow.spec.ts` runs a Campaign from the Dashboard to the order: a 20% Campaign is created on the seeded Category (by Staff with `manage_campaigns` granted, standing in for the Owner, who needs TOTP), the listing and product page show the Campaign price, the struck Shelf price and the badge, a guest checkout charges the Campaign price (a second order with a Voucher on top), the Order screen shows the Campaign, and deactivating it restores the Shelf price. `e2e/tests/campaign-staff.spec.ts` checks plain Staff have no Campaign menu entry, are redirected from the screen and get 403 from the API.

`e2e/tests/similar-products.spec.ts` seeds one Category (the current Product, one of its Brand, two others, a sold-out and a draft Product) and checks the "Benzer ürünler" rail: the same Brand ranks first, the page's own Product, the sold-out and the draft one are left out, the rail sits below the tabs, its links are in the server's HTML, a card's Variant picker shows no such block, and a Product with nothing similar has no block. `e2e/tests/recently-viewed.spec.ts` checks "Son baktıklarınız": no rail without history, three viewed Products most recent first above "Yeni gelenler" on the homepage, the product page's rail leaving out its own Product and sitting below "Benzer ürünler", "Temizle", sign-out clearing the list, and a sold-out Product dropping out. Each test starts in a fresh browser context, since the list lives in the browser.

`e2e/tests/stock-alerts.spec.ts` runs Stock alerts end to end on one Product with a sold-out Size (M) and an in-stock one (L): with the Store setting off there is no "Haber ver"; a Staff user holding `manage_settings` (standing in for the Owner, who needs TOTP) turns it on in the Settings tab "Stok bildirimi"; the unticked consent box blocks the form; two guests subscribe and confirm from the Mailpit link (`e2e/support/mail.ts`, `E2E_MAILPIT_URL`, default http://localhost:8025); the stock grid shows "2 bekliyor"; one guest's reject link (signed, so the test builds it as the link in an earlier alert would be) takes it to 1; a Staff restock in the grid sends one alert to the guest still waiting and none to the other, and the count clears. A card's Variant picker offers "Haber ver" on the sold-out Size too. The Staff session runs in its own browser context so the guests are not signed-in Shoppers (a signed-in Shopper gets no email field). The spec turns the shop-wide setting off again afterwards.

`e2e/tests/admin-reports.spec.ts` checks Raporlar as a real Owner (the dev stack has `OWNER_MFA_REQUIRED=False`, so no TOTP). `seedReportsShop` places a known set of orders through the storefront API (COD and bank transfer, one cancelled, one with a Voucher, one delivered with part of it returned and received) and backdates them into a random 7-day window of its own in 2000 to 2019, so other specs' orders and earlier runs never fall in it and the figures are exact; the screen opens on that custom range. The spec checks the Sales cards (4 orders, 8 items, ₺1.180,00, the fees apart, read from the fee rows saved with each order), the Products ranking, the Returns rate (40% of 5 shipped units, "Beden uymadı") and the Voucher row, that a Staff user has no menu entry, is redirected and gets 403 from the API, and that the Sales CSV has the expected rows and an "Dışa aktarım" entry appears in the Audit log. Like the checkout spec it changes the shop-wide cash-on-delivery fee, so use a throwaway stack.

`e2e/tests/storefront-product-page.spec.ts` covers the product page and the listing card: a one-size product adds with one click, a multi-size one asks for a size, the thumbnail column (desktop and phone), the tabs (the reviews are one of them, and the rating line under the title opens it), a colour switch (`seedColourProduct`: photos, sizes and stock label follow the colour, a size the new colour lacks is dropped, a sold-out size turns the button into "Tükendi") and the card's bag button: a Single-Variant Product is added at once; a multi-size one opens the Variant picker (selecting a Size adds nothing, the chosen quantity is added, a refused add keeps it open); on a phone it is a bottom sheet where a sold-out Size can be selected; and a Product that fails to load shows a toast and can be retried.

`e2e/tests/storefront-card-height.spec.ts` checks that Product cards side by side are equally tall, on the listing grid and the homepage rails, on desktop and phone: it seeds one Product with Colour swatches and one without.

`e2e/tests/admin-import-description.spec.ts` runs the catalogue import as a real Owner on a file that changes only a Product's Description (store-infra#100): the first file creates the Product, the second previews as "1 değişen ürün" with every variant unchanged and can be confirmed (the preview saves nothing; the Description is read back from the database), the same file again is blocked as "değişecek bir şey yok", and an empty Description cell never clears the stored one.

`e2e/tests/admin-description-roles.spec.ts` covers the Description editor by role (store-infra#101): a real Owner writes a Description with an uploaded image and it shows on the Storefront; a user holding only `view_products` and `manage_products` (built with `seedUserWith`, since the Staff group includes `manage_product_photos`) can write and save the text but has no "Görsel yükle" button, and the upload endpoint answers them 403 while the same call as Staff answers 201, so the 403 is the permission and not a missing CSRF token.

`e2e/tests/admin-approvals-pages-banners.spec.ts` covers the approval rule on Campaign pages and Banners (store-infra#121), with a Staff user and a real Owner: a Staff page or announcement Banner is off the Storefront (404 / no bar) until the Owner approves it from `/admin/approvals`; a Staff edit of a live item shows as a pending change and the Storefront keeps the live text until it is approved, with the changed field marked in the Owner's diff; a rejected first submission returns to Draft with "Reddedildi: <reason>" for Staff. The Banner uses the announcement slot because it needs no image. A rejected edit of a live Campaign page leaves it published with no pending change, shows Staff "Reddedildi: <reason>" (store-infra#125) and keeps the live text on the Storefront. The spec deletes what it created in `afterAll` so no announcement stays live.

`e2e/tests/static-page-url-contact.spec.ts` covers a Required Static page's address and the Contact service (store-infra#122), with a real Owner and a Staff user: the Owner changes the Privacy notice's address, the old `/yasal/<slug>` answers 301 to the new `/<url>` (not followed, so the status is asserted), and the Footer menu link now leads there; the spec puts the address back in `afterAll`. A Shopper sends the form at `/iletisim` and gets the acknowledgement mail; Staff find the thread by a word of the message with the inbox search, save a draft and submit it (no "Onayla ve gönder" for Staff, no reply mail yet); the Owner finds it with the "Onay bekleyen yanıt" filter, edits and sends it, and the reply mail in Mailpit carries the Owner's text, not the draft. The Dashboard's "Eski adresler" list shows the earlier address after the change (store-infra#126). The contact rate limit (5 an hour per IP) is cleared in `beforeAll`.

`e2e/tests/static-pages.spec.ts` covers Static pages on the Storefront (store-infra#214). It gives the four Required pages that checkout and stock alerts link to new URLs, and restores them afterwards, so a hardcoded address fails. It checks that a page opens at `/<url>`, that earlier URLs and `/yasal/...` answer 301, that unknown addresses answer 404, that the Storefront's own routes are not read as page URLs, that the links follow the current URLs, and that after a page is republished during checkout the Shopper accepts again and the order goes through.

`e2e/tests/static-pages-journey.spec.ts` covers the Static pages feature end to end (store-infra#218): Staff draft and submit a page, the Owner approves it in the approval queue, it opens at `/<url>`, the Owner links it from the Header menu (target type "Sayfa") and its URL is in `/sitemap.xml`. A second test is the guard: the Owner tries every top-level route of the apps (`/sepet`, `/odeme`, `/admin`, `/api`, `/yasal` and the rest) as a page address and is refused each time. A new top-level route goes in that list and in the backend's `RESERVED_SLUGS`. The page and its menu item are removed afterwards.

`e2e/tests/seo-crawler.spec.ts` covers what a crawler receives (store-infra#302). It seeds a published shoe with numbered sizes 38 and 40 at different prices, takes the size-40 `<g:link>` from `/feeds/google.xml` and opens it twice: fetched without JavaScript, the server HTML shows size 40's price (not size 38's), and in the browser size 40 is the picked size. A second test checks that every `link`, `image_link` and `additional_image_link` in the feed and every `<loc>` in `/sitemap.xml` starts with the stack's configured `STOREFRONT_URL` and that none holds the backend default `localhost:3000`. The Product is removed afterwards. The stack's web image must be built from frontend `dev` with store-infra#289 in it, or the first test fails on the price.

`e2e/tests/admin-home-widgets.spec.ts` covers the configurable Ana sayfa (store-infra#136, #142), with a real Owner and a Staff user: the Owner starts with the Owner-only Widgets (Onay bekleyenler, Onay bekleyen yanıtlar, Satış özeti) and Staff do not, nor does Staff's "Düzenle" list offer them; a person turns a Widget off and moves another down, the layout survives a reload (it is stored on the server) and "Varsayılana dön" restores the role's default; a Staff announcement Banner waits in the Owner's Approvals Widget, "Onayla" opens a confirmation that says it will be published (cancelling publishes nothing), and approving it drops the Widget's count and publishes the Banner (read back from the database, because the announcement bar shows only one message and another live announcement would hide it). The Widget shows only the 5 oldest waiting items, so run it on a stack without a long approval backlog. It deletes its Banner in `afterAll`.

`e2e/tests/admin-campaigns-store-wide-basket.spec.ts` covers whole-store Campaigns and Basket Campaigns (store-infra#148), as Staff with `manage_campaigns` standing in for the Owner: a Campaign with the "Tüm mağaza" switch needs no target (the form refuses without it) and prices the seeded product; a Basket Campaign (minimum 100, 10 ₺ off) shows its rule as the Shopper will read it while it is typed, refuses an amount as large as the minimum, and then shows as a discount line in the basket, at checkout, on the confirmation and on the Dashboard order, with a Voucher taking 10% of what is left (9 ₺, not 10 ₺); a basket below the minimum gets nothing; switching the Campaign to free shipping makes the Kargo line "Ücretsiz" and the order says why; a discount Basket Campaign beside the free-shipping one applies with it (both listed in the basket with the amount left after them, then the Voucher's 10% of that, and both on the order); an Order-used Campaign cannot be deleted but can be closed. `afterAll` switches every Campaign it created off, since an active one would change every other spec's prices.

`e2e/tests/storefront-infinite-scroll.spec.ts` seeds a 30-product category and checks the listing: scrolling loads the second page and ends with a message, the load-more control is a `rel="next"` link, a deep `?page=2` opens page 2 alone with a `rel="prev"` link back to page 1 (store-infra#297), sorting resets the page, and Back from a product returns to the loaded list.

`e2e/tests/admin-size-guide.spec.ts` covers the Size guide and the Fit note from the Dashboard to the Storefront: a class guide and a Fit note written by Staff show as the "Beden tablosu" link, the note and the dialog (the note is in the page HTML, the guide text is not); a Product's own guide replaces the class guide and removing it restores it; a One-size Product shows no link. It seeds Product classes of its own, so no other spec's product gets a guide.

The Voucher specs (`e2e/tests/vouchers-*.spec.ts`) cover the whole feature against the real stack. An Owner needs TOTP, so a Staff user with `manage_vouchers` (and `record_refunds` for refunds) granted directly stands in for the Owner; Staff without it are checked as Staff. `vouchers-dashboard` is the Owner journey (create in the Dashboard, a Guest uses it, the order and list show it, Staff have no Voucher area but see it on an order); `vouchers-checkout` is a signed-in Customer; `vouchers-checkout-page` applies a code on the checkout page itself (the field sits inside the checkout form: no reload, no order placed by Enter); `vouchers-limits` covers expiry, minimum, cap, once per Customer (account and Guest email) and a code another Shopper used up after it was applied; `vouchers-lifecycle` cancels an order as Staff and as the Shopper and checks the use comes back; `vouchers-returns` returns one of two items bought with a Voucher and checks the refund is offered at what the Shopper paid, net of it. The checkout is limited to 10 placements per 10 minutes per address, which one suite run exceeds, so these specs call `resetCheckoutRateLimit()` first; use a throwaway stack. `vouchers-pagination` seeds 12 Vouchers and checks the list is paged newest first (page in the URL, kept on reload, status filter back to page 1).

`e2e/tests/admin-homepage-preview.spec.ts` covers the Vitrin preview (store-infra#161), with a real Owner and a Shopper: `/?preview=layout` shows the Owner the Storefront with the "Önizleme" banner, a link back to the Vitrin screen and `noindex`, and the plain `/` has no banner; "Önizle" on the Vitrin screen opens the preview in a new tab; a Shopper asking for the same address gets the live page with no banner (a 401 on the preview call must not break the server render), the admin preview endpoint answers 401/403, and `/api/store/homepage?preview=1` equals the plain one. It shows the saved layout until the pending layout of #160 joins it. It changes nothing on the stack.

`e2e/tests/admin-home-slots-retired.spec.ts` checks that the home Banner Slots are gone (store-infra#174, #176), with a real Owner and a Staff user: the new-Banner form offers only "Duyuru çubuğu" and "Kategori sayfası üstü" and starts on the latter, an old `?slot=home_hero` link just shows the list, and a Slayt section offers no Banner source. For both users the menu has no Banner'lar item, the two Banner lists are tabs under Vitrin next to "Düzen", and on them the menu and the breadcrumbs point at Vitrin. It changes no shop content.

`e2e/tests/storefront-search-suggestions.spec.ts` covers Search suggestions (store-infra#189) against the real Elasticsearch: `seedSearchShop` makes one item of each type with a picture, the spec rebuilds the index (`e2e/support/search.ts`, which retries while the minute job holds the lock) and checks the five groups in order with their pictures loaded and each row opening its page (a Brand opens the results filtered to it), that words typed without Turkish letters find a name with them, that Enter opens `/ara` with the box prefilled (also after a reload), that a misspelled word also finds its Product on `/ara`, and that an archived Product stops being suggested after a rebuild. Last it stops the `elasticsearch` service: the request answers 503, no panel shows, Enter still opens results with the Product; then it starts the service again (also in `afterAll`; a run killed midway leaves it stopped). It needs the `search` profile and `ELASTICSEARCH_URL`, as `scripts/ci-env.sh` writes them, and fails without them.

To reuse the harness for a new test, add a spec under `e2e/tests/`. `e2e/support/stack.ts` has helpers for running commands in service containers (`execInService`) and for reading endpoints Caddy does not publish (`getFromApiContainer`).

CI notes: `scripts/ci-env.sh` writes throwaway env files with random secrets and switches Search suggestions on. The workflow checks out `store-backend` and `store-frontend` from the same owner; for private repos add a `CHECKOUT_TOKEN` secret with read access.

### Against two published images

Tests chosen images instead of the checkouts; nothing is built. The e2e workflow does the same when it is given `api_image` and `web_image` (Run workflow, or called by another workflow). Both are full references with a pinned tag.

```sh
scripts/ci-env.sh                 # throwaway env files. It OVERWRITES .env and env/*.env: use a fresh clone
export API_IMAGE=ghcr.io/serkanbulutgenc/store-backend:sha-<commit>
export WEB_IMAGE=ghcr.io/serkanbulutgenc/store-frontend:sha-<commit>
export E2E_COMPOSE_FILES=compose.yaml,compose.dev.yaml,compose.images.yaml
export COMPOSE_FILE=${E2E_COMPOSE_FILES//,/:}
export COMPOSE_PROJECT_NAME=store-e2e   # keeps its data apart from the dev stack's
scripts/e2e-images.sh "$API_IMAGE" "$WEB_IMAGE"
docker compose up -d --wait postgres redis
docker compose run --rm --no-deps api python manage.py migrate --noinput
docker compose up -d --wait
scripts/assert-stack-up.sh elasticsearch
(cd e2e && pnpm install && pnpm exec playwright install chromium && pnpm test)
docker compose down -v
```

The stack uses ports 8080 and 8025, so stop the dev stack first. The tests are those of your checkout: use the commit that matches the images.
