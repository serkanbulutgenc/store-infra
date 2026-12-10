# What Turkish shipping services such as Geliver and Shipink offer

Research for [#322](https://github.com/serkanbulutgenc/store-infra/issues/322), part of the map [#311](https://github.com/serkanbulutgenc/store-infra/issues/311).
Read on 2026-12-10 from each service's own documentation, help pages, website and SDKs. No account was opened and no API was called, so every behaviour below is what the service says, not what was observed.
Prices are as shown on that date and change often. "Not found" means not found in the pages listed under [Sources](#sources), not that the feature does not exist.

Covered in depth: **Geliver**, **Shipink**, **Basit Kargo**, **Kargonomi**, **Navlungo Domestic**. Briefly: **KargoSeç**.
Not examined: ShipEntegra, Kargo TR, Kolay Gönderi, and carriers' own APIs.

## Findings that matter most for the design

1. **Cash on delivery (COD) separates the services most.** Basit Kargo offers it on several carriers, cash or card; Geliver only through PTT, cash only; Shipink only on the store's own carrier contract; Navlungo only after support enables it; Kargonomi says it exists but its API documents no field for it.
2. **A price for an address and a package is not always a plain lookup.** Basit Kargo and Shipink quote without creating anything. Geliver and Kargonomi quote against a draft shipment. Navlungo documents no quote endpoint.
3. **No quote is binding.** Basit Kargo says there is no quote ID or price lock; Geliver and Shipink bill measured size differences afterwards.
4. **None of them needs the store to have its own carrier contract** (COD on Shipink is the exception): each sells shipping on its own contracts, and most also accept the store's.
5. **No pickup-request endpoint was found in any of them.**

## Geliver

Docs: <https://docs.geliver.io> (full text at [llms-full.txt](https://docs.geliver.io/llms-full.txt)). SDKs for Go, Node, Python, C#, PHP and Java under [github.com/geliverapp](https://github.com/geliverapp).

- **Auth.** Bearer token made in the panel, shown once, optionally limited to IP addresses ([help](https://geliver.io/help/api-token-nasil-olusturulur)). The docs say platforms creating shipments for their customers usually work with each customer's own token, and can check it with the organization endpoint ([docs](https://docs.geliver.io/docs/organization/get_organization)).
- **Quotes.** The price list takes only package size and weight, no destination, and shows Geliver's own contract prices ([docs](https://docs.geliver.io/docs/prices/list_prices)). Offers for a real address come from creating a shipment with the recipient and package, then reading its offers until `percentageCompleted` is 100 ([docs](https://docs.geliver.io/docs/shipments_and_transaction/create_shipment/create_shipment_two_step)). Unaccepted shipments are cancelled automatically after 21 days ([help](https://geliver.io/help/gonderi-nasil-iptal-edilir)).
- **Labels.** Accept an offer, or buy in one step by service code; the response carries `labelURL` (PDF) and an HTML label ([docs](https://docs.geliver.io/docs/shipments_and_transaction/create_shipment)). One package per label ([geliver.io](https://geliver.io)). Cancelling before handover returns the fee to the balance; unused codes cancel after 7 days ([help](https://geliver.io/help/gonderi-nasil-iptal-edilir)).
- **Pickup.** No API. HepsiJET, Kolay Gelsin and Paket Taxi collect automatically; for Yurtiçi, Aras, Sürat and PTT the store phones the branch, and PTT collects only from 10 shipments a day ([help](https://geliver.io/help/adresten-alim-nasil-talep-edilir)).
- **Tracking and webhooks.** Status and sub-status codes ([docs](https://docs.geliver.io/docs/shipments_and_transaction/tracking_status_codes)). Webhooks registered by API: `TRACK_UPDATED`, `TRANSACTION_CREATED`, `TRANSACTION_UPDATED` ([docs](https://docs.geliver.io/docs/webhooks/create_webhook)). 15-second timeout with queued retries ([help](https://geliver.io/help/webhook-kurma)). The [Python SDK README](https://github.com/geliverapp/geliver-python) documents an HMAC-SHA256 signature with a one-time secret, timestamp and delivery ID; the docs site does not mention it.
- **Returns.** `isReturn: true` reverses a new shipment, or a return is made from a delivered one ([docs](https://docs.geliver.io/docs/shipments_and_transaction/return_shipment)). The store always pays. Return-code links for customers exist in the panel. HepsiJET does not collect returns from the customer's address ([help](https://geliver.io/help/iade-gonderisi-nedir-nasil-olusturulur)).
- **COD** ([help](https://geliver.io/help/kapida-odemeli-gonderim), [API](https://docs.geliver.io/docs/shipments_and_transaction/create_shipment/create_shipment_payment_on_delivery)). PTT only (`PTT_KAPIDA_ODEME`), cash only, company accounts only, and the store needs a PTT postal cheque account. PTT pays the money straight into that account the day after delivery, less a transfer fee. PTT's collection fee: 7.25 TL up to 500 TL, 9 up to 1,000, 12 up to 2,000, 14.75 above.
- **Carriers.** Geliver contract: Aras, hepsiJET, PTT, Sürat, Kolay Gelsin, Yurtiçi; DHL eCommerce on the store's own contract ([geliver.io](https://geliver.io)); Paket Taxi (and, in the price list example, Sendeo) also appears among the [service codes](https://docs.geliver.io/docs/shipments_and_transaction/provider_service_codes). Own contracts can be added by API or panel ([docs](https://docs.geliver.io/docs/providers/create_provider_account)).
- **Signup** ([help](https://geliver.io/help/uyelik-nasil-olusturulur)). Free. Individual (proof of residence) or company (tax certificate), plus a wet-signed agreement. The type cannot be changed later.
- **Price.** From 90.25 TL plus taxes per shipment ([geliver.io](https://geliver.io)); prepaid balance needed to buy a label. Added later: measured desi difference, heavy-parcel and handling fees, a 2.35% universal postal service fee, and a return fee when delivery fails (50% of the shipping price, PTT 30%, which PTT asks for in cash) ([extra fees](https://geliver.io/help/fiyat-farki-ve-ek-ucretler), [carrier rules](https://geliver.io/help/tasiyicilarda-ortak-kurallar)).
- **Test.** `test: true` on a live account, free, no account approval needed; each read of a test shipment advances its status ([docs](https://docs.geliver.io/docs/home)).

## Shipink

Docs: <https://docs.shipink.io> ([llms-full.txt](https://docs.shipink.io/llms-full.txt), [OpenAPI](https://docs.shipink.io/openapi.yaml)).

- **Auth.** `POST /token` with the account's **email and password**, returning a one-hour access token and a refresh token. No static API key is documented.
- **Quotes.** `POST /rates` with warehouse, recipient and packages (`X-User` header required); returns price excluding VAT, the amount that would be charged, and delivery time ([OpenAPI](https://docs.shipink.io/openapi.yaml)). Can be filtered to COD-capable services. A ready-made live checkout rate exists only for Shopify, WooCommerce and Wix stores ([docs](https://docs.shipink.io/panel/sales-channels/features/live-rates)).
- **Labels.** `POST /orders`, then `POST /shipments`; PDF, PNG and ZPL links. The call waits for the carrier up to 45 seconds. `card_id` (a saved card) is required on Shipink's own contracts ([OpenAPI](https://docs.shipink.io/openapi.yaml)).
- **Pickup.** No API. Parcels go to a branch; above 10 a day a regular pickup can be arranged with the branch, and a first Aras shipment from a new warehouse can only be made the next day ([docs](https://docs.shipink.io/panel/carriers/shipink/aras)).
- **Tracking and webhooks.** `GET /trackings/{number}`; statuses pending, in-transit, in-delivery, delayed, delivered, undelivered, returned, canceled, unknown. Webhooks are **set in the panel**, need the Pro plan, cover four events (handed to carrier, out for delivery, delivered, waiting at branch) and are HMAC-SHA256 signed if a secret is entered ([docs](https://docs.shipink.io/panel/settings/notifications/webhook)).
- **Returns.** `direction: "incoming"` on a shipment; a return code unused for 7 days is cancelled and refunded ([OpenAPI](https://docs.shipink.io/openapi.yaml)). Customer-initiated return requests from the tracking page are a Pro feature ([pricing](https://shipink.io/pricing/)).
- **COD.** API types `CODCash` and `CODCredit` with an amount. Shipink's partner carrier services **do not support COD**; it needs the store's own carrier contract ([docs](https://docs.shipink.io/panel/sales-channels/features/live-rates)). How the money is paid out is not described.
- **Carriers.** Own-contract connections include Aras, Yurtiçi, PTT, Sürat, DHL eCommerce, HepsiJet, Kolay Gelsin, Sendeo, UPS, Horoz and others ([docs index](https://docs.shipink.io/llms.txt)). Shipink-contract carriers: the docs list **Aras, HepsiJet, Kolay Gelsin** ([docs](https://docs.shipink.io/panel/carriers/shipink/note)); the website lists those plus Yurtiçi, PTT and Sürat ([agreements](https://shipink.io/carrier-agreements/)).
- **Signup.** Free; the site says Shipink contracts need no paperwork ([agreements](https://shipink.io/carrier-agreements/)).
- **Price** ([pricing](https://shipink.io/pricing/)). Shipink service fee per label, on top of shipping; shipping from 79 TL plus VAT. Desi difference, return-to-sender, heavy-load and mobile-delivery fees are charged later ([billing](https://docs.shipink.io/panel/billings/how-it-works)).

  | Plan | Fee per label | Monthly labels | Own carrier contract | API | Webhooks |
  | --- | --- | --- | --- | --- | --- |
  | Free | 0 | 50 | no | no | no |
  | Basic | 3 TL | 1,000 | yes | yes | no |
  | Pro | 5 TL | 10,000 | yes | yes | yes |
  | Max | 9 TL | unlimited | yes | yes | yes |

- **Test.** Separate environment (`api.dev.shipink.io`, own signup, test cards) ([docs](https://docs.shipink.io/api)).

## Basit Kargo

Docs: <https://basitkargo.com/api> (one page; every API fact below is from it unless linked otherwise).

- **Auth.** Bearer token from account settings. 600 requests a minute. `Idempotency-Key` on order and label creation.
- **Quotes.** `POST /v2/quotes` takes sender, recipient city and district, packages (cm, kg) and optional COD, creates nothing, and returns per carrier the total including VAT, estimated days, COD limits and the reason a carrier cannot take it. `GET /v2/tariffs` returns the full per-desi tables (same-city and intercity) with an ETag, meant for computing prices locally. There is no quote ID or price lock.
- **Labels.** Create the order, then the code, or both at once; carrier can be named or `ECONOMIC` / `FAST`. SVG, PNG and PDF labels. Cancelling before handover refunds the balance. There is also an address check endpoint for checkout.
- **Pickup.** No request endpoint; the price list shows a pickup address for carriers that collect.
- **Tracking and webhooks.** Two webhooks (status change; every movement), **configured in the panel**. No signature or retry rule is documented.
- **Returns.** `GET /v2/order/return/barcode/{barcode}` makes a return code for a delivered order. A failed delivery is charged half the outgoing price, one third for PTT ([blog](https://basitkargo.com/blog/kargo-geri-donerse-ne-odenir)).
- **COD.** Cash or card, per carrier: PTT and Sürat take both, Aras both when "card" is chosen, HepsiJet cash only; API examples show limits such as 7,000 TL (Aras) and 5,000 TL (PTT). Collection status and release date are on every order. Payout: into the Basit Kargo balance one day after delivery, withdrawable to an IBAN free of charge; PTT collections go to the store's PTT postal cheque account instead; on the store's own contract the carrier pays directly ([blog](https://basitkargo.com/blog/kapida-odemeli-kargo-nasil-gonderilir)). The [terms of use](https://basitkargo.com/register) promise only transfer "after reconciliation", with no number of days.
- **Carriers.** Aras, Yurtiçi, Sürat, PTT, HepsiJET, Kolay Gelsin, DHL eCommerce (code `MNG`; in the API list but not on the home page) and a regional one, Birgünde. Own contracts as `SELF_` codes (PTT, DHL, Yurtiçi, Aras, Sürat).
- **Signup.** Tax certificate or small-trader tax exemption certificate; free, no commitment ([basitkargo.com](https://basitkargo.com/)). The account must be approved before orders; `GET /firm/status` reports the stage.
- **Price** ([basitkargo.com](https://basitkargo.com/)). No membership fee or commission; shipping from a prepaid balance. Listed VAT included: 0 to 4 desi 107.91 TL, 5 desi 161.08 TL.
- **Test.** No sandbox or test flag found.

## Kargonomi

Docs: [API page](https://www.kargonomi.com.tr/help/api-dokumantasyonu/kargonomi-api/) (updated 2026-08-18). Base `https://app.kargonomi.com.tr/api/v1`.

- **Auth.** Bearer token. Where it is created is not said on that page.
- **Quotes.** Create a draft shipment (`POST /shipments`: recipient province and district IDs, packages by **desi**), then `GET /shipment-price-comparison/{id}`; prices come excluding VAT, with "out of service area" per carrier.
- **Labels.** `POST /confirm-shipping-price` picks the carrier (`-1` for the cheapest); label as PDF only. Cancellation is a request applied within 36 hours.
- **Pickup, returns.** No endpoint found for either. The [FAQ](https://www.kargonomi.com.tr/sikca-sorulan-sorular/) describes making returns in the panel.
- **Tracking and webhooks.** Registered by API; one event, `shipment.updated`; `X-Webhook-Signature` HMAC-SHA256; five retries from 60 to 1,200 seconds.
- **COD.** The [FAQ](https://www.kargonomi.com.tr/sikca-sorulan-sorular/) says it exists, but the API page has no COD field. Carriers, limits and payout were **not verified**. (Its "karşı ödemeli", the recipient paying the shipping, is a different thing and is said to be still in development.)
- **Carriers.** The pages disagree: the [home page](https://www.kargonomi.com.tr/) lists Kolay Gelsin, Sürat, Yurtiçi, Aras, HepsiJet, PTT, UPS and others; the FAQ names Aras, HepsiJet, Sürat, PTT and Sendeo.
- **Signup and price.** Registration at app.kargonomi.com.tr; required documents not found. From 55 TL; above 50 desi on request ([home page](https://www.kargonomi.com.tr/)). Prepaid balance or saved payment method ([terms](https://www.kargonomi.com.tr/kullanici-sozlesmesi/)).
- **Test.** No sandbox found.

## Navlungo Domestic

Docs: <https://domestic-docs.navlungo.com> (v2.1).

- **Auth.** `POST auth/api` with API username and password; token valid 8 hours ([docs](https://domestic-docs.navlungo.com/v2-1/create-token)).
- **Quotes.** **No quote or price endpoint** in the documented list. A calculated price appears on shipment responses, after creation. Public prices come through a [quote form](https://navlungo.com/domestic).
- **Labels.** `post/create` with carrier ID, desi, package count and a saved sender address ([docs](https://domestic-docs.navlungo.com/v2-1/posts/create-post)); labels as PDF (its `zpl` option also returns a PDF) ([docs](https://domestic-docs.navlungo.com/v2-1/barcode/get-barcode)); cancel while still preparing or awaiting pickup ([docs](https://domestic-docs.navlungo.com/v2-1/posts/cancel-post)).
- **Returns.** `post/return` collects from the customer's address; COD is not allowed on it ([docs](https://domestic-docs.navlungo.com/v2-1/posts/return-post), [errors](https://domestic-docs.navlungo.com/error-codes)).
- **Pickup.** No separate endpoint; the marketing site says parcels can be collected from the door.
- **Tracking and webhooks.** Status codes and webhook action names are listed ([docs](https://domestic-docs.navlungo.com/v2-1/posts/check-post)). How to register a webhook, its payload and any signature are **not documented** on the visible pages (a panel "notification URL" is mentioned only inside HTML comments).
- **COD** ([docs](https://domestic-docs.navlungo.com/v2-1/posts/create-post)). Cash up to 7,000 TL or card up to 29,999 TL; the account must have COD enabled by customer service and the carrier must support it. Payout not documented.
- **Carriers.** Sürat, HepsiJet, HepsiJet XL, Kolay Gelsin, Aras, PTT, Yurtiçi and local ones; each carries a `cod` flag ([docs](https://domestic-docs.navlungo.com/v2-1/carriers/list-carriers)). Own contracts can be added ([docs](https://domestic-docs.navlungo.com/v2-1/carriers/my-carriers)).
- **Signup and price.** Company registration; API credentials from the panel. Tailored price on request, one monthly invoice ([navlungo.com](https://navlungo.com/domestic)); the API refuses a label when the wallet balance is short ([errors](https://domestic-docs.navlungo.com/error-codes)).
- **Test.** Separate environment (`domestic-api-qa.navlungo.com`, signup at domestic-qa.navlungo.com) ([docs](https://domestic-docs.navlungo.com/)).

## KargoSeç (brief)

[API docs](https://kargosec.com/api-docs): `X-Api-Key`, 60 requests a minute by default, price comparison between districts (`POST /prices/compare`), create-and-label in one call, idempotency, cancel with refund, HMAC-SHA256 signed webhooks, HepsiJet, UPS, Yurtiçi, Kolay Gelsin, Sürat and PTT integrated. No COD field and no test environment were found.

## Comparison

| | Geliver | Shipink | Basit Kargo | Kargonomi | Navlungo |
| --- | --- | --- | --- | --- | --- |
| Public API docs | yes + SDKs | yes + OpenAPI | yes | yes, one page | yes |
| Credential | panel token | email + password | panel token | token | username + password |
| Quote by destination | needs draft shipment | yes | yes | needs draft shipment | not found |
| Label by API | yes | yes | yes | yes (PDF) | yes |
| Pickup request by API | no | no | no | no | no |
| Webhook | by API, signed (SDK) | panel, Pro, signed | panel, no signature documented | by API, signed | setup undocumented |
| Return by API | yes | yes | yes | not found | yes |
| COD | PTT, cash only | own contract only | yes, cash and card | claimed, not in API | on request |
| COD payout | PTT cheque account, next day | not described | balance, next day (PTT: cheque account) | not found | not found |
| Own carrier contract needed | no (optional) | no, except for COD | no (optional) | no | no (optional) |
| Test path | `test` flag | separate environment | none found | none found | separate environment |
| Cost besides shipping | none stated | 3 to 9 TL a label with API | none | none stated | on request |

## What this means for the design

Consequences to weigh, not decisions.

- **COD narrows the choice.** The store offers COD today. A service-neutral design has to let a connected service say whether it takes COD, in cash or by card, up to what amount, for this address and package.
- **Checkout pricing has no common shape.** A live quote (Basit Kargo, Shipink), a draft shipment per checkout (Geliver, Kargonomi) and no quote at all (Navlungo) are all in play. A cached tariff table (Basit Kargo offers one) or the store's own table would be the common fallback, and any checkout call needs one for outages.
- **The charged price can differ from the quoted one** (measured desi, return to sender, surcharges). Who absorbs that is a store rule.
- **Products need weight and package dimensions** so desi can be computed. For goods of any kind, per-carrier desi caps, heavy-parcel surcharges and multi-parcel orders matter.
- **Handover stays partly manual.** Without a pickup API, the Owner drops parcels at a branch or phones it, unless a mobile carrier collects.
- **Money is needed in advance.** A prepaid balance or card must cover each label, so label creation can fail and the Owner needs to see why.
- **Credentials differ.** Static tokens or username and password with expiring tokens: the setup wizard would have to hold either, per installation, as secrets.
- **Status updates cannot rely on one mechanism.** Some webhooks can be registered by the app, others need the Owner to paste a URL into a panel, some are unsigned or plan-gated; polling is the common denominator.
- **Addresses need official province and district names.** Basit Kargo validates them, Geliver takes plate codes, Kargonomi its own IDs.
- **VAT differs.** Some prices include it (Basit Kargo), others do not (Shipink rates, Kargonomi).
- **Testing.** End-to-end tests have a test path with Geliver, Shipink and Navlungo; the others would need a stand-in.

## Still to verify

- Behaviour with real accounts: quote speed, whether Geliver or Kargonomi draft shipments are acceptable at checkout volume, Shipink's account approval in practice.
- Written COD payout terms from each service; Kargonomi's COD in the API; Shipink's payout on own contracts.
- Whether a Turkish store may route COD money through a platform balance was not researched.
- Navlungo and Kargonomi prices and signup documents.

## Sources

All read on 2026-12-10.

- Geliver: [docs full text](https://docs.geliver.io/llms-full.txt), [site](https://geliver.io), [help centre](https://geliver.io/help), [Python SDK](https://github.com/geliverapp/geliver-python)
- Shipink: [docs full text](https://docs.shipink.io/llms-full.txt), [OpenAPI](https://docs.shipink.io/openapi.yaml), [pricing](https://shipink.io/pricing/), [carrier agreements](https://shipink.io/carrier-agreements/)
- Basit Kargo: [API](https://basitkargo.com/api), [site](https://basitkargo.com/), [terms](https://basitkargo.com/register), [COD](https://basitkargo.com/blog/kapida-odemeli-kargo-nasil-gonderilir), [returned parcels](https://basitkargo.com/blog/kargo-geri-donerse-ne-odenir)
- Kargonomi: [API](https://www.kargonomi.com.tr/help/api-dokumantasyonu/kargonomi-api/), [site](https://www.kargonomi.com.tr/), [FAQ](https://www.kargonomi.com.tr/sikca-sorulan-sorular/), [terms](https://www.kargonomi.com.tr/kullanici-sozlesmesi/)
- Navlungo: [API docs](https://domestic-docs.navlungo.com/), [domestic page](https://navlungo.com/domestic)
- KargoSeç: [API docs](https://kargosec.com/api-docs)
