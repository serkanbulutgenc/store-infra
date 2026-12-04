import { expect, test } from "@playwright/test";
import { useStaffLogin } from "../support/auth";
import { seedProduct } from "../support/seed";

// A batch publish applies per Product (store-backend ADR 0015): the one without a photo fails
// with the publish check's reason and stays ticked; the other goes live.
const NAME = `E2E Toplu ${Date.now().toString(36)}`;

let ready: { title: string };
let bare: { title: string };

useStaffLogin([], () => {
  ready = seedProduct({ name: `${NAME} hazir`, photo: true });
  bare = seedProduct({ name: `${NAME} eksik` });
});

test("Staff publish two drafts; the one without a photo stays ticked with the reason", async ({
  page,
}) => {
  await page.goto(`/admin/products?q=${encodeURIComponent(NAME)}`);
  await page.getByLabel(`${ready.title} seç`).check();
  await page.getByLabel(`${bare.title} seç`).check();
  await page.getByRole("button", { name: "Yayınla (2/2)" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Onayla" }).click();

  await expect(page.getByText("1 ürün yayınlandı. 1 ürün başarısız.")).toBeVisible();
  await expect(page.getByText("Yayınlamak için en az bir fotoğraf ekleyin.")).toBeVisible();
  await expect(page.getByLabel(`${bare.title} seç`)).toBeChecked();
  await expect(page.getByLabel(`${ready.title} seç`)).not.toBeChecked();

  // The one that went live goes back to draft from its row menu.
  await page.getByRole("button", { name: `${ready.title} işlemleri` }).click();
  await page.getByRole("menuitem", { name: "Taslağa al" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Onayla" }).click();
  await expect(page.getByText("Ürün taslağa alındı.")).toBeVisible();
});
