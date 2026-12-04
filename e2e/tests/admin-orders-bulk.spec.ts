import { expect, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { resetCheckoutRateLimit, type Seed, seedShop, seedStaff } from "../support/seed";
import { checkoutAndPlace } from "../support/storefront";

// A batch applies per Order (store-backend ADR 0015): an Order that changed under the
// Dashboard user's feet fails with its reason and stays ticked; the other goes through.
test.describe.configure({ mode: "serial" });

let seed: Seed;
let staffState: Awaited<ReturnType<typeof loginState>>;
const orders: string[] = [];

test.beforeAll(async ({ browser, baseURL }) => {
  resetCheckoutRateLimit();
  seed = seedShop();
  staffState = await loginState(browser, baseURL, seedStaff());
});

test("a Guest places two cash-on-delivery Orders", async ({ browser, baseURL }) => {
  for (let i = 0; i < 2; i += 1) {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await page.goto("/ara");
    await page.getByRole("link", { name: new RegExp(seed.title) }).first().click();
    await page.getByRole("button", { name: "Sepete ekle", exact: true }).click();
    await expect(page.getByText("Ürün sepete eklendi.")).toBeVisible();
    await page.goto("/sepet");
    orders.push(await checkoutAndPlace(page, `e2e.bulk.${i}.${Date.now().toString(36)}@example.com`));
    await context.close();
  }
});

test("Staff ship both at once; the one cancelled meanwhile fails and stays ticked", async ({
  browser,
  baseURL,
}) => {
  expect(orders, "the Guest's orders").toHaveLength(2);
  const [shipped, cancelled] = orders;
  const context = await browser.newContext({ baseURL, storageState: staffState });
  const page = await context.newPage();
  await page.goto("/admin/orders");
  await page.getByLabel(`${shipped} seç`).check();
  await page.getByLabel(`${cancelled} seç`).check();
  await page.getByRole("button", { name: "Kargola (2/2)" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(`${shipped} · takip numarası`).fill("E2E-1");
  await dialog.getByLabel(`${cancelled} · takip numarası`).fill("E2E-2");

  // Someone else cancels one of them while the dialog is open.
  const other = await context.newPage();
  await other.goto(`/admin/orders/${cancelled}`);
  await other.getByRole("button", { name: "İptal et", exact: true }).click();
  await other.getByRole("dialog").getByLabel("Gerekçe").fill("Stokta kusurlu ürün");
  await other.getByRole("dialog").getByRole("button", { name: "Kaydet" }).click();
  await expect(other.getByText("Sipariş iptal edildi.")).toBeVisible();
  await other.close();

  await dialog.getByRole("button", { name: "Kargola", exact: true }).click();

  await expect(page.getByText("1 sipariş kargolandı. 1 sipariş başarısız.")).toBeVisible();
  await expect(page.getByText(/“cancelled” durumundaki sipariş için yapılamaz/)).toBeVisible();
  await expect(page.getByLabel(`${cancelled} seç`)).toBeChecked();
  await expect(page.getByLabel(`${shipped} seç`)).not.toBeChecked();

  // The one that went through is delivered from its row menu.
  await page.getByRole("button", { name: `${shipped} işlemleri` }).click();
  await page.getByRole("menuitem", { name: "Teslim edildi" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Onayla" }).click();
  await expect(page.getByText("Sipariş teslim edildi olarak işaretlendi.")).toBeVisible();
  await context.close();
});
