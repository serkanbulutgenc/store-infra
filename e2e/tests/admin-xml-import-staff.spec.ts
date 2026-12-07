import { expect, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { seedStaff } from "../support/seed";

// Store-infra #278: XML import is the Owner's alone. Staff see no menu link, are sent home from
// every screen, and the API refuses them.
let staffState: Awaited<ReturnType<typeof loginState>>;

test.beforeAll(async ({ browser, baseURL }) => {
  staffState = await loginState(browser, baseURL, seedStaff());
});

test.beforeEach(async ({ context }) => {
  await context.addCookies(staffState.cookies);
});

test("Staff have no XML kaynakları link", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: /Ana sayfa/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "XML kaynakları" })).toHaveCount(0);
});

for (const path of ["/admin/import-sources", "/admin/import-sources/new", "/admin/import-sources/run/1"]) {
  test(`${path} sends Staff home`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/admin\/?$/);
  });
}

test("the API refuses Staff", async ({ page }) => {
  await page.goto("/admin");
  expect((await page.request.get("/api/admin/import-sources")).status()).toBe(403);
  expect((await page.request.post("/api/admin/import-sources/1/fetch/preview")).status()).toBe(403);
});
