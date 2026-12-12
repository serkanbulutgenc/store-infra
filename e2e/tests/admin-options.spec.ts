import { expect, type Page, test } from "@playwright/test";
import { useStaffLogin } from "../support/auth";
import { rowMenu } from "../support/row-menu";

// Store-infra #353: the Owner names Options and values on their own screen, and a Product class
// picks its Options instead of a size scheme.
const run = Date.now().toString(36);
const option = { colour: `Ton ${run}`, size: `Boy ${run}` };
const klass = { sized: `Boylu ${run}`, plain: `Tekil ${run}` };

test.describe.configure({ mode: "serial" });

test.describe("Staff with manage_options", () => {
  useStaffLogin(["manage_options", "manage_product_classes", "manage_products"]);

  async function newOption(page: Page, name: string, meaning: string) {
    await page.goto("/admin/options?size=100");
    await page.getByRole("button", { name: "Yeni seçenek" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Ad").fill(name);
    await dialog.getByLabel("Anlamı").selectOption(meaning);
    await dialog.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByText("Kaydedildi.")).toBeVisible();
  }

  test("a colour value has a picker that writes the same #RRGGBB as typing", async ({ page }) => {
    await newOption(page, option.colour, "colour");
    await page.getByRole("link", { name: option.colour, exact: true }).click();
    await page.getByRole("button", { name: "Yeni değer" }).click();
    const dialog = page.getByRole("dialog");
    const picker = dialog.getByLabel("Renk seç");
    const code = dialog.getByLabel("Renk kodu");

    await picker.fill("#336699");
    await expect(code).toHaveValue("#336699");
    await code.fill("#AA55");
    await dialog.getByLabel("Ad").fill("Mor");
    await dialog.getByRole("button", { name: "Kaydet" }).click();
    await expect(dialog.getByText("Renk kodu #RRGGBB biçiminde olmalı.")).toBeVisible();

    await picker.fill("#6b2d5c");
    await dialog.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByText("Kaydedildi.")).toBeVisible();
    await expect(page.locator("li", { hasText: "Mor" })).toContainText("MOR");
  });

  test("values are renamed, deactivated and deleted", async ({ page }) => {
    await newOption(page, option.size, "size");
    await page.getByRole("link", { name: option.size, exact: true }).click();
    for (const name of ["Kısa", "Uzun"]) {
      await page.getByRole("button", { name: "Yeni değer" }).click();
      await page.getByRole("dialog").getByLabel("Ad").fill(name);
      await page.getByRole("dialog").getByRole("button", { name: "Kaydet" }).click();
      await expect(page.locator("li", { hasText: name })).toBeVisible();
    }
    await page.getByRole("button", { name: "Kısa düzenle" }).click();
    await page.getByRole("dialog").getByLabel("Ad").fill("Kısa boy");
    await page.getByRole("dialog").getByRole("button", { name: "Kaydet" }).click();
    await expect(page.locator("li", { hasText: "Kısa boy" })).toBeVisible();

    await page.getByRole("button", { name: "Kısa boy pasifleştir" }).click();
    await expect(page.locator("li", { hasText: "Kısa boy" })).toContainText("Pasif");

    await page.getByRole("button", { name: "Uzun sil" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sil", exact: true }).click();
    await expect(page.locator("li", { hasText: "Uzun" })).toHaveCount(0);
  });

  test("a class picks Options; the Size guide follows a size Option; none means one Variant", async ({
    page,
  }) => {
    await page.goto("/admin/product-classes?size=100");
    await page.getByRole("button", { name: "Yeni sınıf" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("Ad").fill(klass.sized);
    await dialog.getByRole("button", { name: "Seçenek ekle" }).click();
    await dialog.getByLabel("1. seçenek").selectOption({ label: option.size });
    await dialog.getByRole("checkbox", { name: "Fotoğrafı değiştirir" }).check();
    await dialog.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByText("Kaydedildi.")).toBeVisible();
    await expect(page.locator("tr", { hasText: klass.sized })).toContainText(option.size);

    await page.getByRole("button", { name: "Yeni sınıf" }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/tek bir varyantı olur/)).toBeVisible();
    await dialog.getByLabel("Ad").fill(klass.plain);
    await dialog.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByText("Kaydedildi.").first()).toBeVisible();
    await expect(page.locator("tr", { hasText: klass.plain })).toContainText("Yok");

    await page.getByRole("button", { name: `${klass.sized} işlemleri`, exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Beden tablosu" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: `${klass.plain} işlemleri`, exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Beden tablosu" })).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

  test("an Option a class uses cannot be deleted", async ({ page }) => {
    await page.goto("/admin/options?size=100");
    await rowMenu(page, option.size, "Sil");
    await page.getByRole("dialog").getByRole("button", { name: "Sil", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("kullanıyor");
  });
});
