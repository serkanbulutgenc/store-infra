import { expect, type Page, test } from "@playwright/test";
import { type ColourSeed, seedColourProduct } from "../support/seed";

// Listing filters are one group per Option (Renk, Beden): a choice narrows the other groups to what
// some Variant still has, one Variant must satisfy every choice, and an old `size=` link still
// filters and shows its value ticked.
test.describe.configure({ mode: "serial" });

let colours: ColourSeed;
let ids: Record<string, number>;

test.beforeAll(async ({ browser }) => {
  colours = seedColourProduct();
  const page = await browser.newPage();
  const facets = (
    await (await page.request.get(`/api/store/products?q=${encodeURIComponent(colours.title)}`)).json()
  ).facets.variant_options as { values: { id: number; name: string }[] }[];
  ids = Object.fromEntries(facets.flatMap((o) => o.values.map((v) => [v.name, v.id])));
  await page.close();
});

const group = (page: Page, name: string) => page.getByRole("group", { name });
const box = (page: Page, option: string, value: string | RegExp) =>
  group(page, option).getByRole("checkbox", { name: value });
const search = (extra = "") => `/ara?q=${encodeURIComponent(colours.title)}${extra}`;
const product = (page: Page) => page.getByRole("link", { name: new RegExp(colours.title) });

test("a colour narrows the sizes to what that colour comes in", async ({ page }) => {
  await page.goto(search());
  await expect(box(page, "Beden", /^L/)).toBeVisible();

  await box(page, "Renk", new RegExp(colours.first)).check();
  await expect(page).toHaveURL(/option_value=/);
  await expect(box(page, "Beden", /^S/)).toBeVisible();
  await expect(box(page, "Beden", /^M/)).toBeVisible();
  await expect(box(page, "Beden", /^L/)).toHaveCount(0);
  await expect(product(page).first()).toBeVisible();
});

test("one Variant must satisfy every chosen Option", async ({ page }) => {
  // The first colour has no L, and the second colour's only L is in a different Variant.
  await page.goto(search(`&option_value=${ids[colours.first]}&option_value=${ids.L}`));
  await expect(product(page)).toHaveCount(0);

  await page.goto(search(`&option_value=${ids[colours.second]}&option_value=${ids.L}`));
  await expect(product(page).first()).toBeVisible();
});

test("an old size= link still filters and shows its value ticked", async ({ page }) => {
  await page.goto(search("&size=L"));
  await expect(product(page).first()).toBeVisible();
  await expect(box(page, "Beden", /^L/)).toBeChecked();

  await box(page, "Beden", /^L/).uncheck();
  await expect(page).not.toHaveURL(/size=/);
  await expect(box(page, "Beden", /^L/)).not.toBeChecked();
});
