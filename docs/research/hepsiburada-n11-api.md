# What Hepsiburada and n11 require of products, variants and credentials

Research for issue #313 (part of #311). Researched 2026-12-10. Marketplace connections are not being built now; this only says what the variant and integration design must leave room for.

## How far to trust each part

| Tag | Meaning |
| --- | --- |
| **[N]** | n11's own developer pages, read directly. |
| **[HB-def]** | Hepsiburada's own API definitions, read through a **third-party copy**. developers.hepsiburada.com answered 403 to direct fetches. The community project [zanaat-dev/lonca](https://github.com/zanaat-dev/lonca/tree/beb25120c1b175ac7fb1377cc1514191d3a662a7/specs/hepsiburada) republishes the portal's definitions, which it says are unchanged apart from structure (captured 2026-05-31, [provenance](https://github.com/zanaat-dev/lonca/blob/beb25120c1b175ac7fb1377cc1514191d3a662a7/specs/hepsiburada/README.md)). Not checked against the live portal. |
| **[snippet]** | Search-engine excerpt of an official page that could not be opened. |
| **[unofficial]** | Third-party text. |

## Short answer

- Both marketplaces take one item per sellable variant. Items are tied into one product page by a grouping string the seller chooses: n11 `productMainId`, Hepsiburada `VaryantGroupID`.
- **The marketplace's leaf category, not the seller, decides which attributes can vary**, which are mandatory, and often which values are allowed. A store's own option names and values need a mapping layer.
- After a product is listed, changing its basic or variant attributes is restricted (n11) or reviewed (Hepsiburada).
- Credentials are per seller account on both. Both also need data that is neither product nor credential, such as n11's shipping template name.

## 1. Product and variant model

| | n11 | Hepsiburada |
| --- | --- | --- |
| Unit sent | one entry in `skus[]` | one object in a JSON file |
| Seller's variant key | `stockCode` (unique, max 255) | `merchantSku` |
| Grouping key | `productMainId` (required) | `VaryantGroupID` (`variantGroupId` in responses) |
| Marketplace's own id | `n11ProductId`; `catalogId` for catalogue entries | `hbSku`, used by later updates |
| Variant axes | category attributes flagged `isVariant` / `isSlicer` | the category's `variantAttributes` list |
| Category | `categoryId` on every item, leaf only | `categoryId` on every item, leaf and available |
| Price and stock | sent at creation, then updated by `stockCode` | in the creation sample; then a separate listing service |
| Calls | asynchronous, task id, 1,000 SKUs per request | asynchronous, `trackingId`, multipart file upload |

### n11

- Create: `POST https://api.n11.com/ms/product/tasks/product-create` [N] ([Ürün Yükleme](https://developer.n11.com/documentation/n11-marketplace-entegrasyonu/urun-yukleme/)).
- Items with the same `productMainId` whose attributes are `variant=true` or `slicer=true` appear as options on one page. The `productMainId` note also says to give every colour and size of a product the same value, so that colours are gathered on one page and sizes open as variants [N]. The docs say nothing more precise about what `slicer` does.
- Each variant repeats the whole product: title, description, category, images, all attributes, price, VAT rate [N].
- If `barcode` matches an n11 catalogue barcode, the item is opened as "awaiting seller approval" regardless of its attributes. A second, shorter "fast listing" form creates an offer from `barcode` or `catalogId` with no attributes or images [N] ([Katalog Servisi ve Hızlı Ürün Yükleme](https://developer.n11.com/documentation/n11-marketplace-entegrasyonu/hizli-urun-yukleme/)).

### Hepsiburada

- Create: `POST https://mpop-sit.hepsiburada.com/product/api/products/import` (sandbox host), a JSON file sent as `multipart/form-data` [HB-def] ([mpop-catalog.json](https://github.com/zanaat-dev/lonca/blob/beb25120c1b175ac7fb1377cc1514191d3a662a7/specs/hepsiburada/mpop-catalog.json)).
- The sample item is `categoryId`, `merchant` and a flat `attributes` object holding `merchantSku`, `VaryantGroupID`, `Barcode`, `UrunAdi`, `UrunAciklamasi`, `Marka`, `GarantiSuresi` (warranty months), `kg`, `tax_vat_rate`, `price` (comma decimal), `stock`, `Image1` to `Image10`, `Video1`, and category-specific keys such as `renk_variant_property` and `ebatlar_variant_property` [HB-def]. The schema describes only the file, so **which of these are mandatory could not be verified**.
- Items sharing a `VaryantGroupID` are shown as variants; a product without variants can be given a unique value [snippet] ([HepsiExpress, a Hepsiburada-branded copy of the page](https://developers.hepsiexpress.com/?docs=dokuman/entegrasyon/urun-bilgisi-gonderme), whose certificate had expired).
- Product states: `WAITING`, `IN_EXTERNAL_PROGRESS`, `PRE_MATCHED`, `MATCHED`, `REJECTED`, `MATCHED_WITH_STAGED`, `MISSING_INFO`, `CREATED`, `BLOCKED`. A pre-match to an existing catalogue product has approve and reject calls [HB-def].
- Fast listing (`/api/products/fastlisting`) adds an offer for a product already in the catalogue with a global barcode. It requires only `merchant`, `merchantSku` and `productName` [HB-def].
- Price and stock are afterwards managed through listing endpoints keyed by `hepsiburadaSku` / `merchantSku` [unofficial] ([lonca guide](https://github.com/zanaat-dev/lonca/blob/beb25120c1b175ac7fb1377cc1514191d3a662a7/docs/src/content/docs/guides/hepsiburada.md); no listing definition is in the copy).

## 2. Categories and required attributes

Neither marketplace has one list of required attributes. Both are read per leaf category at run time.

**n11** [N] ([tree](https://developer.n11.com/documentation/n11-marketplace-entegrasyonu/kategori-agaci-listeleme/), [attributes](https://developer.n11.com/documentation/n11-marketplace-entegrasyonu/kategori-ozellikleri-listeleme/))

- `GET https://api.n11.com/cdn/categories`, then `GET https://api.n11.com/cdn/category/{categoryId}/attribute`. API keys have been required since 2025-08-15 ([changelog](https://developer.n11.com/documentation/changelog/)).
- Per attribute: `attributeId`, `attributeName`, `isMandatory`, `isVariant`, `isSlicer`, `isCustomValue`, `isN11Grouping` (unexplained), `attributeOrder`, `attributeValues[{id, value}]`.
- `isCustomValue=false` means a listed `valueId` must be sent. `true` allows free text.
- Brand (`Marka`) is itself an attribute. In the "Makyaj Çantası" example it is mandatory, and `Renk` is mandatory, variant and slicer.

**Hepsiburada** [HB-def]

- `GET /product/api/categories/get-all-categories`, `.../categories/{categoryId}/attributes`, `.../categories/{categoryId}/attribute/{attributeId}/values`.
- The attributes response has three lists: `baseAttributes`, `attributes`, `variantAttributes`. Each entry has `id`, `name`, `mandatory`, `type`, `multiValue`. Values can be fetched for `type` = `enum`.

**Fields needed on every item, beyond category attributes**

- n11, all required [N]: `integrator`, `title`, `description` (HTML), `categoryId`, `currencyType`, `productMainId`, `preparingDay`, `shipmentTemplate`, `stockCode`, `quantity`, `images` (HTTPS URLs with `order`, max 10 MB each), `attributes`, `salePrice`, `listPrice`, `vatRate` (0, 1, 10 or 20). Optional: `barcode` (only national barcodes are saved), `catalogId`, `maxPurchaseQuantity`.
- n11 titles of 15 to 65 characters appeared only in a search excerpt of the [Mağaza Destek](https://magazadestek.n11.com) help centre, not on the developer page. Unverified.
- Hepsiburada: see the sample above; required flags unverified.
- n11 also defines product-safety attributes (registered trade name, contact address, e-mail, country of origin, safety images and documents, instructions, CE mark, warnings, ingredients) and food attributes (nutrition values, use-by and best-before dates), sent as attributes [N] ([Ürün Bilgisi Güncelleme](https://developer.n11.com/documentation/n11-marketplace-entegrasyonu/urun-bilgisi-guncelleme/)). Which categories require them is not stated.

## 3. What can change after listing

- **n11** [N]: the update call takes `status` (Active/Suspended), `preparingDay`, `shipmentTemplate`, `productMainId`, `maxPurchaseQuantity`, `description`, `vatRate` and product-safety attributes. The page says basic attributes (brand, colour, size and so on) can only be changed by n11. Title, images and category are not among the parameters. Price and stock have their [own call](https://developer.n11.com/documentation/n11-marketplace-entegrasyonu/urun-fiyat-stok-guncelleme/): both prices together, two decimals with a dot.
- **Hepsiburada** [HB-def] ([mpop-product-updates.json](https://github.com/zanaat-dev/lonca/blob/beb25120c1b175ac7fb1377cc1514191d3a662a7/specs/hepsiburada/mpop-product-updates.json)): a separate update service keyed by `hbSku` takes name, description, images, video and attributes, including `renk_variant_property`. Results come back per field, and per attribute (`MANDATORY`, `OPTIONAL`, `VARIANT_TYPE`), as `APPROVED`, `REJECTED`, `IN_PROGRESS` or `PARTIAL_APPROVED`.

## 4. Credentials and onboarding

### API credentials

**n11**

- `appKey` and `appSecret` sent as request headers [N]. The category endpoint pages mention only `appKey`; the changelog says key and secret.
- A constant `integrator` name in each write request [N].
- `shipmentTemplate` names created in the seller panel under Hesabım > Teslimat Bilgilerim [N].
- Keys are created in the seller office under Hesabım > API Hesapları, once the store's documents have been processed [snippet] ([help page](https://magazadestek.n11.com/satis-surecleri/api-hesaplarina-nereden-ulasilir-2285), [FAQ](https://magazadestek.n11.com/sss/621)). The pages may be several years old.
- No test environment is mentioned in the pages read.

**Hepsiburada**

- HTTP Basic auth, a `merchantId` (GUID) and a `User-Agent` header [HB-def]. The definitions list `User-Agent` as optional. The product update service is defined as Bearer (JWT); how to obtain the token was not found.
- A secret key ("servis anahtarı") is created per integrator in the seller panel under Entegrasyon > Entegratör Bilgileri [snippet] ([help page](https://developers.hepsiburada.com/hepsiburada/docs/entegrat%C3%B6re-servis-anahtar%C4%B1-eklemeg%C3%B6r%C3%BCnt%C3%BCleme)).
- Username and password come from the panel's integration settings; `User-Agent` is the integrator's name and requests without it are rejected [unofficial] ([lonca README](https://github.com/zanaat-dev/lonca/blob/beb25120c1b175ac7fb1377cc1514191d3a662a7/sdks/hepsiburada/README.md)). Sources differ on whether the Basic pair is username/password or merchantId/secret key. Check in a real panel.
- Sandbox hosts end in `-sit` [HB-def]. Production is the same without the suffix [unofficial].

### Seller account (the Owner's job, before any API call)

- **n11** [snippet] ([Mağaza Üyelik Süreci](https://magazadestek.n11.com/satis-surecleri/magaza-uyelik-sureci-44)): sole traders upload a tax certificate (or tax exemption certificate), signature circular or declaration, ID card front and the signed seller agreement. Capital companies add the trade registry gazette and a recent activity certificate (or KDV accrual slip). KEP verification is mentioned, and the agreement's annex lists MERSİS and KEP.
- **Hepsiburada** [snippet] ([ürünlerimi nasıl satabilirim](https://www.hepsiburada.com/urunlerimi-nasil-satabilirim), [online satış](https://www.hepsiburada.com/nasil-online-satis-yapilir)): the standard application needs no document upload, as company records are fetched automatically; special cases (women entrepreneur, ordinary partnership) upload extra papers. KEP, e-invoice and IBAN requirements could not be verified.

## 5. Differences that matter

| | n11 | Hepsiburada |
| --- | --- | --- |
| Payload | typed fields plus `attributes[]` of ids | one flat object keyed by field names and attribute ids |
| Variant marker | flags on each attribute | separate `variantAttributes` list |
| Auth | key and secret headers | Basic (JWT for updates), `User-Agent` |
| Sandbox | none found | `-sit` hosts |
| Shipping | named template and preparing days per item | `kg` (also used as desi [snippet]) in the sample |
| Warranty | not a top-level field | `GarantiSuresi` |
| Images | list with `order` | `Image1` to `Image10`, plus `Video1` |

## 6. What the design should leave room for

These are inferences from the above, not marketplace rules.

1. **A per-marketplace mapping layer**, stored as data: store Category, Product class or Product to marketplace leaf category; store option or attribute to marketplace attribute id; store value to marketplace value id or text. It is separate for each marketplace.
2. **Category mapping that a Product can override.** One Product class can span several leaf categories (for example split by gender or age).
3. **Fixed values for marketplace attributes the store does not model**, per Product, because a leaf category can demand an attribute that is not one of the Owner's options.
4. **Options will not always line up.** The Owner may name up to three; a leaf category decides how many of its attributes can vary. No maximum was found for either marketplace, and the examples show up to two (Hepsiburada) or colour and size (n11). If an Owner option has no variant attribute to map to, several Variants would look identical there. Unresolved.
5. **Stable keys.** A permanent per-Variant code (the existing SKU fits) for `stockCode` / `merchantSku`, and a permanent per-Product code for the grouping key. Treat them like feed IDs (`store-backend` ADR 0016). Keep a per-marketplace record per Variant for assigned ids (`hbSku`, `n11ProductId`), listing state and rejection reasons.
6. **Renaming a value or option does not flow through.** The store may rename freely, but a listed item's marketplace values may stay as they were.
7. **Optional barcode per Variant** (already present), used by both for catalogue matching, and room for a "matched, awaiting approval" state.
8. **Per-Product data some categories ask for:** brand, VAT rate, desi/weight, warranty months, country of origin and safety information. Use-by dates exist in n11's list although expiry is out of scope in #311, so food-like goods may meet a requirement the store does not model.
9. **Asynchronous sync**: background jobs that submit, poll a task or tracking id and record per-item errors.
10. **Per-installation settings**: n11 key, secret, integrator name, shipment template, preparing days; Hepsiburada merchantId, username, secret, User-Agent, sandbox or production.

## Not verified

- The live Hepsiburada portal, including its "Katalog Önemli Bilgiler" notes: mandatory item fields, image rules, title limits, rate limits for creation, token issue.
- n11 help-centre pages (403), and anything behind either seller login.
- Real category attribute responses from either marketplace: they need seller credentials. So actual requirements for any particular kind of goods are unknown.
- Maximum number of variant attributes or variants per group.
