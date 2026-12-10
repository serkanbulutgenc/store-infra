# Which variant options the Google product feed accepts

Research for [#314](https://github.com/serkanbulutgenc/store-infra/issues/314), part of map
[#311](https://github.com/serkanbulutgenc/store-infra/issues/311). Sources are Google's own help
and developer pages, retrieved 2026-12-10, plus the current code.

## Answer

Zero to three Owner-named options **can be expressed** in the feed. Google has a free
name/value attribute, `variant_option`, so storage capacity, volume or flavour need no Google
attribute of their own. What the freedom does collide with is narrower: Google must be told which
option means colour or size, and the current feed code assumes clothing.

`variant_option` is recent: Google's attribute pages say it was added "as of May 2026"
([colour](https://support.google.com/merchants/answer/6324487)).

## What a feed can express

| Attribute | Value | Limit |
| --- | --- | --- |
| [`color`](https://support.google.com/merchants/answer/6324487) | free text, must be a real colour, not a number; several joined with `/` | 100 characters, 40 per colour |
| [`size`](https://support.google.com/merchants/answer/6324492) | free text; one value only | 100 characters |
| [`material`](https://support.google.com/merchants/answer/6324410) | free text; one value only | 200 characters |
| [`pattern`](https://support.google.com/merchants/answer/6324483) | free text; one value only | 100 characters |
| [`age_group`](https://support.google.com/merchants/answer/7052112) | `newborn`, `infant`, `toddler`, `kids`, `adult` | fixed set |
| [`gender`](https://support.google.com/merchants/answer/6324479) | `male`, `female`, `unisex` | fixed set |
| [`variant_option`](https://support.google.com/merchants/answer/17085214) | repeated `name` + `value`, both free text | 30 pairs, 250 characters each, 5000 in total ([spec](https://support.google.com/merchants/answer/7052112)) |

On `variant_option` ([help page](https://support.google.com/merchants/answer/17085214)):

- Optional, and "can be used in all countries".
- Every variant in a group must carry the **same set of names**, and each variant a **unique
  combination of values**.
- When colour, size, material, pattern, age group or gender is what tells variants apart, send it
  **twice**: in `variant_option` and in its own attribute.
- Page details must match the values sent.
- XML form is nested:

  ```xml
  <g:variant_option><g:name>memory</g:name><g:value>128GB</g:value></g:variant_option>
  ```

Google's phone example puts memory only in `variant_option`, not in `size`
([item_group_id](https://support.google.com/merchants/answer/6324507)). Custom dimensions belong
there, not squeezed into `size`.

## How variants are grouped

- [`item_group_id`](https://support.google.com/merchants/answer/6324507): "Required for free
  listings for product variants". One item per variant, one shared ID per product, 1–50
  characters, never changed or reused. All variants chosen on one landing page share it. Google's
  best practice: do not send it for a product that is not a variant.
- [`item_group_title`](https://support.google.com/merchants/answer/17085146): optional, all
  countries. Same for the whole group, without variant details, different from the variant
  titles, up to 150 characters.
- Each variant should have its own landing URL with that variant preselected
  ([item_group_id](https://support.google.com/merchants/answer/6324507),
  [landing pages](https://support.google.com/merchants/answer/4752265)).

## A difference with no Google attribute (volume, capacity, flavour)

The product is not rejected. Group the variants with `item_group_id` and:

- send the difference as `variant_option`;
- also put it in the title. The [title page](https://support.google.com/merchants/answer/6324415)
  names flavour as an example of a detail with no attribute that goes in the title;
- optionally, for weight, volume, length, area or count, send
  [`unit_pricing_measure`](https://support.google.com/merchants/answer/6324455) (`750ml`).
  Google's own example groups 5, 10 and 12 lb bags of rice this way. Google lists EU, EFTA, UK,
  Australia and New Zealand as places where unit price is mandatory for some goods, not Turkey.

## Which categories require which attributes (free listings)

Turkey is on the list of countries with Shopping ads and free listings, currency TRY
([supported countries](https://support.google.com/merchants/answer/160637)).

| Applies to | Required | Source |
| --- | --- | --- |
| All products | `id`, `title`, `description`, `link`, `image_link`, `price`, `availability` | [free listings](https://support.google.com/merchants/answer/13889434) |
| Products with variants | `item_group_id` | [item_group_id](https://support.google.com/merchants/answer/6324507) |
| Apparel & Accessories (166) | `color`, `gender`, `age_group` | [colour](https://support.google.com/merchants/answer/6324487), [spec](https://support.google.com/merchants/answer/7052112) |
| Clothing (1604) and Shoes (187) | `size` as well | [size](https://support.google.com/merchants/answer/6324492) |
| Variants differing by colour, size, material or pattern | that attribute | [spec](https://support.google.com/merchants/answer/7052112) |
| Products with a clear brand | `brand` (leave empty if truly none) | [spec](https://support.google.com/merchants/answer/7052112) |
| Products with a manufacturer GTIN; without one | `gtin`; `mpn` | [free listings](https://support.google.com/merchants/answer/13889434) |
| Multipacks or bundles the seller made | `multipack`, `is_bundle` | [free listings](https://support.google.com/merchants/answer/13889434) |

- Outside apparel, `gender` and `age_group` are optional unless the product is gender-specific or
  has an assigned age group ([spec](https://support.google.com/merchants/answer/7052112)).
- Google assigns a category itself; `google_product_category` only overrides it
  ([category](https://support.google.com/merchants/answer/6324436)). So category rules can apply
  even when the feed sends no category.
- The same page says alcoholic drinks must be correctly categorised and that Mobile Phones and
  Software carry extra requirements. Selling "any kind of goods" also meets Google's content
  policies, which this research did not cover.

## Compared with `google_feed.py`

[`store_backend/services/google_feed.py`](https://github.com/serkanbulutgenc/store-backend)
today:

| Today | For a general store |
| --- | --- |
| One item per Variant with `item_group_id` `p<product id>` | Already right. Keep the value (`store-backend` ADR 0016 concerns item IDs; Google also says not to change group IDs). |
| No `variant_option`, no `item_group_title` | Add both. `_element` writes only flat values, so `variant_option` needs nested elements. |
| `color` and `size` taken from fixed Variant fields; `one_size` when there is none | Emit them from whichever option means colour or size. `one_size` only makes sense for apparel. |
| Title is `Name - Colour, Size` | Join all option values. `_title` trims only the name, so values need a length cap to stay within 150. |
| Link is `?colour=<id>&size=<text>` (`variant_path`) | Must preselect up to three arbitrary options. |
| Images chosen by colour (`_image_urls`) | Choose by the option marked as changing Photos. |
| **A Product with no gender or age group is left out** (`no_gender`, `no_age_group`) | Wrong for non-apparel: phones or perfume would drop out. Require them only for apparel. |
| A Product with no brand is left out | Stricter than Google. A shop choice to revisit. |
| `item_group_id` sent even for a single Variant | Against Google's best practice. Minor. |
| `mpn` never sent | Not about variants; The free-listings page lists it as required without a GTIN, though the spec also allows `identifier_exists=no` (what the feed sends). Worth a separate look. |

## Product page markup

Google Search's [variant markup](https://developers.google.com/search/docs/appearance/structured-data/product-variants)
(`ProductGroup.variesBy`) supports only `color`, `size`, `suggestedAge`, `suggestedGender`,
`material` and `pattern`. A custom option cannot be declared there. The storefront
(`store-frontend/src/features/catalog/seo.ts`) hardcodes colour and size, so it needs the same
option meanings as the feed. The feed is not limited by this.

## What this means for the design (inputs to #311, not decisions)

1. **Each option needs an optional fixed meaning**: colour, size, material, pattern, or none. The
   feed cannot guess it from an Owner's name such as "Renk" or "Beden". At most one option per
   class can hold each meaning, since each attribute takes one value. This is the same reason
   gender and age group are fixed fields (`store-backend` ADR 0017); they should stay fields, not
   become options.
2. **Apparel needs colour and size even if a class defines no such option.** A clothing class
   without them would be rejected. The design must say what happens then.
3. **Every Variant needs a value for every option of its class**, or the "same set of names" rule
   breaks. Locking a class's options once it has Products helps.
4. **Zero options** means one item, with no `variant_option`, `item_group_title` or
   `item_group_id`.
5. **A "pack of 6" option** may be a multipack in Google's terms, which needs `multipack`, and the
   pack count must not go in `size` ([spec](https://support.google.com/merchants/answer/7052112)).
6. **Barcodes are per Variant**: each variant needs its own GTIN
   ([identifiers](https://support.google.com/merchants/answer/160161)).

## Not verified

- Whether Google actually **displays** custom `variant_option` dimensions to shoppers in Turkey.
  "Can be used in all countries" means accepted. The help page says it serves "conversational AI
  as well as traditional Search experiences", with no promise of display.
- Whether Turkish option **names** ("Hafıza") are read as well as English ones. They are free
  text, and Google asks for free text in the data source's language, but no page speaks about
  names specifically. The Merchant API
  [reference](https://developers.google.com/merchant/api/reference/rest/products_v1/ProductAttributes)
  gives only English examples.
- The exact extra attributes required for Mobile Phones in Turkey.
- Turkish law on showing unit prices; only Google's rules were researched.
- Nothing was tested against a Merchant Center account.
