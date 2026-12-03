import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { solidPng } from "../support/images";
import { seedOwner, seedStaff } from "../support/seed";
import { runDjangoScript } from "../support/stack";

// Store-infra #233, the Content blocks journey (spec #224): Staff build a page with "Blok ekle" and
// an image, the Owner previews and approves it, and a Shopper on a phone uses it. A Required page's
// editor takes images but offers no blocks.
const run = Date.now().toString(36);
const title = `E2E Blok Sayfası ${run}`;
const slug = `e2e-blok-sayfasi-${run}`;
const REQUIRED = "privacy_notice";
// The templates' placeholder words, and what Staff type over them.
const words = [
  ["Sekme 1", "Kargo"],
  ["Sekme 2", "İade"],
  ["İlk sekmenin metni", `Kargo iki günde çıkar ${run}.`],
  ["İkinci sekmenin metni", `İade süresi on dört gün ${run}.`],
  ["Soru başlığı", "Kargo ne zaman gelir?"],
  ["Yanıt metni", `Üç iş günü içinde ${run}.`],
  ["Düğme yazısı", "Giriş sayfasına git"],
  ['href="/"', 'href="/hesap/giris"'],
  ["görsel açıklaması", "Depo rafı"],
] as const;
const text = { shipping: words[2][1], returns: words[3][1], answer: words[5][1] };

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

// A live page would stay on the Storefront and in the Owner's list for the other specs.
test.afterAll(() => {
  runDjangoScript(`
from store_backend.services import static_pages
from store_backend.shop.models import StaticPage
from store_backend.users.models import User

actor = User.objects.get(email=${JSON.stringify(owner.email)})
for p in StaticPage.objects.filter(title__contains=${JSON.stringify(run)}, is_required=False):
    static_pages.delete(actor, p.key)
print("CLEANED")
`);
});

async function as(browser: Browser, baseURL: string | undefined, state: State) {
  const context = await browser.newContext({ baseURL, storageState: state, locale: "tr-TR" });
  return { context, page: await context.newPage() };
}

const textBox = (page: Page) => page.getByLabel("Metin (Markdown)");

/** Pick from "Blok ekle" with the cursor at the end of the text. */
async function addBlock(page: Page, ...items: string[]) {
  await textBox(page).press("Control+End");
  await page.getByRole("button", { name: "Blok ekle" }).click();
  for (const name of items) await page.getByRole("menuitem", { name, exact: true }).click();
  await expect(textBox(page)).toBeFocused();
}

/** The page as the preview and the Storefront both draw it: use every block. */
async function useBlocks(page: Page, scope: Locator | Page) {
  await expect(scope.getByText(text.shipping)).toBeVisible();
  await expect(scope.getByText(text.returns)).toBeHidden();
  await scope.getByRole("tab", { name: "İade" }).click();
  await expect(scope.getByText(text.returns)).toBeVisible();
  await expect(scope.getByText(text.shipping)).toBeHidden();

  await expect(scope.getByText(text.answer)).toBeHidden();
  await scope.getByText("Kargo ne zaman gelir?").click();
  await expect(scope.getByText(text.answer)).toBeVisible();

  // The uploaded file is really served, not only referenced.
  const image = scope.getByRole("img", { name: "Depo rafı" });
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(900);
  // Nothing of the block syntax shows.
  await expect(scope.getByText(/:::|::button/)).toHaveCount(0);
}

test("Staff build a page from blocks and an image, and send it for approval", async ({
  browser,
  baseURL,
}) => {
  const staff = await as(browser, baseURL, staffState);
  const sp = staff.page;
  await sp.goto("/admin/pages/new");
  await sp.getByLabel("Başlık").fill(title);
  await sp.getByLabel("Adres").fill(slug);
  await sp.getByRole("button", { name: "Taslak oluştur" }).click();
  await expect(sp.getByRole("heading", { name: title })).toBeVisible();

  await addBlock(sp, "Sekmeler");
  await addBlock(sp, "Açılır bölüm");
  await addBlock(sp, "Düğme", "Simgesiz");
  // The picture goes at the end, after the button.
  await textBox(sp).press("Control+End");
  await sp.getByLabel("Görsel dosyası seç").setInputFiles({
    name: "depo.png",
    mimeType: "image/png",
    buffer: solidPng(900, 600, [90, 120, 160]),
  });
  await expect(textBox(sp)).toHaveValue(/!\[görsel açıklaması\]\(.*\/media\/description\/.+\.png\)/);
  await expect(sp.getByText("1 görselin açıklaması (alt metni) eksik.")).toBeVisible();

  let body = await textBox(sp).inputValue();
  for (const [placeholder, typed] of words) {
    expect(body).toContain(placeholder);
    body = body.replace(placeholder, typed);
  }
  await textBox(sp).fill(body);
  await expect(sp.getByText(/görselin açıklaması/)).toHaveCount(0);

  await sp.getByRole("button", { name: "Taslağı kaydet" }).click();
  await expect(sp.getByText("Taslak kaydedildi.").first()).toBeVisible();
  await sp.getByRole("button", { name: "Onaya gönder" }).click();
  await expect(sp.getByText("Onaya gönderildi.").first()).toBeVisible();
  await staff.context.close();
});

test("the Owner previews the page and approves it", async ({ browser, baseURL }) => {
  const own = await as(browser, baseURL, ownerState);
  const op = own.page;
  await op.goto("/admin/approvals");
  await op.getByRole("button", { name: `${title} incele` }).click();
  const dialog = op.getByRole("dialog");
  // The raw text comes first.
  await expect(dialog).toContainText(":::::tabs");
  await dialog.getByRole("button", { name: "Önizleme" }).click();
  const waiting = dialog.getByRole("region", { name: "Bekleyen" });
  await useBlocks(op, waiting);
  await expect(waiting.getByRole("link", { name: "Giriş sayfasına git" })).toBeVisible();
  // A first draft has nothing live to compare with.
  await expect(dialog.getByRole("region", { name: "Yayındaki" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Onayla" }).click();
  await expect(op.getByText("Onaylandı.").first()).toBeVisible();
  await own.context.close();
});

test("a Shopper on a phone uses the tabs, the collapsible and the button", async ({
  browser,
  baseURL,
}) => {
  // No `isMobile`: it would widen the layout to fit, and hide a sideways overflow.
  const phone = await browser.newContext({
    baseURL,
    locale: "tr-TR",
    viewport: { width: 375, height: 740 },
    hasTouch: true,
  });
  const page = await phone.newPage();
  await page.goto(`/${slug}`);
  await useBlocks(page, page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByRole("link", { name: "Giriş sayfasına git" }).click();
  await expect(page).toHaveURL(/\/hesap\/giris/);
  await phone.close();
});

test("a Required page's editor takes images but has no blocks", async ({ browser, baseURL }) => {
  const own = await as(browser, baseURL, ownerState);
  await own.page.goto(`/admin/pages/${REQUIRED}`);
  await expect(own.page.getByRole("button", { name: "Metne görsel ekle" })).toBeEnabled();
  await expect(own.page.getByRole("button", { name: "Blok ekle" })).toHaveCount(0);
  await own.context.close();
});
