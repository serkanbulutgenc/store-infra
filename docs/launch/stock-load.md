# Loading existing shop stock

Use the Dashboard bulk import (Owner only): **Dashboard, Katalog, İçe aktar**. The Owner's stock list goes into the columns of [stock-template.csv](stock-template.csv). The same screen corrects the catalogue later: upload a corrected file and prices and stock are updated, never duplicated.

## Columns

Required: `product_name`, `category`, `product_class`, one column for each Option of the product's class (see below), `shelf_price_try`, `quantity`. Optional: `brand`, `sku`, `kdv_class`, `description`, `fit_note`, `notes`. The file is UTF-8 CSV (comma, semicolon or tab separated); an Excel "CSV UTF-8" export works. Prices may be `199.90` or `199,90`.

| Column | Meaning |
|---|---|
| `product_name` | Rows with the same name and category become variants of one Product. |
| `category` | `Kadın`, `Kadın > Elbise` or a longer path (up to five levels). Missing categories, including every missing ancestor, are created on confirm. |
| `product_class` | `Giyim`, `Ayakkabı` or `İç Giyim` (and any other class in the Dashboard). Fixes the Options and the default KDV. |
| one column per Option | Headed by the Option's name, as under **Seçenekler** (`Renk`, `Beden`, `Numara`, `Sütyen bedeni`, or one the Owner made; case does not matter). It holds the name of one of the Option's values, for example `Siyah`, `M`, `38`, `75B`. A value must already exist and be in use: a colour needs a swatch, so none is created from a file. A class with no Options needs no such column, and a column for an Option the row's class does not have is ignored, so one file can mix classes (`Beden` filled for clothes, `Numara` for shoes, the rest empty). |
| `shelf_price_try` | KDV-inclusive TRY. The first row of a product sets the product price; a row with another price becomes that variant's own price. |
| `quantity` | On-hand count to end up with. The difference is recorded as an audited stock adjustment. |
| `brand` | Created on confirm if missing. |
| `sku` | Optional. Matches an existing variant by SKU; empty means match by product name and Option values, and a new variant gets a generated SKU. |
| `kdv_class` | Empty uses the class default. A percentage (`20`) overrides it for the product (accessories). |
| `description` | The product's Açıklama, in Markdown (bold, lists, links, tables), at most 5000 characters. Rows of one product may repeat it or leave it empty; two different texts are a row error. A missing column or empty cells never clear an existing description: edit it in the Dashboard instead. Put cells that contain line breaks in quotes. |
| `fit_note` | The product's one-line fit note (Kalıp notu), at most 120 characters. Rows of one product may repeat it or leave it empty; two different texts are a row error. Empty leaves the existing note as it is. |
| `notes` | Ignored. So is the `supplier` column of older files: the shop no longer records Suppliers. |

## Steps

1. Upload the file: the preview lists rows to create and update, brands and categories that would be created, and every row error with its row number and column. Nothing is written.
2. Fix the file until there are no errors, then confirm. The run is all rows or none. Products are created as drafts; add photos and publish them from the product screens.
3. Spot-check ten variants against the shop shelf, then confirm prices are KDV-inclusive shelf prices.
