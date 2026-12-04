import { type Browser, expect, type Page, test } from "@playwright/test";
import { loginState } from "../support/auth";
import { seedOwner, seedStaff } from "../support/seed";
import { runDjangoScript } from "../support/stack";

// Store-infra #216: Staff write Static pages in the Dashboard's "Sayfalar" and the Owner decides
// from the approval queue. A new page goes live only when the Owner approves it; a Staff edit of a
// live page waits as a pending change while the live text stays on the Storefront; a rejection
// shows its reason to Staff. Staff may set the address only before the first publish, and the
// Required pages are the Owner's alone.
const run = Date.now().toString(36);
const page = {
  title: `E2E Personel Sayfası ${run}`,
  slug: `e2e-personel-sayfasi-${run}`,
  text: `Bu sayfanın ilk metni ${run}.`,
  edited: `Bu sayfanın yeni metni ${run}.`,
  rejectedEdit: `Reddedilecek metin ${run}.`,
  reason: `Yazım hataları var ${run}`,
};
const withdrawn = { title: `E2E Geri Çekilen Sayfa ${run}`, text: `Geri çekilecek metin ${run}.` };
const REQUIRED = "privacy_notice";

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

/** Open one waiting item from the Owner's queue; `title` is the row's title. */
async function review(owner: Page, title: string) {
  await owner.goto("/admin/approvals");
  await owner.getByRole("button", { name: `${title} incele` }).click();
  return owner.getByRole("dialog");
}

test("a Staff page goes live at its address only once the Owner approves it", async ({
  browser,
  baseURL,
}) => {
  const staff = await as(browser, baseURL, staffState);
  const sp = staff.page;
  await sp.goto("/admin");
  await sp.getByRole("link", { name: "Sayfalar", exact: true }).first().click();
  await expect(sp).toHaveURL(/\/admin\/pages(\?|$)/);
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
  await expect(sp.getByText("Onay bekliyor").first()).toBeVisible();
  // Waiting for approval, Staff cannot edit it, and have no way to publish or delete it.
  await expect(sp.getByLabel("Metin (Markdown)")).toBeDisabled();
  await expect(sp.getByRole("button", { name: "Yayınla" })).toHaveCount(0);
  await expect(sp.getByRole("button", { name: "Sil" })).toHaveCount(0);
  await staff.context.close();

  // Waiting for approval, the page is not on the Storefront.
  const visitor = await browser.newContext({ baseURL, locale: "tr-TR" });
  const vp = await visitor.newPage();
  expect((await vp.goto(`/${page.slug}`))?.status()).toBe(404);

  const own = await as(browser, baseURL, ownerState);
  const dialog = await review(own.page, page.title);
  await expect(dialog).toContainText("Sayfa");
  await expect(dialog).toContainText(page.text);
  await dialog.getByRole("button", { name: "Onayla" }).click();
  await expect(own.page.getByText("Onaylandı.").first()).toBeVisible();
  await expect(own.page.getByRole("button", { name: `${page.title} incele` })).toHaveCount(0);
  await own.context.close();

  await vp.goto(`/${page.slug}`);
  // The Storefront shows the text; the title is the document's title.
  await expect(vp).toHaveTitle(new RegExp(`^${page.title} \\|`));
  await expect(vp.getByText(page.text)).toBeVisible();
  await visitor.close();
});

test("a Staff edit of a live page stays hidden until the Owner approves it, and its address is the Owner's", async ({
  browser,
  baseURL,
}) => {
  const staff = await as(browser, baseURL, staffState);
  const sp = staff.page;
  await sp.goto("/admin/pages?size=100");
  await sp.getByRole("link", { name: page.title, exact: true }).click();
  await expect(sp.getByText("sahibin onayına gider").first()).toBeVisible();
  // Published once, the address is read-only for Staff.
  await expect(sp.getByRole("button", { name: "Adresi değiştir" })).toHaveCount(0);
  await expect(sp.getByText("Adresi yalnızca sahip değiştirebilir.")).toBeVisible();
  await sp.getByLabel("Metin (Markdown)").fill(page.edited);
  await sp.getByRole("button", { name: "Değişikliği onaya gönder" }).click();
  await expect(sp.getByText("Değişiklik onaya gönderildi.").first()).toBeVisible();
  await expect(sp.getByRole("heading", { name: "Bekleyen değişiklik" })).toBeVisible();
  await staff.context.close();

  // The live version is still what the Storefront shows.
  const visitor = await browser.newContext({ baseURL, locale: "tr-TR" });
  const vp = await visitor.newPage();
  await vp.goto(`/${page.slug}`);
  await expect(vp.getByText(page.text)).toBeVisible();
  await expect(vp.getByText(page.edited)).toHaveCount(0);

  // The Owner sees live and waiting side by side, with the changed field marked.
  const own = await as(browser, baseURL, ownerState);
  const dialog = await review(own.page, page.title);
  await expect(dialog).toContainText("Yayındaki sürümde değişiklik");
  const changed = dialog.locator('tr[data-changed="true"]');
  await expect(changed).toHaveCount(1);
  await expect(changed).toContainText(page.text);
  await expect(changed).toContainText(page.edited);
  await dialog.getByRole("button", { name: "Onayla" }).click();
  await expect(own.page.getByText("Onaylandı.").first()).toBeVisible();
  await own.context.close();

  await vp.reload();
  await expect(vp.getByText(page.edited)).toBeVisible();
  await expect(vp.getByText(page.text)).toHaveCount(0);
  await visitor.close();
});

test("a rejected edit shows its reason to Staff and the live text stays", async ({
  browser,
  baseURL,
}) => {
  const staff = await as(browser, baseURL, staffState);
  const sp = staff.page;
  await sp.goto("/admin/pages?size=100");
  await sp.getByRole("link", { name: page.title, exact: true }).click();
  await sp.getByLabel("Metin (Markdown)").fill(page.rejectedEdit);
  await sp.getByRole("button", { name: "Değişikliği onaya gönder" }).click();
  await expect(sp.getByText("Değişiklik onaya gönderildi.").first()).toBeVisible();
  // Nothing was rejected yet, so no reason is shown.
  await expect(sp.getByText(/^Reddedildi:/)).toHaveCount(0);

  const own = await as(browser, baseURL, ownerState);
  const dialog = await review(own.page, page.title);
  await dialog.getByLabel(/Gerekçe/).fill(page.reason);
  await dialog.getByRole("button", { name: "Reddet" }).click();
  await expect(own.page.getByText("Reddedildi.").first()).toBeVisible();
  await own.context.close();

  await sp.reload();
  await expect(sp.getByText("Yayında").first()).toBeVisible();
  await expect(sp.getByRole("heading", { name: "Bekleyen değişiklik" })).toHaveCount(0);
  await expect(sp.getByText(`Reddedildi: ${page.reason}`)).toBeVisible();
  await staff.context.close();

  const visitor = await browser.newContext({ baseURL, locale: "tr-TR" });
  const vp = await visitor.newPage();
  await vp.goto(`/${page.slug}`);
  await expect(vp.getByText(page.edited)).toBeVisible();
  await expect(vp.getByText(page.rejectedEdit)).toHaveCount(0);
  await visitor.close();
});

test("Staff take a page back from approval and it is a draft again", async ({
  browser,
  baseURL,
}) => {
  const staff = await as(browser, baseURL, staffState);
  const sp = staff.page;
  await sp.goto("/admin/pages/new");
  await sp.getByLabel("Başlık").fill(withdrawn.title);
  await sp.getByRole("button", { name: "Taslak oluştur" }).click();
  await expect(sp.getByRole("heading", { name: withdrawn.title })).toBeVisible();
  // An empty draft cannot be sent: the Owner has nothing to read.
  await sp.getByRole("button", { name: "Onaya gönder" }).click();
  await expect(sp.getByText("Onaya göndermek için metin gerekli.")).toBeVisible();
  await sp.getByLabel("Metin (Markdown)").fill(withdrawn.text);
  await sp.getByRole("button", { name: "Taslağı kaydet" }).click();
  await expect(sp.getByText("Taslak kaydedildi.").first()).toBeVisible();
  await sp.getByRole("button", { name: "Onaya gönder" }).click();
  await expect(sp.getByText("Onaya gönderildi.").first()).toBeVisible();
  await sp.getByRole("button", { name: "Geri çek" }).click();
  await expect(sp.getByText("Geri çekildi.").first()).toBeVisible();
  await expect(sp.getByText("Taslak", { exact: true }).first()).toBeVisible();
  await expect(sp.getByLabel("Metin (Markdown)")).toBeEnabled();
  await staff.context.close();

  const own = await as(browser, baseURL, ownerState);
  await own.page.goto("/admin/approvals");
  await expect(own.page.getByRole("button", { name: `${withdrawn.title} incele` })).toHaveCount(0);
  await own.context.close();
});

test("a Required page is read-only for Staff", async ({ browser, baseURL }) => {
  const staff = await as(browser, baseURL, staffState);
  const sp = staff.page;
  await sp.goto(`/admin/pages/${REQUIRED}`);
  await expect(sp.getByText("Zorunlu sayfayı yalnızca sahip düzenleyebilir.")).toBeVisible();
  await expect(sp.getByLabel("Başlık")).toBeDisabled();
  await expect(sp.getByLabel("Metin (Markdown)")).toBeDisabled();
  await expect(sp.getByRole("button", { name: "Adresi değiştir" })).toHaveCount(0);
  await expect(sp.getByRole("button", { name: /yayınla|onaya gönder|kaydet/i })).toHaveCount(0);
  await staff.context.close();
});
