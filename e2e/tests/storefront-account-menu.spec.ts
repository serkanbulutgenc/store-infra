import { expect, type Page, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { seedCustomer, seedStaff } from "../support/seed";

// The Account menu on the header's account icon: a mouse opens it by hovering and a click
// follows the icon's link; a tap opens it instead; keyboard focus opens it.
let customer: ReturnType<typeof seedCustomer>;

test.beforeAll(() => {
  customer = seedCustomer();
});

const menu = (page: Page) => page.getByRole("navigation", { name: "Hesap menüsü" });
const header = (page: Page) => page.getByRole("banner");
/**
 * The account icon by what it opens; for a signed-in person their name follows in the label.
 * `aria-expanded` appears once the app knows who is looking.
 */
const icon = (page: Page, name: string) =>
  header(page).locator(
    `a[aria-label="${name}"][aria-expanded], a[aria-label^="${name}, "][aria-expanded]`,
  );
const entries = (page: Page) => menu(page).locator("p, a, button").allInnerTexts();

const GUEST = ["Giriş yap", "Üye ol", "Sipariş takibi", "Favorilerim"];

test("a guest signs in from the menu and returns to the page, then signs out from the home page", async ({ page }) => {
  await page.goto("/iletisim");
  await icon(page, "Giriş yap").hover();
  await expect(menu(page)).toBeVisible();
  expect(await entries(page)).toEqual(GUEST);

  // A real mouse moves from the icon into the menu without it closing.
  await menu(page).getByRole("link", { name: "Giriş yap" }).click();
  await expect(page).toHaveURL(/\/hesap\/giris\?redirect=%2Filetisim$/);
  await expect(menu(page)).toHaveCount(0);

  await page.getByLabel("E-posta", { exact: true }).fill(customer.email);
  await page.getByLabel("Parola").fill(customer.password);
  await page.getByRole("main").getByRole("button", { name: "Giriş yap" }).click();
  await expect(page).toHaveURL(/\/iletisim$/);

  // The Customer has no name, so the email stands beside the icon.
  await expect(icon(page, "Hesabım")).toContainText("Hesabım");
  await expect(icon(page, "Hesabım")).toContainText(customer.email);
  await icon(page, "Hesabım").hover();
  expect(await entries(page)).toEqual([
    customer.email,
    "Siparişlerim",
    "Favorilerim",
    "Çıkış yap",
  ]);
  await menu(page).getByRole("link", { name: "Siparişlerim" }).click();
  await expect(page).toHaveURL(/\/hesap\/siparisler/);

  // A click on the icon follows its link.
  await icon(page, "Hesabım").click();
  await expect(page).toHaveURL(/\/hesap$/);

  // Signing out on the home page itself still turns the header back to a guest's.
  await page.goto("/");
  await icon(page, "Hesabım").hover();
  await menu(page).getByRole("button", { name: "Çıkış yap" }).click();
  await expect(icon(page, "Giriş yap")).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await page.mouse.move(0, 400);
  await icon(page, "Giriş yap").hover();
  expect(await entries(page)).toEqual(GUEST);
});

test("on a touch screen a tap opens the menu without navigating", async ({ browser, baseURL }) => {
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
    const account = icon(page, "Giriş yap");

    await account.tap();
    await expect(menu(page)).toBeVisible();
    await expect(page).toHaveURL(/\/iletisim$/);
    // The whole menu fits on the phone.
    const box = await menu(page).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);

    await account.tap();
    await expect(menu(page)).toHaveCount(0);

    await account.tap();
    await page.touchscreen.tap(20, 700); // outside the menu
    await expect(menu(page)).toHaveCount(0);

    await account.tap();
    await menu(page).getByRole("link", { name: "Sipariş takibi" }).tap();
    await expect(page).toHaveURL(/\/siparis-takip/);
    await expect(menu(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("the keyboard opens the menu by focus, tabs into it, and Escape closes it", async ({ page }) => {
  await page.goto("/iletisim");
  const account = icon(page, "Giriş yap");
  await expect(account).toBeVisible();

  await header(page).getByRole("link", { name: /^Sepet/ }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(account).toBeFocused();
  await expect(menu(page)).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(menu(page).getByRole("link", { name: "Giriş yap" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await expect(menu(page)).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/hesap\/giris/);
});

test("Staff get the Dashboard and sign-out only", async ({ browser, baseURL }) => {
  const storageState = await loginState(browser, baseURL, seedStaff());
  const context = await browser.newContext({ baseURL, locale: "tr-TR", storageState });
  const page = await context.newPage();
  try {
    await page.goto("/iletisim");
    // "Yönetim paneli" and, under it, the Staff member's name or email.
    await expect(icon(page, "Yönetim paneli")).toHaveText(/^Yönetim paneli\s*\S/);
    await icon(page, "Yönetim paneli").hover();
    expect(await entries(page)).toEqual(["Yönetim paneli", "Çıkış yap"]);

    await menu(page).getByRole("button", { name: "Çıkış yap" }).click();
    await expect(icon(page, "Giriş yap")).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    await context.close();
  }
});
