import { expect, type Page, test } from "@playwright/test";
import { type Seed, seedOwner, seedShop, seedStockAlertShop, setStockAlerts } from "../support/seed";
import { runDjangoScript } from "../support/stack";
import { addToBasket, pickSoldOutSize } from "../support/storefront";

// Store-infra #214: Static pages open at `/<url>` on the Storefront. The four Required pages it
// links to by itself get new URLs for this spec, so a hardcoded address cannot pass.
test.describe.configure({ mode: "serial" });

const run = Date.now().toString(36);
const KEYS = [
  "privacy_notice",
  "returns_withdrawal",
  "distance_sales_contract",
  "pre_information_form",
] as const;
type Key = (typeof KEYS)[number];

const renamed = Object.fromEntries(
  KEYS.map((key) => [key, `e2e-${key.replaceAll("_", "-")}-${run}`]),
) as Record<Key, string>;

let shop: Seed;
let owner: { email: string; password: string };
let original: Record<Key, { slug: string; title: string }>;

function changeSlugs(slugs: Record<string, string>) {
  const out = runDjangoScript(`
from store_backend.services import static_pages
from store_backend.users.models import User

actor = User.objects.get(email=${JSON.stringify(owner.email)})
for key, slug in ${JSON.stringify(slugs)}.items():
    if static_pages.slug_of(key) != slug:
        static_pages.change_slug(actor, key, slug)
print("CHANGED")
`);
  if (!out.includes("CHANGED")) throw new Error(`could not change page URLs:\n${out}`);
}

test.beforeAll(() => {
  shop = seedShop();
  owner = seedOwner();
  const out = runDjangoScript(`
import json
from store_backend.services import static_pages

print("PAGES " + json.dumps({key: {"slug": static_pages.slug_of(key), "title": static_pages.current(key).title} for key in ${JSON.stringify(KEYS)}}))
`);
  const match = out.match(/PAGES (\{.*\})/);
  if (!match?.[1]) throw new Error(out);
  original = JSON.parse(match[1]);
  changeSlugs(renamed);
});

// Put the pages back on their own URLs, where later specs and the footer expect them.
test.afterAll(() => {
  setStockAlerts(false);
  if (original) changeSlugs(Object.fromEntries(KEYS.map((key) => [key, original[key].slug])));
});

test("a page opens at its URL with its version", async ({ page }) => {
  const response = await page.goto(`/${renamed.privacy_notice}`);

  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: original.privacy_notice.title })).toBeVisible();
  await expect(page.getByRole("main").getByText(/Sürüm \d+/)).toBeVisible();
  await expect(page).toHaveTitle(`${original.privacy_notice.title} | Auraa Giyim`);
});

test("old addresses redirect permanently", async ({ request, baseURL }) => {
  const redirectOf = async (path: string) => {
    const response = await request.get(path, { maxRedirects: 0 });
    const location = response.headers().location ?? "";
    return { status: response.status(), to: new URL(location, baseURL).pathname };
  };
  const current = { status: 301, to: `/${renamed.privacy_notice}` };

  // An earlier URL, and the old `/yasal` form of both the earlier and the current one.
  expect(await redirectOf(`/${original.privacy_notice.slug}`)).toEqual(current);
  expect(await redirectOf(`/yasal/${original.privacy_notice.slug}`)).toEqual(current);
  expect(await redirectOf(`/yasal/${renamed.privacy_notice}`)).toEqual(current);
  // There is no index of pages.
  expect(await redirectOf("/yasal")).toEqual({ status: 301, to: "/" });
});

test("an unknown address is not found", async ({ page }) => {
  for (const path of [`/e2e-yok-${run}`, `/yasal/e2e-yok-${run}`]) {
    const response = await page.goto(path);

    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
  }
});

test("the Storefront's own routes are not read as page URLs", async ({ page }) => {
  for (const path of [
    "/sepet",
    "/odeme",
    "/ara",
    "/iletisim",
    "/kampanyalar",
    "/siparis-takip",
    "/hesap/giris",
    "/admin/login",
  ]) {
    const response = await page.goto(path);

    expect(response?.status(), path).toBe(200);
    await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" }), path).toHaveCount(0);
  }
});

const mainLink = (page: Page, name: string) => page.getByRole("main").getByRole("link", { name });

test("checkout links go to each Required page's current URL", async ({ page }) => {
  await addToBasket(page, shop);
  await page.goto("/odeme");

  for (const [name, key] of [
    ["Gizlilik ve KVKK aydınlatma metni", "privacy_notice"],
    ["Ayrıntılar", "returns_withdrawal"],
    ["Mesafeli satış sözleşmesini", "distance_sales_contract"],
    ["ön bilgilendirme formunu", "pre_information_form"],
  ] as const) {
    await expect(mainLink(page, name)).toHaveAttribute("href", `/${renamed[key]}`);
  }
});

test("the stock alert's privacy link goes to the page's current URL", async ({ page }) => {
  const soldOut = seedStockAlertShop();
  setStockAlerts(true);
  await pickSoldOutSize(page, soldOut.slug);
  await page.getByRole("button", { name: "Haber ver", exact: true }).click();

  await expect(mainLink(page, "Gizlilik ve KVKK aydınlatma metni")).toHaveAttribute(
    "href",
    `/${renamed.privacy_notice}`,
  );
});

test("a page republished during checkout must be accepted again", async ({ page }) => {
  await addToBasket(page, shop);
  await page.goto("/odeme", { waitUntil: "networkidle" });
  await page.getByLabel("Ad soyad").fill("E2E Alıcı");
  await page.getByLabel("E-posta", { exact: true }).fill(`e2e-page-${run}@example.com`);
  await page.getByLabel("Telefon").fill("0532 123 45 67");
  await page.getByLabel("İl", { exact: true }).fill("İstanbul");
  await page.getByLabel("İlçe", { exact: true }).fill("Kadıköy");
  await page.getByLabel("Mahalle", { exact: true }).fill("Caferağa");
  await page.getByLabel("Cadde, sokak, bina ve daire no").fill("Moda Caddesi No 1 Daire 2");
  await page.getByRole("radio", { name: /Kapıda ödeme/ }).check();
  await page.getByLabel(/Kapıda ödeme bedeli olan/).check();
  const accept = page.getByLabel(/Mesafeli satış sözleşmesini/);
  await accept.check();

  // The next version, written directly: the service that saves one differs between the old and
  // new Admin APIs. A version cannot be removed, so this is for a throwaway stack only.
  const out = runDjangoScript(`
from store_backend.services import static_pages
from store_backend.shop.models import StaticPageVersion

seen = static_pages.current("privacy_notice")
StaticPageVersion.objects.create(page=seen.page, version=seen.version + 1, title=seen.title, body=seen.body + "\\n\\nE2E ${run}")
print("REPUBLISHED")
`);
  if (!out.includes("REPUBLISHED")) throw new Error(out);

  const place = page.getByRole("button", { name: /Siparişi onayla/ });
  await place.click();
  await expect(page.getByText("Yasal metinler güncellendi")).toBeVisible();
  await expect(accept).not.toBeChecked();

  // Accepting again sends the new versions, so the order goes through.
  await accept.check();
  await place.click();
  await expect(page).toHaveURL(/\/siparis-onayi/);
});
