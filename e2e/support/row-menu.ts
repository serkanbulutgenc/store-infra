import type { Page } from "@playwright/test";

/** Opens a row's "⋯" menu and picks an item. */
export async function rowMenu(page: Page, name: string, item: string) {
  await page.getByRole("button", { name: `${name} işlemleri`, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
