import { expect, type Page, test } from "@playwright/test";
import { type ColourSeed, seedColourProduct } from "../support/seed";

// The Option pickers: each Option offers only the values some Variant has given the choices before
// it, a sold-out value stays visible and marked, and a link names its choices with one
// `o<Option id>=<value id>` parameter per Option. Old `colour=<id>` links open the page without
// preselecting that colour; an old `size=` link still preselects the size.
test.describe.configure({ mode: "serial" });

let colours: ColourSeed;
let slug: string;
let renk: { id: number; values: { id: number; name: string }[] };
let beden: { id: number; values: { id: number; name: string }[] };

test.beforeAll(async ({ browser }) => {
  colours = seedColourProduct();
  const page = await browser.newPage();
  await page.goto("/ara");
  await page.getByRole("link", { name: new RegExp(colours.title) }).first().click();
  await expect(page.getByRole("heading", { name: colours.title })).toBeVisible();
  slug = new URL(page.url()).pathname.replace("/urun/", "");
  const product = await (await page.request.get(`/api/store/products/${slug}`)).json();
  renk = product.options.find((o: { name: string }) => o.name === "Renk");
  beden = product.options.find((o: { name: string }) => o.name === "Beden");
  await page.close();
});

const id = (option: typeof renk, name: string) => {
  const value = option.values.find((v) => v.name === name);
  if (!value) throw new Error(`no value ${name}`);
  return value.id;
};

const sizes = (page: Page) => page.getByRole("group", { name: /^Beden/ });
const chip = (page: Page, name: string | RegExp) => sizes(page).getByRole("button", { name });

test("each Option offers only what the choices before it leave", async ({ page }) => {
  await page.goto(`/urun/${slug}?o${renk.id}=${id(renk, colours.first)}`);
  await expect(chip(page, "S")).toBeVisible();
  await expect(chip(page, "M")).toBeVisible();
  await expect(chip(page, /^L/)).toHaveCount(0);

  await page.getByRole("button", { name: new RegExp(`^${colours.second}`) }).click();
  await expect(chip(page, "S")).toHaveCount(0);
  // The second colour's M is sold out: still offered, and marked.
  await expect(chip(page, /^M/)).toContainText("tükendi");
  await expect(chip(page, "L")).toBeVisible();
});

test("a link with Option parameters opens on those values", async ({ page }) => {
  await page.goto(
    `/urun/${slug}?o${renk.id}=${id(renk, colours.second)}&o${beden.id}=${id(beden, "L")}`,
  );
  await expect(chip(page, "L")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Sepete ekle", exact: true })).toBeEnabled();
});

test("an old colour= link opens the page without that colour; size= still picks the size", async ({
  page,
}) => {
  const response = await page.goto(`/urun/${slug}?colour=${id(renk, colours.second)}&size=M`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: colours.title })).toBeVisible();
  // The default colour (the one with stock) is picked, not the linked one.
  await expect(page.getByRole("button", { name: colours.first, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(chip(page, "M")).toHaveAttribute("aria-pressed", "true");
});
