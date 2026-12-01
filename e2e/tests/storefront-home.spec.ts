import { expect, type Page, test } from "@playwright/test";
import { runDjangoScript } from "../support/stack";

const run = Date.now().toString(36);
const title = (i: number) => `Ana Sayfa ${run} ${i}`;
const COUNT = 7; // one more than the slider takes
const saleTitle = title(COUNT - 1); // the newest product, so it leads every rail

test.beforeAll(() => {
  const out = runDjangoScript(`
from oscar.apps.catalogue.models import ProductClass
from store_backend.catalog.models import ProductProfile, ProductStatus
from store_backend.services import catalog

colour = catalog.create_colour("Ana ${run}", "#123456")
category = catalog.create_category("Ana Sayfa ${run}")
for i in range(${COUNT}):
    product = catalog.create_product(
        title=f"Ana Sayfa ${run} {i}",
        product_class=ProductClass.objects.get(name="Giyim"),
        category=category,
        shelf_price="80.00" if i == ${COUNT - 1} else "100.00",
        old_price="100.00" if i == ${COUNT - 1} else None,
    )
    catalog.create_variant(product, colour=colour, size="M", stock=5)
    ProductProfile.objects.filter(product=product).update(status=ProductStatus.PUBLISHED)
print("SEEDED")
`);
  if (!out.includes("SEEDED")) throw new Error(out);
});

const rail = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const hero = (page: Page) => page.getByRole("region", { name: "Öne çıkan ürünler" });

test.use({ viewport: { width: 1280, height: 800 } });

test("the featured slider shows the newest product and a thumbnail picks another slide", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(hero(page).getByText(saleTitle).first()).toBeVisible();

  const thumbs = hero(page).getByRole("button", { name: /^Ana Sayfa/ });
  await expect(thumbs.first()).toHaveAttribute("aria-current", "true");
  await thumbs.nth(1).click();
  await expect(thumbs.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(thumbs.first()).toHaveAttribute("aria-current", "false");
});

test("the slider arrows move between slides", async ({ page }) => {
  await page.goto("/");
  const thumbs = hero(page).getByRole("button", { name: /^Ana Sayfa/ });
  // The slider paints before it hydrates, and a click before that does nothing: click again
  // until the slide moves.
  await expect(async () => {
    await hero(page).getByRole("button", { name: "Sonraki" }).click();
    await expect(thumbs.nth(1)).toHaveAttribute("aria-current", "true", { timeout: 1500 });
  }).toPass();
  await hero(page).getByRole("button", { name: "Önceki" }).click();
  await expect(thumbs.first()).toHaveAttribute("aria-current", "true");
});

const slides = (page: Page) => hero(page).locator('[aria-roledescription="slide"]');
const slideThumbs = (page: Page) =>
  hero(page).getByRole("list", { name: "Slaytlar" }).getByRole("button");

/** The slide area's box and every thumbnail's box. */
async function sliderBoxes(page: Page) {
  const picture = await slides(page).first().boundingBox();
  const thumbs = await Promise.all(
    (await slideThumbs(page).all()).map((t) => t.boundingBox()),
  );
  if (!picture || thumbs.some((t) => !t)) throw new Error("the slider has no box");
  return { picture, thumbs: thumbs.map((t) => t as NonNullable<typeof t>) };
}

test("the slider shows six slides with their pictures in a row under it", async ({ page }) => {
  await page.goto("/");
  await expect(slides(page)).toHaveCount(6);
  await expect(slideThumbs(page)).toHaveCount(6);

  const { picture, thumbs } = await sliderBoxes(page);
  expect(picture.height).toBeCloseTo(608, 0);
  for (const thumb of thumbs) {
    expect(thumb.y).toBeGreaterThanOrEqual(picture.y + picture.height);
    expect(thumb.y).toBeCloseTo(thumbs[0]?.y ?? 0, 0);
  }
});

test("a paused slider stays put after the pointer leaves it", async ({ page }) => {
  await page.goto("/");
  const first = slideThumbs(page).first();
  // The slider paints before it hydrates, and a click before that does nothing.
  await expect(async () => {
    await hero(page).getByRole("button", { name: "Kaydırmayı duraklat" }).click();
    await expect(
      hero(page).getByRole("button", { name: "Kaydırmayı oynat" }),
    ).toBeVisible({ timeout: 1500 });
  }).toPass();
  // Over the slide, then away, with nothing in the slider focused.
  await slides(page).first().hover();
  await page.mouse.move(0, 799);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // Longer than the 6 s a slide is shown for.
  await page.waitForTimeout(7500);
  await expect(first).toHaveAttribute("aria-current", "true");

  await hero(page).getByRole("button", { name: "Kaydırmayı oynat" }).click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 799);
  await expect(first).toHaveAttribute("aria-current", "false", { timeout: 9000 });
});

test("the on-sale rail lists the discounted product with its percentage", async ({ page }) => {
  await page.goto("/");
  const sale = rail(page, "İndirimdekiler");
  await expect(sale.getByRole("link", { name: new RegExp(saleTitle) })).toBeVisible();
  const card = sale.getByRole("listitem").filter({ hasText: saleTitle });
  await expect(card.getByText("%20")).toBeVisible();
  // Only discounted products are in it.
  await expect(sale.getByRole("link", { name: new RegExp(title(0)) })).toHaveCount(0);
});

test("a rail pages with its side arrows and has no scrollbar", async ({ page }) => {
  await page.goto("/");
  const latest = rail(page, "Yeni gelenler");
  const prev = latest.getByRole("button", { name: "Önceki" });
  const next = latest.getByRole("button", { name: "Sonraki" });

  await expect(prev).toBeDisabled();
  await expect(next).toBeEnabled();
  await next.click();
  await expect(prev).toBeEnabled();
  await prev.click();
  await expect(prev).toBeDisabled();

  // Embla moves a transform inside a clipped box: nothing for the browser to draw a bar on.
  const viewport = latest.locator("div.overflow-hidden").first();
  await expect(viewport).toHaveCSS("overflow-x", "hidden");
});

test("a rail can be dragged with the mouse", async ({ page }) => {
  await page.goto("/");
  const latest = rail(page, "Yeni gelenler");
  await latest.scrollIntoViewIfNeeded();
  // The first list is the track; a card with several Colours has a swatch list of its own.
  const track = latest.locator("ul").first();
  const viewport = latest.locator("div.overflow-hidden").first();
  const box = await viewport.boundingBox();
  const before = (await track.boundingBox())?.x ?? 0;
  if (!box) throw new Error("rail has no box");
  const y = box.y + 80;
  await page.mouse.move(box.x + box.width - 40, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await track.boundingBox())?.x ?? before).toBeLessThan(before);
});

test("see all on the on-sale rail opens the search filtered to sale items", async ({ page }) => {
  await page.goto("/");
  await rail(page, "İndirimdekiler").getByRole("link", { name: "Tümünü gör" }).click();
  await expect(page).toHaveURL(/on_sale=true/);
  await expect(page.getByRole("link", { name: new RegExp(saleTitle) }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(title(0)) })).toHaveCount(0);
});

/** The slider's Collection ("ana-sayfa"), with the Products in the given order and status. A slug
 * is unique, so any earlier one goes first; every test removes it again. */
function setSliderCollection(status: "published" | "draft" | null, titles: string[] = []) {
  const out = runDjangoScript(`
from django.utils import timezone
from oscar.apps.catalogue.models import Product
from store_backend.catalog.models import Collection, CollectionProduct

Collection.objects.filter(slug="ana-sayfa").delete()
status = ${JSON.stringify(status ?? "")}
if status:
    c = Collection.objects.create(
        name="Ana Sayfa", slug="ana-sayfa", status=status,
        published_at=timezone.now() if status == "published" else None,
    )
    for i, t in enumerate(${JSON.stringify(titles)}):
        CollectionProduct.objects.create(collection=c, product=Product.objects.get(title=t), position=i)
print("COLLECTION SET")
`);
  if (!out.includes("COLLECTION SET")) throw new Error(out);
}

test.describe("slider Collection", () => {
  test.afterAll(() => setSliderCollection(null));
  const thumbs = (page: Page) => hero(page).getByRole("button", { name: /^Ana Sayfa / });

  test("a published Collection named ana-sayfa feeds the slider, in its order", async ({
    page,
  }) => {
    // The oldest Product first, then the newest: nothing like the newest-first default.
    setSliderCollection("published", [title(0), title(COUNT - 1)]);
    await page.goto("/");
    await expect(thumbs(page)).toHaveCount(2);
    await expect(thumbs(page).first()).toHaveAccessibleName(title(0));
    await expect(thumbs(page).nth(1)).toHaveAccessibleName(title(COUNT - 1));
  });

  test("an unpublished Collection leaves the slider on the newest Products", async ({ page }) => {
    setSliderCollection("draft", [title(0)]);
    await page.goto("/");
    await expect(thumbs(page).first()).toHaveAccessibleName(saleTitle);
    expect(await thumbs(page).count()).toBeGreaterThan(2);
  });

  test("an empty published Collection does too", async ({ page }) => {
    setSliderCollection("published", []);
    await page.goto("/");
    await expect(thumbs(page).first()).toHaveAccessibleName(saleTitle);
  });
});

test.describe("small phone", () => {
  test.use({ viewport: { width: 320, height: 700 } });

  test("all six slide pictures fit under the slider without scrolling", async ({ page }) => {
    await page.goto("/");
    await expect(slideThumbs(page)).toHaveCount(6);
    const { picture, thumbs } = await sliderBoxes(page);
    for (const thumb of thumbs) {
      expect(thumb.y).toBeGreaterThanOrEqual(picture.y + picture.height);
      expect(thumb.x).toBeGreaterThanOrEqual(0);
      expect(thumb.x + thumb.width).toBeLessThanOrEqual(320);
      // The smallest target size WCAG 2.2 accepts.
      expect(Math.min(thumb.width, thumb.height)).toBeGreaterThanOrEqual(24);
    }
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("the page never scrolls sideways and rails still page", async ({ page }) => {
    await page.goto("/");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const latest = rail(page, "Yeni gelenler");
    await latest.scrollIntoViewIfNeeded();
    await expect(latest.getByRole("button", { name: "Sonraki" })).toBeEnabled();
  });
});
