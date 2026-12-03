import { expect, type Page, test } from "@playwright/test";
import { type GallerySeed, seedGalleryProduct } from "../support/seed";

// A Shopper looks closely at a Product's Photos: opens the Photo viewer from the main Photo, goes
// round the Photos, uses Zoom and comes Back to the product page. Another Colour's Photos start
// again at the first. Swipe and pinch are checked by a person on a phone.

let gallery: GallerySeed;

test.beforeAll(() => {
  // 1600px wide: with less to gain, Zoom stays off.
  gallery = seedGalleryProduct({ width: 1600, secondColour: true });
});

async function open(page: Page, title: string) {
  await page.goto("/ara");
  await page.getByRole("link", { name: new RegExp(title) }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

const thumbnails = (page: Page) => page.getByRole("list", { name: "Fotoğraflar", exact: true }).getByRole("button");

test("the Photo viewer goes round the Photos, zooms, and Back returns to the product page", async ({
  page,
}) => {
  // Narrow, so that the unzoomed Photo is served by a smaller file than the largest.
  await page.setViewportSize({ width: 600, height: 900 });
  await open(page, gallery.title);
  const address = page.url();
  const opener = page.getByRole("button", { name: "Fotoğrafı tam ekran aç" });
  const viewer = page.getByRole("dialog", { name: "Fotoğraf görüntüleyici" });
  const counter = viewer.getByRole("status");

  await opener.click();
  await expect(counter).toHaveText("1 / 3");
  const next = viewer.getByRole("button", { name: "Sonraki fotoğraf" });
  await next.click();
  await expect(counter).toHaveText("2 / 3");
  await next.click();
  await expect(counter).toHaveText("3 / 3");
  // Round the end, in both directions.
  await page.keyboard.press("ArrowRight");
  await expect(counter).toHaveText("1 / 3");
  await page.keyboard.press("ArrowLeft");
  await expect(counter).toHaveText("3 / 3");

  // The viewer's other slides are inert; the strip's small pictures are in a list.
  const photo = viewer.locator("div:not([inert]) > img");
  await expect(photo).toHaveCount(1);
  const width = async () => (await photo.boundingBox())?.width ?? 0;
  const zoomIn = viewer.getByRole("button", { name: "Yakınlaştır" });
  await expect(zoomIn).toBeVisible();
  const largestShown = () =>
    photo.evaluate((img: HTMLImageElement) => {
      const url = img.srcset.split(", ").find((entry) => entry.endsWith(" 1600w"))?.split(" ")[0];
      return url !== undefined && img.currentSrc === new URL(url, location.href).href;
    });
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.currentSrc !== "")).toBe(true);
  expect(await largestShown()).toBe(false);
  const before = await width();
  await zoomIn.click();
  await expect.poll(width).toBeGreaterThan(before * 1.25);
  // Only now is the largest file fetched.
  await expect.poll(largestShown).toBe(true);
  await viewer.getByRole("button", { name: "Uzaklaştır" }).click();
  await expect.poll(width).toBeCloseTo(before, 0);

  await page.goBack();
  await expect(viewer).toHaveCount(0);
  expect(page.url()).toBe(address);
  await expect(page.getByRole("heading", { level: 1, name: gallery.title })).toBeVisible();
  await expect(thumbnails(page).nth(2)).toHaveAttribute("aria-current", "true");
  await expect(opener.locator('[aria-hidden="false"] img')).toBeInViewport({ ratio: 0.5 });
  await expect(opener).toBeFocused();
});

test("after a Colour switch the main Photo starts at the first one again", async ({ page }) => {
  await open(page, gallery.title);
  await thumbnails(page).nth(2).click();
  await expect(thumbnails(page).nth(2)).toHaveAttribute("aria-current", "true");
  // Neither Colour has Photos of its own, so the picked one is shown for both: it must not stay
  // picked. (A Photo the new Colour does not show is dropped anyway.)
  const second = page.getByRole("button", { name: gallery.second });
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(thumbnails(page).nth(0)).toHaveAttribute("aria-current", "true");
});
