import { expect, type Page, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { seedStaff, seedViewedShop, type ViewedSeed } from "../support/seed";

// The Basket preview on the header's basket icon: a mouse opens it by hovering, keyboard
// focus opens it too, and a tap goes straight to the basket page.
let shop: ViewedSeed;

test.beforeAll(() => {
  shop = seedViewedShop(); // four one-Variant Products
});

const header = (page: Page) => page.getByRole("banner");
/** `aria-expanded` appears once the Basket has loaded and the preview can open. */
const icon = (page: Page) => header(page).locator('a[href="/sepet"][aria-expanded]');
const preview = (page: Page) => page.getByRole("region", { name: "Sepet önizlemesi" });
const rows = (page: Page) => preview(page).getByRole("listitem");
const remove = (page: Page, title: string) =>
  preview(page).getByRole("button", { name: `${title} ürününü kaldır` });

/** Add the first `count` seeded Products to the Basket; returns their titles. */
async function fillBasket(page: Page, count: number): Promise<string[]> {
  const products = shop.products.slice(0, count);
  for (const [i, product] of products.entries()) {
    await page.goto(`/urun/${product.slug}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Sepete ekle", exact: true }).click();
    await expect(header(page).getByRole("link", { name: /^Sepet, \d+ ürün$/ })).toHaveAccessibleName(
      `Sepet, ${i + 1} ürün`,
    );
  }
  return products.map((p) => p.title);
}

test("the mouse opens the preview, removes lines and follows the icon to the basket", async ({ page }) => {
  const [first, second] = (await fillBasket(page, 2)) as [string, string];
  await page.goto("/iletisim");
  await expect(preview(page)).toHaveCount(0);

  await icon(page).hover();
  await expect(rows(page)).toHaveCount(2);
  await expect(preview(page)).toContainText("Ara toplam₺200,00");

  // A real mouse moves from the icon into the preview without it closing.
  await remove(page, first).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(preview(page)).toContainText(second);
  await expect(icon(page)).toHaveAccessibleName("Sepet, 1 ürün");

  await remove(page, second).click();
  await expect(preview(page)).toContainText("Sepetiniz boş.");
  await expect(icon(page)).toHaveAccessibleName("Sepet");

  // The removal reached the server.
  await page.reload({ waitUntil: "networkidle" });
  await page.mouse.move(0, 400);
  await icon(page).hover();
  await expect(preview(page)).toContainText("Sepetiniz boş.");

  await page.mouse.move(0, 400);
  await expect(preview(page)).toHaveCount(0);

  await icon(page).click();
  await expect(page).toHaveURL(/\/sepet$/);
  await page.mouse.move(0, 400);
  await header(page).locator('a[href="/sepet"]').hover();
  await expect(preview(page)).toHaveCount(0);
});

test("a long Basket scrolls inside a preview that fits the window", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await fillBasket(page, 4);
  await page.goto("/iletisim");
  await icon(page).hover();
  await expect(rows(page)).toHaveCount(4);

  const box = await preview(page).boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1280);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(600);
  await expect(preview(page).getByRole("link", { name: "Sepete git" })).toBeInViewport({ ratio: 1 });

  const list = preview(page).getByRole("list");
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await rows(page).last().scrollIntoViewIfNeeded();
  await expect(rows(page).last()).toBeInViewport();
});

test("the preview fits a narrow window", async ({ page }) => {
  await fillBasket(page, 1);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/iletisim");
  await icon(page).hover();
  await expect(rows(page)).toHaveCount(1);

  const box = await preview(page).boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
});

test("on a touch screen a tap goes straight to the basket page", async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    locale: "tr-TR",
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const page = await context.newPage();
  try {
    await page.goto("/iletisim");
    await icon(page).tap();
    await expect(page).toHaveURL(/\/sepet$/);
    await expect(preview(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("Staff open a Product page without a refusal message, and an empty preview", async ({ browser, baseURL }) => {
  const storageState = await loginState(browser, baseURL, seedStaff());
  const context = await browser.newContext({ baseURL, locale: "tr-TR", storageState });
  const page = await context.newPage();
  try {
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/store/basket");
    await page.goto(`/urun/${shop.products[0]?.slug}`, { waitUntil: "networkidle" });
    expect((await answered).status()).toBe(403); // Staff really are signed in
    // Counted once, not retried: a retry would pass as soon as a toast had faded.
    expect(await page.getByText("Panel kullanıcıları mağaza hesabı kullanamaz.").count()).toBe(0);

    await icon(page).hover();
    await expect(preview(page)).toContainText("Sepetiniz boş.");
  } finally {
    await context.close();
  }
});

test("the keyboard opens the preview by focus, removes a line, and Escape closes it", async ({ page }) => {
  const [first] = (await fillBasket(page, 2)) as [string, string];
  await page.goto("/iletisim");
  await expect(icon(page)).toBeVisible();

  // Arrive by keyboard from the account icon before it, closing its menu on the way.
  await icon(page).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(preview(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(icon(page)).toBeFocused();
  await expect(preview(page)).toBeVisible();

  await page.keyboard.press("Tab"); // the first line's title
  await page.keyboard.press("Tab"); // its remove button
  await expect(remove(page, first)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(1);
  await expect(preview(page)).toBeVisible();

  // The removed button took the focus with it; Escape still leads back to the icon.
  await page.keyboard.press("Escape");
  await expect(preview(page)).toHaveCount(0);
  await expect(icon(page)).toBeFocused();

  // Opened by keyboard again, a press elsewhere on the page closes it.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(preview(page)).toBeVisible();
  await page.mouse.click(5, 400);
  await expect(preview(page)).toHaveCount(0);

  await icon(page).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sepet$/);
  await expect(preview(page)).toHaveCount(0);
});
