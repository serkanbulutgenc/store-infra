import { expect, type Page, test } from "@playwright/test";
import { useStaffLogin } from "../support/auth";
import { runDjangoScript } from "../support/stack";
import { rowMenu } from "../support/row-menu";

// Ticket 73: the shared delete dialog on Brands, Option values, Products and Variants.
const run = Date.now().toString(36);
const n = {
  brandUsed: `Marka Dolu ${run}`,
  brandFree: `Marka Boş ${run}`,
  brandBatch: `Marka Toplu ${run}`,
  colourUsed: `Renk Dolu ${run}`,
  colourFree: `Renk Boş ${run}`,
  product: `Ürün Silinecek ${run}`,
  productKept: `Ürün Kalacak ${run}`,
};

function seed() {
  const out = runDjangoScript(`
from oscar.apps.catalogue.models import ProductClass
from store_backend.services import catalog

cls = ProductClass.objects.get(name="Giyim")
category = catalog.create_category("E2E Sil ${run}")
brand = catalog.create_brand(${JSON.stringify(n.brandUsed)})
catalog.create_brand(${JSON.stringify(n.brandFree)})
catalog.create_brand(${JSON.stringify(n.brandBatch)})
used = catalog.create_colour(${JSON.stringify(n.colourUsed)}, "#112233")
catalog.create_colour(${JSON.stringify(n.colourFree)}, "#445566")
kept = catalog.create_product(title=${JSON.stringify(n.productKept)}, product_class=cls,
    category=category, shelf_price="100.00", brand=brand)
catalog.create_variant(kept, colour=used, size="M", stock=2)
catalog.create_variant(kept, colour=used, size="L", stock=2)
catalog.create_product(title=${JSON.stringify(n.product)}, product_class=cls,
    category=category, shelf_price="100.00")
print("SEEDED")
`);
  if (!out.includes("SEEDED")) throw new Error(out);
}

const OWNER = [
  "delete_catalogue",
  "manage_brands",
  "manage_options",
  "manage_products",
  "archive_products",
];
const dialog = (page: Page) => page.getByRole("dialog");
const confirm = (page: Page) =>
  dialog(page).getByRole("button", { name: "Sil", exact: true }).click();
const del = (page: Page, name: string) =>
  page.getByRole("button", { name: `${name} sil`, exact: true });

test.describe("Owner", () => {
  useStaffLogin(OWNER, seed);

  test("a Brand in use is refused with the reason, a free one is deleted", async ({ page }) => {
    await page.goto("/admin/brands?size=100");
    await rowMenu(page, n.brandUsed, "Sil");
    await confirm(page);
    await expect(dialog(page).getByRole("alert")).toContainText("ürün");
    await dialog(page).getByRole("button", { name: "Vazgeç" }).click();
    await expect(page.getByText(n.brandUsed)).toBeVisible();

    await rowMenu(page, n.brandFree, "Sil");
    await confirm(page);
    await expect(page.getByText("Silindi.")).toBeVisible();
    await expect(page.getByText(n.brandFree)).toHaveCount(0);
  });

  // A batch delete applies per Brand (store-backend ADR 0015).
  test("a batch delete refuses the Brand in use and deletes the free one", async ({ page }) => {
    await page.goto("/admin/brands?size=100");
    const used = page.getByLabel(`${n.brandUsed} seç`, { exact: true });
    await used.check();
    await page.getByLabel(`${n.brandBatch} seç`, { exact: true }).check();
    await page.getByRole("button", { name: "Sil (2)", exact: true }).click();
    await expect(dialog(page)).toContainText("2 marka kalıcı olarak silinsin mi?");
    await dialog(page).getByRole("button", { name: "Onayla" }).click();

    await expect(page.getByText("1 marka silindi. 1 marka başarısız.")).toBeVisible();
    // The reason is on the line under the refused Brand's row.
    await expect(page.locator("tr", { hasText: n.brandUsed }).locator("+ tr")).toHaveText(
      "Bu markayı 1 ürün kullanıyor; silinemez.",
    );
    await expect(used).toBeChecked();
    await expect(page.getByText("1 marka seçili")).toBeVisible();
    await expect(page.getByText(n.brandBatch)).toHaveCount(0);
  });

  test("an Option value in use offers Pasifleştir; a free one is deleted", async ({ page }) => {
    await page.goto("/admin/options?size=100");
    await page.getByRole("link", { name: "Renk", exact: true }).click();
    await del(page, n.colourUsed).click();
    await expect(dialog(page).getByRole("alert")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Pasifleştir" }).click();
    await expect(page.getByText("Değer pasifleştirildi.")).toBeVisible();
    await expect(page.locator("li", { hasText: n.colourUsed })).toContainText("Pasif");

    await del(page, n.colourFree).click();
    await confirm(page);
    await expect(page.getByText(n.colourFree)).toHaveCount(0);
  });

  test("a Product is deleted from the list", async ({ page }) => {
    await page.goto(`/admin/products?q=${encodeURIComponent(n.product)}`);
    await rowMenu(page, n.product, "Sil");
    await expect(dialog(page)).toContainText(n.product);
    await confirm(page);
    await expect(page.getByText("Ürün silindi.")).toBeVisible();
    await expect(page.getByText(n.product, { exact: true })).toHaveCount(0);
  });

  test("a Variant is deleted from the editor", async ({ page }) => {
    await page.goto(`/admin/products?q=${encodeURIComponent(n.productKept)}`);
    await page.getByRole("link", { name: n.productKept }).click();
    await page.getByRole("tab", { name: /Varyantlar/ }).click();
    await del(page, `${n.colourUsed} / L`).click();
    await confirm(page);
    await expect(page.getByText("Varyant silindi.")).toBeVisible();
    await expect(page.getByRole("cell", { name: "L", exact: true })).toHaveCount(0);
  });
});

/** One row on each list, so the Staff checks do not lean on the Owner's tests. */
function seedForStaff() {
  const out = runDjangoScript(`
from oscar.apps.catalogue.models import ProductClass
from store_backend.services import catalog

catalog.create_brand("Marka Personel ${run}")
catalog.create_colour("Renk Personel ${run}", "#778899")
catalog.create_product(title="Ürün Personel ${run}",
    product_class=ProductClass.objects.get(name="Giyim"),
    category=catalog.create_category("E2E Personel ${run}"), shelf_price="100.00")
print("SEEDED")
`);
  if (!out.includes("SEEDED")) throw new Error(out);
}

test.describe("Staff", () => {
  useStaffLogin(["manage_brands", "manage_products"], seedForStaff);

  test("have no delete buttons", async ({ page }) => {
    for (const path of ["/admin/brands", "/admin/products"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("button", { name: /^.* sil$/ })).toHaveCount(0);
      // Every list keeps "Sil" in the row's menu. Wait for a row: counting would not.
      await page.getByRole("button", { name: /işlemleri$/ }).first().click();
      await expect(page.getByRole("menuitem").first()).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Sil", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
  });
});
