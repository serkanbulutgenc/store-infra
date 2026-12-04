import { expect, test } from "@playwright/test";
import { loginState } from "../support/auth";
import {
  requestReturnsFor,
  resetCheckoutRateLimit,
  type Seed,
  seedShop,
  seedStaff,
} from "../support/seed";
import { addToBasket, checkoutAndPlace } from "../support/storefront";

// A batch applies per return request (store-backend ADR 0015): one decided under the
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
    await addToBasket(page, seed);
    await page.goto("/sepet");
    orders.push(await checkoutAndPlace(page, `e2e.bulkret.${i}.${Date.now().toString(36)}@example.com`));
    await context.close();
  }
});

test("Staff approve both at once; the one rejected meanwhile fails and stays ticked", async ({
  browser,
  baseURL,
}) => {
  expect(orders, "the Guest's orders").toHaveLength(2);
  const ids = requestReturnsFor(orders);
  const [approved, rejected] = orders.map((number, i) => `${number} #${ids[i]}`);

  const context = await browser.newContext({ baseURL, storageState: staffState });
  const page = await context.newPage();
  await page.goto("/admin/returns");
  await page.getByLabel(`${approved} seç`).check();
  await page.getByLabel(`${rejected} seç`).check();
  await page.getByRole("button", { name: "Onayla (2/2)" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("2 iade talebi onaylansın mı?")).toBeVisible();

  // Someone else rejects one of them, from its row menu, while the dialog is open.
  const other = await context.newPage();
  await other.goto("/admin/returns");
  await other.getByRole("button", { name: `${rejected} işlemleri` }).click();
  await other.getByRole("menuitem", { name: "Reddet" }).click();
  await other.getByRole("dialog").getByLabel("Ret nedeni").fill("Ürün kullanılmış");
  await other.getByRole("dialog").getByRole("button", { name: "Kaydet" }).click();
  await expect(other.getByText("İade talebi reddedildi.")).toBeVisible();
  await other.close();

  await dialog.getByRole("button", { name: "Onayla", exact: true }).click();

  await expect(page.getByText("1 iade talebi onaylandı. 1 iade talebi başarısız.")).toBeVisible();
  await expect(page.getByText(/“Reddedildi” durumundaki iade talebi için yapılamaz/)).toBeVisible();
  await expect(page.getByLabel(`${rejected} seç`)).toBeChecked();
  await expect(page.getByLabel(`${approved} seç`)).not.toBeChecked();
  await context.close();
});
