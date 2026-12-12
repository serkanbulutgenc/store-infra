import { expect, type Page, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { cleanXmlImport, importedProduct, seedXmlImportShop, type XmlImportSeed } from "../support/seed";

// Store-infra #278: the whole XML import in one line. The Owner creates a source from a sample
// file, matches the file's category and colour to the shop's, imports one ticked item as a draft,
// then uploads a changed file twice: first only the cost price may be overwritten, then the
// title too. Upload only: "fetch now" and photo downloads go through the SSRF guard, which
// refuses the stack's own addresses, so they are covered by the unit tests instead.
test.describe.configure({ mode: "serial" });

let seed: XmlImportSeed;
let ownerState: Awaited<ReturnType<typeof loginState>>;

const base = () => `Yazlık Elbise ${seed.run}`;
const other = () => `Keten Gömlek ${seed.run}`;
const sourceName = () => `E2E XML Kaynağı ${seed.run}`;
const fileCategory = () => `Elbiseler ${seed.run}`;
const fileColour = () => `Koyu Mavi ${seed.run}`;

test.beforeAll(async ({ browser, baseURL }) => {
  seed = seedXmlImportShop();
  ownerState = await loginState(browser, baseURL, seed.owner);
});

test.afterAll(() => cleanXmlImport(seed.run));

test.beforeEach(async ({ context }) => {
  await context.addCookies(ownerState.cookies);
});

/** A nested file: two products, each with an S and an M variant. */
function xml(title: string, price: string): Buffer {
  const variant = (id: string, size: string) =>
    `<variant id="${id}"><colour>${fileColour()}</colour><size>${size}</size><stock>5</stock></variant>`;
  const product = (id: string, name: string, cost: string) =>
    `<product id="${id}"><title>${name}</title><category>${fileCategory()}</category>` +
    `<price>${cost}</price><variants>${variant(`${id}-S`, "S")}${variant(`${id}-M`, "M")}</variants></product>`;
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><catalog><products>${product("P1", title, price)}${product("P2", other(), "90.00")}</products></catalog>`,
  );
}

const file = (title: string, price: string) => ({
  name: "tedarikci.xml",
  mimeType: "text/xml",
  buffer: xml(title, price),
});

async function openImport(page: Page) {
  await page.goto("/admin/import-sources");
  await page
    .getByRole("row", { name: new RegExp(sourceName()) })
    .getByRole("link", { name: "İçe aktar" })
    .click();
  await expect(page.getByRole("heading", { name: `${sourceName()}: içe aktar` })).toBeVisible();
}

/** Upload a file, tick the first product and import it; resolves when the run has finished. */
async function importFile(page: Page, title: string, price: string) {
  await page.getByLabel("XML dosyası").setInputFiles(file(title, price));
  await page.getByLabel(`Seç: ${title}`).check();
  await page.getByRole("button", { name: /^İçe aktar \(1\)/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Bitti." })).toBeVisible({
    timeout: 30_000,
  });
}

test("the Owner saves a source with its mapping", async ({ page }) => {
  await page.goto("/admin/import-sources/new");
  await page.getByLabel("Kaynak adı").fill(sourceName());
  await page.getByLabel("Örnek XML dosyası").setInputFiles(file(base(), "100.00"));
  await page.getByLabel("Ürün öğesi").selectOption("/catalog/products/product");
  await page.getByLabel("Varyant öğesi").selectOption("/catalog/products/product/variants/variant");
  const map: Record<string, string> = {
    product_code: "@id",
    title: "title",
    category: "category",
    price: "price",
    variant_code: "@id",
    stock: "stock",
  };
  for (const [key, path] of Object.entries(map)) {
    await page.locator(`#map-${key}`).selectOption(path);
  }
  // Each Option is read from its own file field (store-infra#354).
  await page.getByLabel(/^Renk/).selectOption("colour");
  await page.getByLabel(/^Beden/).selectOption("size");
  await page.locator("#rule-class").selectOption({ label: "Giyim" });
  await page.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.getByRole("link", { name: sourceName() })).toBeVisible();
});

test("a ticked item is imported as a draft; the other is left alone", async ({ page }) => {
  await openImport(page);
  await page.getByLabel("XML dosyası").setInputFiles(file(base(), "100.00"));
  await page.getByLabel(`Kategori: ${fileCategory()}`).selectOption({ label: seed.category });
  await page.getByLabel(`Renk: ${fileColour()}`).selectOption({ label: seed.colour });
  await page.getByRole("button", { name: "Eşleşmeleri kaydet" }).click();
  await expect(page.getByLabel(`Seç: ${base()}`)).toBeVisible();

  await page.getByLabel(`Seç: ${base()}`).check();
  await page.getByRole("button", { name: /^İçe aktar \(1\)/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Bitti." })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Taslak olarak açıldı", { exact: true })).toBeVisible();

  expect(importedProduct(base())).toEqual({
    public: false,
    shelf: "100.00",
    cost: "100.00",
    title: base(),
    variants: 2,
  });
  expect(importedProduct(other())).toBeNull();
});

test("a changed file updates only the allowed fields", async ({ page }) => {
  await openImport(page);
  await importFile(page, `${base()} (yeni ad)`, "80.00");
  await expect(page.getByText("Güncellendi", { exact: true })).toBeVisible();
  // Cost price is allowed by default: it follows the file. The selling price and title are not.
  expect(importedProduct(base())).toMatchObject({ cost: "80.00", shelf: "100.00", title: base() });
});

test("allowing the title lets the next file rename the product", async ({ page }) => {
  await page.goto("/admin/import-sources");
  await page.getByRole("link", { name: sourceName() }).click();
  await page.getByRole("checkbox", { name: "Ürün adı" }).check();
  await page.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.getByRole("link", { name: sourceName() })).toBeVisible();

  await openImport(page);
  await importFile(page, `${base()} (yeni ad)`, "80.00");
  expect(importedProduct(base())).toMatchObject({ title: `${base()} (yeni ad)` });
});
