import { expect, test } from "@playwright/test";
import { seedColourProduct } from "../support/seed";

// Where a Variant is named after it is chosen, the name is its Option values: the basket page and
// its preview say `Renk · Beden`.
test("the basket names the Variant by its Option values", async ({ page }) => {
  const colours = seedColourProduct();
  await page.goto(`/ara?q=${encodeURIComponent(colours.title)}`);
  await page.getByRole("link", { name: new RegExp(colours.title) }).first().click();
  await expect(page.getByRole("heading", { name: colours.title })).toBeVisible();

  await page.getByRole("group", { name: /^Beden/ }).getByRole("button", { name: "S" }).click();
  await page.getByRole("button", { name: "Sepete ekle", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("link", { name: /^Sepet, 1 ürün$/ })).toBeVisible();

  await page.goto("/sepet");
  await expect(page.getByText(`${colours.first} · S`)).toBeVisible();
});
