import { expect, test } from "@playwright/test";
import { useStaffLogin } from "../support/auth";
import { seedProduct } from "../support/seed";
import { runDjangoScript } from "../support/stack";

// A batch approval applies per Review (store-backend ADR 0015): one the Shopper deletes after
// it was ticked fails on its own; the other is published all the same.
const run = Date.now().toString(36);
const stays = `e2e-review-stays-${run}@example.com`;
const goes = `e2e-review-goes-${run}@example.com`;
let title: string;

useStaffLogin([], () => {
  const product = seedProduct({ name: `E2E Yorum ${run}` });
  title = product.title;
  // Dated long ago: the pending queue is oldest first, so these are on its first page.
  const out = runDjangoScript(`
from datetime import UTC, datetime
from store_backend.shop.models import Review
from store_backend.users.models import User

for email in ${JSON.stringify([stays, goes])}:
    user = User.objects.create(email=email)
    review = Review.objects.create(user=user, product_id=${product.id}, stars=4, body="Güzel.", status="pending")
    Review.objects.filter(pk=review.pk).update(created_at=datetime(2000, 1, 1, tzinfo=UTC))
print("SEEDED")
`);
  if (!out.includes("SEEDED")) throw new Error(`seeding failed:\n${out}`);
});

test("Staff approve two Reviews; the one deleted meanwhile fails alone", async ({ page }) => {
  await page.goto("/admin/reviews");
  await page.getByLabel(`${title}, ${stays} seç`).check();
  await page.getByLabel(`${title}, ${goes} seç`).check();
  await page.getByRole("button", { name: "Onayla (2/2)" }).click();

  // The Shopper deletes theirs while the confirmation is open.
  const out = runDjangoScript(`
from store_backend.shop.models import Review

Review.objects.filter(user__email=${JSON.stringify(goes)}).delete()
print("DELETED")
`);
  if (!out.includes("DELETED")) throw new Error(`delete failed:\n${out}`);
  await page.getByRole("dialog").getByRole("button", { name: "Onayla" }).click();

  await expect(page.getByText("1 yorum yayınlandı. 1 yorum başarısız.")).toBeVisible();
  await expect(page.getByText(stays)).toBeHidden();
  await expect(page.getByText(goes)).toBeHidden();

  await page.getByLabel("Duruma göre filtrele").selectOption("published");
  await expect(page.getByText(stays)).toBeVisible();
});
