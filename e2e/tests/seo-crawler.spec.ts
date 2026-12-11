import { expect, test } from "@playwright/test";
import { runDjangoScript } from "../support/stack";

// Store-infra #302: what a crawler receives. A numbered-size Variant link taken from the Google
// feed opens on that Variant (colour, size, price, stock, in the server-rendered page and in the
// browser), and the feed's links and the sitemap's addresses start with the configured public
// address (STOREFRONT_URL), not the backend's `localhost:3000` default.
const run = Date.now().toString(36);
const title = `E2E Ayakkabı ${run}`;
const slug = `e2e-ayakkabi-${run}`;

// The address the stack was configured with (compose.dev.yaml sets it to the Caddy port).
let publicAddress: string;
let feed: string;
let sitemap: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const out = runDjangoScript(`
import io
from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.contrib.auth.models import Group
from oscar.apps.catalogue.models import ProductClass
from PIL import Image
from store_backend.catalog.models import ProductProfile, ProductStatus
from store_backend.services import catalog, media
from store_backend.users.models import User

actor = User(email="e2e-seo-${run}@example.com", is_staff=True)
actor.set_unusable_password()
actor.save()
actor.groups.add(Group.objects.get(name="Staff"))
colour = catalog.create_colour("${run.slice(-3).toUpperCase()} Lacivert ${run}", "#000080")
category = catalog.create_category("E2E SEO ${run}")
brand = catalog.create_brand("E2E Marka ${run}")
product = catalog.create_product(
    title=${JSON.stringify(title)},
    product_class=ProductClass.objects.get(name="Ayakkabı"),
    category=category,
    shelf_price="100.00",
)
product.description = "Deri ayakkabı."
product.save()
catalog.create_variant(product, colour=colour, size="38", stock=7, price_override="120.00")
catalog.create_variant(product, colour=colour, size="40", stock=3, price_override="140.00")
buf = io.BytesIO()
Image.new("RGB", (900, 1200), (0, 0, 128)).save(buf, "PNG")
photo = media.upload(actor, product, SimpleUploadedFile("p.png", buf.getvalue(), "image/png"))
media.process(photo.pk)
ProductProfile.objects.filter(product=product).update(
    status=ProductStatus.PUBLISHED, brand=brand, gender="female", age_group="adult", slug=${JSON.stringify(slug)}
)
print("SEEDED " + settings.STOREFRONT_URL.rstrip("/"))
`);
  const match = out.match(/SEEDED (\S+)/);
  if (!match?.[1]) throw new Error(`seeding failed (see api container logs):\n${out}`);
  publicAddress = match[1];
  const feedResponse = await request.get("/feeds/google.xml");
  expect(feedResponse.status()).toBe(200);
  feed = await feedResponse.text();
  const sitemapResponse = await request.get("/sitemap.xml");
  expect(sitemapResponse.status()).toBe(200);
  sitemap = await sitemapResponse.text();
});

test.afterAll(() => {
  runDjangoScript(`
from oscar.apps.catalogue.models import Product
Product.objects.filter(title=${JSON.stringify(title)}).delete()
print("CLEANED")
`);
});

/** The link of the feed item whose size is `size` for the seeded Product. */
function feedLink(size: string): string {
  const items = feed.split("<item>").filter((i) => i.includes(`<g:title>${title}`));
  const item = items.find((i) => i.includes(`<g:size>${size}</g:size>`));
  if (!item) throw new Error(`no feed item for size ${size}`);
  const link = item.match(/<g:link>([^<]+)<\/g:link>/)?.[1];
  if (!link) throw new Error("feed item has no link");
  return link.replaceAll("&amp;", "&");
}

test("a numbered-size link from the feed opens on that Variant", async ({ page, request }) => {
  const link = feedLink("40");
  // One `o<Option id>=<value id>` parameter per Option (`option=` means Attribute choices).
  expect(link).toMatch(/[?&]o\d+=\d+&o\d+=\d+/);
  // Fetch it through the stack's own port: the configured address is only a prefix here.
  const path = link.slice(publicAddress.length);

  // A crawler: the server-rendered HTML, no JavaScript.
  const html = await (await request.get(path)).text();
  expect(html).toMatch(/140,00/);
  expect(html).not.toMatch(/120,00/);

  // A Shopper: size 40 is picked and shows the price of size 40.
  await page.goto(path);
  await expect(page.getByRole("button", { name: "40", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "38", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText(/140,00/).first()).toBeVisible();
});

test("feed links and sitemap addresses use the configured public address", async () => {
  const feedUrls = [...feed.matchAll(/<g:(?:link|image_link|additional_image_link)>([^<]+)</g)].map((m) => m[1] as string);
  expect(feedUrls.length).toBeGreaterThan(0);
  const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1] as string);
  expect(sitemapUrls.length).toBeGreaterThan(0);
  for (const url of [...feedUrls, ...sitemapUrls]) {
    expect(url.startsWith(`${publicAddress}/`)).toBe(true);
  }
  expect(feed).not.toContain("localhost:3000");
  expect(sitemap).not.toContain("localhost:3000");
});
