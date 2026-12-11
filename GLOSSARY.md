# Store

An online store where Shoppers browse products, pick a colour and size, and buy.

## Language

### People

**Shopper**:
Anyone using the storefront, signed in or not. Staff and Owner are not Shoppers.
_Avoid_: visitor, user

**Customer**:
A Shopper who is signed in to an account.
_Avoid_: member, user

**Guest**:
A Shopper who is not signed in to an account. A Guest can still buy.
_Avoid_: anonymous user

### Buying

**Basket**:
The Variants a Shopper has chosen to buy, with their quantities, kept before an Order is placed. A Guest has one too. It reserves no stock.
_Avoid_: cart

**Basket preview**:
The short look at the Basket that opens from the header's basket icon, where a Shopper can remove a line. Everything else is done on the basket page.
_Avoid_: mini cart, basket menu

### Catalog

**Product**:
A thing the store sells, shown on a listing card and a detail page.

**Variant**:
One purchasable combination of a Product's Option values, with its own stock. It has a value for every Option of its Product class. A Shopper always adds a Variant to the basket, never a Product.
_Avoid_: SKU

**Own brand**:
A Brand marked as the shop's own label. Its Variants need no barcode, so the Google feed screen does not flag them for lacking one.
_Avoid_: private label, house brand

**Option**:
A way a Product's Variants differ, named by the Owner and shared across the store (for example Renk or Beden). A Product class picks zero to three, in order. Colour and Size are Options with those meanings, not terms of their own.

**Option value**:
One entry of an Option (for example "Kırmızı" or "M").

**Colour**:
A Product's colour choice. Each Colour has its own Sizes and, optionally, its own Photos.
_Avoid_: Color

**Size**:
A Product's size choice within a Colour (for example "M" or "42").
_Avoid_: Beden (in code and docs; it is only the Turkish UI label)

**One-size Product**:
A Product whose selected Colour has exactly one Variant. The Shopper has no size to choose, so that Variant is picked automatically. Judged per Colour: a Colour with several Sizes still asks for one.
_Avoid_: single-size, sizeless

**Single-Variant Product**:
A Product with exactly one Variant: one Colour with one Size. The Shopper has nothing to choose, so a listing card adds it to the basket at once. A One-size Product with several Colours is not one.
_Avoid_: simple product, product without variants

**Photo**:
A picture of a Product. It belongs to a Colour, or is shared by all Colours.

**Photo viewer**:
The full-screen view for looking through the Photos a product page shows for the selected Colour. A Shopper opens it from the main Photo.
_Avoid_: gallery, lightbox, modal

**Zoom**:
Seeing part of a Photo enlarged, either by hovering over the main Photo or inside the Photo viewer.
_Avoid_: magnifier

**Description**:
The formatted text a Product shows on its detail page, written by Owner or Staff. It can contain headings, lists, links, images and tables. Where there is only room for a summary (search results, share text), a plain-text excerpt of it is used.
_Avoid_: Details, body

**Thumbnail**:
A small Photo shown beside the main Photo so the Shopper can switch which one is large. Shown only when the selected Colour has more than one Photo. The home page slider also has Thumbnails: one picture per slide, at most six, in a row under it, shown when there is more than one slide.

**Stock alert**:
A Shopper's request, for one sold-out Variant, to be emailed once when it is back in stock. Needs the Shopper's specific consent and a confirmed email address; it ends after the email is sent, is rejected, or lapses after 90 days.
_Avoid_: waitlist, notify me, subscription

**Size guide**:
The formatted measuring reference a Shopper opens from the size picker. Written once per Product class, with an optional override on a single Product. Shown in a dialog; hidden for a One-size Product or when no guide applies.
_Avoid_: size chart, sizing

**Fit note**:
An optional one-line comment on how a Product runs (for example "runs small, size up"), shown under the size picker. Plain text, per Product.
_Avoid_: fit tip

**Similar products**:
The ranked list of other Products shown on a Product's page (label "Benzer ürünler"). Ranked by same leaf Category, then Brand, shared attributes and close price; only published, in-stock Products appear.
_Avoid_: related products

**Recently viewed**:
The list of up to 12 Products a Shopper last opened, kept only in their own browser and cleared on sign-out (label "Son baktıklarınız"). It is never sent to the server as a log.
_Avoid_: history

**Search suggestion**:
One entry offered under the search box while a Shopper is still typing, leading straight to the page of a Product, Category, Brand, Collection or Campaign page. It shows a picture (when there is one), a name and its type; a sub-Category also shows the name of the Category directly above it, and is found by that name too, after Categories matching by their own. A Brand has no page of its own, so it leads to the search results filtered to that Brand. Sold-out Products can be suggested, after the others.
_Avoid_: autocomplete, completion, search result (that is the results page)

**Report**:
A read-only, Owner-only summary of orders, returns, Campaigns and Vouchers (label "Raporlar"). It never uses visitor tracking.
_Avoid_: analytics, statistics

### Running installations

**Installation**:
One running copy of the app, on its own server, serving one store.

**Installer**:
The person who sets up an Installation and looks after its server. Not an Owner, who runs the store.

**Release**:
A numbered version of the whole app that an Installation runs and is upgraded to.
