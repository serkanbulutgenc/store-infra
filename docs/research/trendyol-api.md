# What Trendyol requires of products, variants and credentials

Research for [#312](https://github.com/serkanbulutgenc/store-infra/issues/312), part of the map [#311](https://github.com/serkanbulutgenc/store-infra/issues/311).
Read on 2026-12-10 from Trendyol's developer portal (<https://developers.trendyol.com>, page index in [llms.txt](https://developers.trendyol.com/llms.txt)).
Product API **v2** only: v1 was announced as supported until 15 September 2026 ([changelog](https://developers.trendyol.com/changelog/changelog), 21.07.2026).
The pages are in Turkish; the wording here is a translation. The portal changes often, so re-check before building.

Marketplace connections are not being built. This note says what the variant and integration design should leave room for.

## Findings that matter most for the design

1. **Every variant needs a barcode, and it cannot change after approval.** Required, at most 40 characters, the only special characters allowed are `.`, `-` and `_`. Stock, price and orders are all keyed by it. Today `VariantProfile.barcode` is optional (Own brand needs none) and allows 64 characters.
2. **A category allows one "varianter" attribute and possibly several "slicers".** Zero to three Owner-named options do not map freely onto this.
3. **Much of what Trendyol asks for is not a variant option.** Each leaf category has its own attribute list, mostly with values from Trendyol's fixed lists.
4. **Country of origin is announced as a required field from 16 December 2026.** The store has no such field.

## 1. Product and variant model

A seller sends a flat list of items to [createProducts](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-yaratma-v2) (`POST /integration/product/sellers/{sellerId}/v2/products`, up to 1,000 items). One item is one sellable variant. Products then go through Trendyol's approval; pending or rejected ones are not on sale.

| Field | Required | Limit and meaning |
| --- | --- | --- |
| `barcode` | yes | 40; `.` `-` `_` only; inner spaces are removed on import |
| `productMainId` | yes | 40; the seller's code that groups variants ("Model Code" in the seller panel) |
| `title` | yes | 100 |
| `description` | yes | HTML, 30,000 |
| `brandId`, `categoryId` | yes | Trendyol's IDs; the category must be a leaf |
| `quantity` | yes | stock |
| `listPrice`, `salePrice` | yes | list price may not be below sale price |
| `vatRate` | yes | KDV, e.g. 0, 1, 10, 20 |
| `images` | yes | `https` URLs, at most 8 per barcode, 1200x1800 at 96 dpi |
| `attributes` | yes | see section 2; a colour value is at most 50 characters |
| `stockCode` | see "Contradictions" | 100; the seller's own stock code |
| `dimensionalWeight` | see "Contradictions" | desi |
| `origin` | see section 2 | 2-letter code from [Trendyol's list](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-men%C5%9Fei-de%C4%9Ferleri) |
| `deliveryOption.deliveryDuration` | no | 0 = ships today, 1 = by tomorrow |
| `shipmentAddressId`, `returningAddressId`, `lotNumber`, `cargoProviders` | no | |

Source: [Ürün Yaratma v2](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-yaratma-v2) (updated 2026-09-18).

### Grouping

- Variants share one `productMainId`; their items differ only in attributes ([same page](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-yaratma-v2)), each with its own barcode and stock code ([FAQ](https://developers.trendyol.com/docs/5-s%C4%B1k%C3%A7a-sorulan-sorular)).
- Each category attribute carries two flags ([same page](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-yaratma-v2)):
  - `slicer`: each value opens a separate **content** (its own product card). Usually colour; internal storage in electronics. A category can have more than one.
  - `varianter`: values stay on one card as choices (usually size). **Only one per category.**
- So the stored shape is three levels: `productMainId`, then `contentId` (title, description, images, attributes), then variants (barcode, `variantId`, stock, price, stock code, KDV, origin). The [approved-product filter](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-filtreleme-onayl%C4%B1-%C3%BCr%C3%BCn-v2) (updated 2026-11-26) returns this shape.

### What cannot change after approval

`barcode`, `productMainId`, `brandId`, `categoryId` and the values of slicer and varianter attributes ([update approved product](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-g%C3%BCncelleme-onayl%C4%B1-%C3%BCr%C3%BCn-v2), updated 2026-10-12). The same page says:

- Content (title, description, images, attributes) is updated by `contentId`. Changing any attribute means sending all of them.
- Variant data (stock code, KDV, origin, desi, addresses) is updated by `barcode`, and delivery data has its own call.
- Sending a field as `null` erases it.

Before approval, an [update](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-g%C3%BCncelleme-onays%C4%B1z-%C3%BCr%C3%BCn-v2) must resend every field required at creation.

## 2. Categories, attributes, brands

| What | Call (under `/integration/product`) | Source |
| --- | --- | --- |
| Category tree | `GET /product-categories` | [page](https://developers.trendyol.com/docs/trendyol-kategori-listesi-getcategorytree-1) |
| Attributes of a leaf category | `GET /categories/{categoryId}/attributes` | [page](https://developers.trendyol.com/docs/kategori-%C3%B6zellik-listesi-v2) |
| Allowed values (paged, up to 1,000) | `GET /categories/{categoryId}/attributes/{attributeId}/values` | [page](https://developers.trendyol.com/docs/kategori-%C3%B6zellik-de%C4%9Ferleri-listesi-v2) |
| Brands, search by name | `GET /brands`, `GET /brands/by-name?name=` | [page](https://developers.trendyol.com/docs/trendyol-marka-listesi-getbrands-1) |
| Create a missing brand (name and 1 to 3 images) | `POST /sellers/{sellerId}/brands` | [page](https://developers.trendyol.com/docs/marka-yaratma-servisi) |

- Each attribute has `required`, `varianter`, `slicer`, `allowCustom` (free text instead of a value ID) and `allowMultipleAttributeValues`.
- Trendyol advises refreshing the tree and attributes weekly, and says to use the latest tree before each operation. Flags and lists change, so a mapping needs re-checking, not one-time setup.
- In the documented example (a Muay Thai helmet) the required ones are Beden (varianter), Renk (slicer, free text) and Web Color (neither); Yaş Grubu and Cinsiyet are optional there ([page](https://developers.trendyol.com/docs/kategori-%C3%B6zellik-listesi-v2)).
- Product-safety information has its own attribute IDs: 1198 manufacturer, 1216 importer or authorised representative, 1116 usage instructions and warnings, 1210 CE mark ([changelog](https://developers.trendyol.com/changelog/changelog), 28.03.2025). Which categories require them was not verified.
- **Origin** ([changelog](https://developers.trendyol.com/changelog/changelog), 30.11.2026): `origin` becomes required on 16 December 2026; sending it as an attribute becomes optional and will later be removed. An earlier deadline (23 October) was postponed, so this one may move too.

## 3. Stock, price and orders

### Writes are asynchronous

Product, stock and price writes return a `batchRequestId`, not a result. Read the per-item outcome from [getBatchRequestResult](https://developers.trendyol.com/docs/toplu-i%CC%87%C5%9Flem-kontrol%C3%BC-getbatchrequestresult-1) **within 4 hours** (updated 2026-08-14). For stock and price there is no batch status; check each item.

### Stock and price

[updatePriceAndInventory](https://developers.trendyol.com/docs/stok-ve-fiyat-g%C3%BCncelleme-updatepriceandinventory-1) (`POST /integration/inventory/sellers/{sellerId}/products/price-and-inventory`):

- Keyed by barcode, up to 1,000 items; stock and price can be sent separately. For approved products.
- `quantity` is sellable stock; at most 20,000 per product.
- An identical request within 15 minutes is refused, so send only changes.
- At most 30 price updates per barcode per minute ([service limits](https://developers.trendyol.com/docs/1-servis-limitleri), which also gives per-minute limits by listing tier).

### Orders

- Trendyol packs paid orders into **shipment packages**. Fetch with [getShipmentPackages](https://developers.trendyol.com/docs/sipari%C5%9F-paketlerini-%C3%A7ekme-getshipmentpackages) (one month back) or the cursor-based stream. Order lines carry `barcode`, `stockCode`, quantity, KDV rate, commission and discounts ([model](https://developers.trendyol.com/docs/webhook-model)).
- The seller reports `Picking`, then optionally `Invoiced`, ships with the package's tracking number, and can report that an item cannot be supplied. Cancelling part of a package or splitting it creates a **new `shipmentPackageId`** and tracking number ([order flow](https://developers.trendyol.com/docs/sipari%C5%9F-s%C3%BCreci-ak%C4%B1%C5%9F%C4%B1)).
- [Webhooks](https://developers.trendyol.com/docs/webhook-model) (updated 2026-12-02): at-least-once, so the receiver must be idempotent; up to 15 per seller; authenticated with Basic auth or `x-api-key`; failures retried every 5 minutes and the webhook eventually deactivated; the URL must not contain "Trendyol", "Dolap" or "Localhost". Trendyol still advises polling as well.
- Invoices can be sent as a [link](https://developers.trendyol.com/docs/fatura-linki-g%C3%B6nderme-sendinvoicelink). A link must stay reachable for 10 years.
- Returns are a separate claims flow: fetch, then approve or reject ([flow](https://developers.trendyol.com/docs/i%CC%87ade-s%C3%BCreci-ak%C4%B1%C5%9F%C4%B1)).

## 4. Credentials and onboarding

Per seller, so per installation ([authorization](https://developers.trendyol.com/docs/2-authorization), updated 2026-04-27):

- Seller ID, API key and API secret, sent as HTTP Basic auth. They are in the seller panel under account information, integration details, visible only to the master (admin) user.
- A `User-Agent` header is mandatory (403 without it): `{sellerId} - SelfIntegration` for the seller's own software, or `{sellerId} - {integrator name}`.
- Production (`apigw.trendyol.com`) and stage (`stageapigw.trendyol.com`) have different credentials. Stage also needs the caller's IPv4 address whitelisted; production does not ([environments](https://developers.trendyol.com/docs/3-canl%C4%B1-test-ortam-bilgileri)). There are at most 7 whitelist entries and they expire ([whitelist service](https://developers.trendyol.com/docs/test-ortam-ip-whitelist-y%C3%B6netimi)). A stage account is requested through Trendyol's call centre or seller support.
- The developer pages read here describe no separate API application or approval step for self-integration; that none exists is not confirmed.

Becoming a seller (**secondary**: read only as search-engine excerpts of Trendyol's seller academy, whose pages did not render when fetched): a registered company (sole proprietorship, limited, joint stock or other) able to invoice; TCKN or VKN; a KEP address; a MERSIS number except for sole proprietors; an IBAN in the company's name; acceptance of the e-commerce intermediary agreement; checked against Revenue Administration records. See [requirements](https://akademi.trendyol.com/satici-bilgi-merkezi/detay/trendyol-saticisi-olmak-icin-gerekenler) and [application steps](https://akademi.trendyol.com/satici-bilgi-merkezi/detay/14).

## 5. What the design should leave room for

These are conclusions drawn from the findings above, not statements by Trendyol.

- **A permanent marketplace barcode on every Variant**, at most 40 characters from letters, digits, `.` `-` `_`: the real barcode, or one generated for Own brand. Keeping SKUs inside the same rule makes them usable as a fallback. Treat it like the feed ID of ADR 0016.
- **A stable group code per Product** (`productMainId`, at most 40).
- **Options mapped per marketplace category, not assumed.** The photo-changing option fits a slicer, one other fits the varianter. A third has a place only if the category has a second matching slicer; otherwise it needs another grouping (separate `productMainId`s) or a combined free-text value where allowed. The store model need not limit options to what Trendyol allows, but the integration must be able to say "this Product cannot be listed like this".
- **Stable identities for options and values**, so each can be mapped to a Trendyol `attributeId` and value ID, or sent as text. Locking a class's options once it has Products suits Trendyol's own freeze on variant values.
- **Per-Product attribute values beyond the options**, keyed by marketplace attribute, plus a leaf category (per class with a per-Product override), a Trendyol brand ID per Brand, and a rule for Products without a Brand.
- **Country of origin** as a Product field. KDV rate and desi already exist.
- **Listing text and images in marketplace form:** a title of at most 100, Markdown rendered to HTML, public `https` images at 1200x1800 (accepted file formats were not verified).
- **A marketplace price** that can differ from the shop price, with a list price not below it.
- **An outbox with batch tracking**, retries and rate limiting; an idempotent order intake that accepts package IDs being replaced; orders that record their sales channel.
- **Per-installation secrets** (seller ID, key, secret, environment), entered by the Owner.

## Contradictions in Trendyol's own documents

Not resolved here; test on stage when building.

| Subject | One source | Other source |
| --- | --- | --- |
| `stockCode`, `dimensionalWeight` | optional ([guide](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-yaratma-v2)) | required ([OpenAPI reference](https://developers.trendyol.com/reference/createproducts)) |
| Attribute value fields | `attributeValueId`, `customAttributeValue` (guide samples; its prose says `attributeValueIds`) | `attributeValueIds` (array), `attributeValue` ([reference](https://developers.trendyol.com/reference/createproducts)) |
| Partial update of approved variants | supported ([guide](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-g%C3%BCncelleme-onayl%C4%B1-%C3%BCr%C3%BCn-v2)) | not supported ([reference](https://developers.trendyol.com/reference/updatevariantbulk)) |
| `origin` | optional ([create page](https://developers.trendyol.com/docs/%C3%BCr%C3%BCn-yaratma-v2)) | required from 16.12.2026; the same notice also says to send it "under custom value" ([changelog](https://developers.trendyol.com/changelog/changelog)) |
| Order fetch rate limit | 1,000 per minute ([order page](https://developers.trendyol.com/docs/sipari%C5%9F-paketlerini-%C3%A7ekme-getshipmentpackages)) | 30 to 100 per minute by tier ([limits](https://developers.trendyol.com/docs/1-servis-limitleri)) |

## Not verified

- Real category trees, attribute sets and flags for any kind of goods: the calls need seller credentials. So how often a category lacks a varianter or slicer matching a given option is unknown.
- Anything behind the seller panel login (`partner.trendyol.com`): commissions, contract terms, approval criteria, category or brand permissions and documents, listing limits for a new seller.
- Seller onboarding from a page read in full (see section 4).
- No call was made to any Trendyol API.
