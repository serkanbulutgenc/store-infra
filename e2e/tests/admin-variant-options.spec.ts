import { expect, type Page, test } from "@playwright/test";
import { tab, useStaffLogin } from "../support/auth";
import { runDjangoScript } from "../support/stack";

// Store-infra #352: Variants are made from the class's Options, and Photos are tagged with a value
// of the Photo-changing Option. The class has Renk (changes Photos) and a Kumaş Option, so nothing
// here is a colour and size.
test.describe.configure({ mode: "serial" });

let product: { id: number; title: string; siyah: string; mavi: string };

function seed() {
  const run = Date.now().toString(36);
  const title = `Kumaşlı ${run}`;
  const script = `
import io, json
from django.core.files.uploadedfile import SimpleUploadedFile
from oscar.apps.catalogue.models import ProductClass
from PIL import Image
from store_backend.catalog.models import ClassOption, Option, OptionMeaning, OptionValue, ProductClassProfile
from store_backend.services import catalog, media, options
from store_backend.users.models import User

siyah = catalog.create_colour("Zy Siyah ${run}", "#000001")
mavi = catalog.create_colour("Zy Mavi ${run}", "#0000ff")
kumas = Option.objects.create(name="Kumaş ${run}", meaning=OptionMeaning.MATERIAL)
for position, name in enumerate(["Pamuk", "Keten"]):
    OptionValue.objects.create(option=kumas, name=name, code=name[:3].upper(), sort_order=position)
klass = ProductClass.objects.create(name="Kumaşlı ${run}")
ProductClassProfile.objects.create(product_class=klass, size_scheme="one_size", default_kdv_rate="10.00")
ClassOption.objects.filter(product_class=klass).delete()
ClassOption.objects.create(product_class=klass, option=options.colour_option(), position=0, changes_photos=True)
ClassOption.objects.create(product_class=klass, option=kumas, position=1)
product = catalog.create_product(
    title=${JSON.stringify(title)},
    product_class=klass,
    category=catalog.create_category("E2E Kumaş ${run}"),
    shelf_price="100.00",
)
actor = User.objects.create(email="e2e-fabric-${run}@example.com", is_staff=True)
buf = io.BytesIO()
Image.new("RGB", (900, 1200), (30, 30, 200)).save(buf, "PNG")
media.process(media.upload(actor, product, SimpleUploadedFile("p.png", buf.getvalue(), "image/png")).pk)
print("SEEDED " + json.dumps({"id": product.id, "siyah": siyah.name, "mavi": mavi.name}))
`;
  const out = runDjangoScript(script);
  const match = out.match(/SEEDED (\{.*\})/);
  if (!match?.[1]) throw new Error(`seeding failed (see api container logs):\n${out}`);
  const found = JSON.parse(match[1]) as { id: number; siyah: string; mavi: string };
  return { ...found, title };
}

useStaffLogin(["manage_product_photos", "adjust_stock"], () => {
  product = seed();
});

async function openVariants(page: Page) {
  await page.goto(`/admin/products/${product.id}`);
  await tab(page, "Varyantlar").click();
}

test("the generator combines the values of every Option of the class", async ({ page }) => {
  await openVariants(page);
  await page.getByRole("button", { name: "Toplu oluştur" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Her seçenekten en az bir değer seçin")).toBeVisible();

  await dialog.getByLabel(product.siyah).check();
  await dialog.getByLabel(product.mavi).check();
  await dialog.getByLabel("Pamuk").check();
  await dialog.getByLabel("Keten").check();
  await expect(dialog.getByText("4 yeni varyant oluşturulacak, 0 mevcut atlanacak.")).toBeVisible();
  await dialog.getByRole("button", { name: "Oluştur" }).click();
  await expect(page.getByText("4 varyant eklendi.")).toBeVisible();

  const rows = page.getByRole("row").filter({ hasText: "AUR-" });
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: product.mavi }).filter({ hasText: "Keten" })).toHaveCount(1);
});

test("a single Variant takes one value of each Option and the same values twice are refused", async ({ page }) => {
  await openVariants(page);

  await page.getByRole("button", { name: "Varyant ekle" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Renk$/).selectOption({ label: product.siyah });
  await dialog.getByLabel(/^Kumaş/).selectOption({ label: "Pamuk" });
  await dialog.getByRole("button", { name: "Kaydet" }).click();
  await expect(dialog.getByText("Bu değer birleşimi zaten var.")).toBeVisible();
});

test("the stock grid has the last Option's values as columns", async ({ page }) => {
  await openVariants(page);
  await page.getByRole("button", { name: "Stok tablosu" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("columnheader", { name: "Pamuk" })).toBeVisible();
  await expect(dialog.getByRole("columnheader", { name: "Keten" })).toBeVisible();
  await expect(dialog.getByRole("rowheader", { name: product.siyah })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: `${product.mavi} Keten stok` })).toBeVisible();
});

test("a Photo is tagged with a value of the Photo-changing Option", async ({ page }) => {
  await page.goto(`/admin/products/${product.id}?tab=photos`);
  const tag = page.getByLabel("etiketi, fotoğraf 1");
  await tag.selectOption({ label: product.mavi });
  await expect(tag).toHaveValue(/\d+/);

  await page.reload();
  await expect(page.getByLabel("etiketi, fotoğraf 1")).toHaveText(new RegExp(product.mavi));
  await expect(page.getByLabel("etiketi, fotoğraf 1").locator("option:checked")).toHaveText(product.mavi);
});
