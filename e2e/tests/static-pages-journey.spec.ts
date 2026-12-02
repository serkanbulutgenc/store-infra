import { expect, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { seedOwner, seedStaff } from "../support/seed";
import { runDjangoScript } from "../support/stack";

// Store-infra #218: the whole Static pages feature in one line, and a guard on the addresses.
// Staff draft and submit a page, the Owner approves it, it opens at `/<url>`, the Owner links it
// from the Header menu and it is in the sitemap. The guard tries every top-level route of the
// apps (the Storefront, the Dashboard, the API and the SEO files) as a page address.
const run = Date.now().toString(36);
const page = {
  title: `E2E Yolculuk Sayfası ${run}`,
  slug: `e2e-yolculuk-sayfasi-${run}`,
  text: `Yolculuk sayfasının metni ${run}.`,
  menu: `Yolculuk Bağlantısı ${run}`,
};

// Every first path segment the apps answer (the route tree of the Storefront, `/admin`, `/api`).
// A new top-level route belongs here and in the backend's `RESERVED_SLUGS` (ADR 0013). `sitemap.xml`
// and `robots.txt` cannot be addresses at all: an address holds no dot.
const ROUTES = [
  "admin",
  "api",
  "ara",
  "collections",
  "hesap",
  "iletisim",
  "kampanyalar",
  "kategori",
  "media",
  "odeme",
  "search",
  "sepet",
  "siparis-onayi",
  "siparis-takip",
  "stok-bildirimi",
  "urun",
  "yasal",
];

type State = Awaited<ReturnType<typeof loginState>>;
let staffState: State;
let ownerState: State;
let owner: { email: string; password: string };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser, baseURL }) => {
  owner = seedOwner();
  staffState = await loginState(browser, baseURL, seedStaff());
  ownerState = await loginState(browser, baseURL, owner);
});

// The page and its menu link would stay on the Storefront for the other specs.
test.afterAll(() => {
  runDjangoScript(`
from store_backend.services import static_pages
from store_backend.shop.models import MenuItem, StaticPage
from store_backend.users.models import User

actor = User.objects.get(email=${JSON.stringify(owner.email)})
MenuItem.objects.filter(label__contains=${JSON.stringify(run)}).delete()
for p in StaticPage.objects.filter(title__contains=${JSON.stringify(run)}, is_required=False):
    static_pages.delete(actor, p.key)
print("CLEANED")
`);
});

test("a Staff page is approved, opens at its URL, is linked from the menu and is in the sitemap", async ({
  browser,
  baseURL,
}) => {
  const staffContext = await browser.newContext({
    baseURL,
    storageState: staffState,
    locale: "tr-TR",
  });
  const sp = await staffContext.newPage();
  await sp.goto("/admin/pages");
  await sp.getByRole("link", { name: "Yeni sayfa" }).click();
  await sp.getByLabel("Başlık").fill(page.title);
  await sp.getByLabel("Adres").fill(page.slug);
  await sp.getByRole("button", { name: "Taslak oluştur" }).click();
  await expect(sp.getByRole("heading", { name: page.title })).toBeVisible();
  await sp.getByLabel("Metin (Markdown)").fill(page.text);
  await sp.getByRole("button", { name: "Taslağı kaydet" }).click();
  await expect(sp.getByText("Taslak kaydedildi.").first()).toBeVisible();
  await sp.getByRole("button", { name: "Onaya gönder" }).click();
  await expect(sp.getByText("Onaya gönderildi.").first()).toBeVisible();
  await staffContext.close();

  const ownerContext = await browser.newContext({
    baseURL,
    storageState: ownerState,
    locale: "tr-TR",
  });
  const op = await ownerContext.newPage();
  await op.goto("/admin/approvals");
  await op.getByRole("button", { name: `${page.title} incele` }).click();
  await op.getByRole("dialog").getByRole("button", { name: "Onayla" }).click();
  await expect(op.getByText("Onaylandı.").first()).toBeVisible();

  // The Owner links the page from the Header menu: it is one of the menu builder's targets.
  await op.goto("/admin/menus");
  await op.getByRole("button", { name: "Öğe ekle" }).click();
  const dialog = op.getByRole("dialog");
  await dialog.getByLabel("Hedef türü").selectOption({ label: "Sayfa" });
  await dialog.getByLabel("Sayfa ara").fill(page.title);
  await dialog.getByRole("button", { name: page.title }).click();
  await dialog.getByLabel(/^Ad/).fill(page.menu);
  await dialog.getByRole("button", { name: "Ekle" }).click();
  await op.getByRole("button", { name: "Kaydet", exact: true }).click();
  await expect(op.getByText("Menü kaydedildi ve yayında.").first()).toBeVisible();
  await ownerContext.close();

  const visitor = await browser.newContext({ baseURL, locale: "tr-TR" });
  const vp = await visitor.newPage();
  await vp.goto("/");
  const link = vp
    .getByRole("navigation", { name: "Kategoriler", exact: true })
    .getByRole("link", { name: page.menu });
  await expect(link).toHaveAttribute("href", `/${page.slug}`);
  await link.click();
  await expect(vp).toHaveURL(`/${page.slug}`);
  await expect(vp.getByText(page.text)).toBeVisible();

  const sitemap = await vp.request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).toMatch(new RegExp(`<loc>[^<]*/${page.slug}</loc>`));
  await visitor.close();
});

test("no page can take an address the apps use", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: ownerState, locale: "tr-TR" });
  const op = await context.newPage();
  for (const route of ROUTES) {
    await op.goto("/admin/pages/new");
    await op.getByLabel("Başlık").fill(`E2E Rezerve ${route} ${run}`);
    await op.getByLabel("Adres").fill(route);
    await op.getByRole("button", { name: "Taslak oluştur" }).click();
    await expect(op.getByText("Bu adres sistem tarafından kullanılıyor."), route).toBeVisible();
    // Still on the form: no draft was made.
    await expect(op).toHaveURL(/\/admin\/pages\/new$/);
  }
  await context.close();
});
