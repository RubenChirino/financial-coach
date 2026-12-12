import { beforeAll, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));

const { budgets, categories, users } = await import("@/db/schema");
const { setCategoryBudgetAction } = await import("./actions");

let categoryId = 0;
beforeAll(async () => {
  await fixture.db.insert(users).values({ id: 1, encryptionSalt: "s1" });
  const [c] = await fixture.db
    .insert(categories)
    .values({ slug: "mine", nameEs: "a", nameEn: "a", icon: "x", color: "#000" })
    .returning({ id: categories.id });
  categoryId = c!.id;
});

const stored = () =>
  fixture.db.select({ cents: budgets.monthlyCents, currency: budgets.currency }).from(budgets);

it("stores a budget with the currency its field showed, also when changing one", async () => {
  // The home currency is EUR: the field was drawn before it changed.
  expect((await setCategoryBudgetAction(categoryId, 30_000, "usd")).ok).toBe(true);
  expect(await stored()).toEqual([{ cents: 30_000, currency: "USD" }]);
  expect((await setCategoryBudgetAction(categoryId, 25_000, "EUR")).ok).toBe(true);
  expect(await stored()).toEqual([{ cents: 25_000, currency: "EUR" }]);
});

it("refuses an unknown currency and removes a budget", async () => {
  expect(await setCategoryBudgetAction(categoryId, 1_000, "XXQ")).toEqual({
    ok: false,
    error: "invalidCurrency",
  });
  expect((await setCategoryBudgetAction(categoryId, null, "EUR")).ok).toBe(true);
  expect(await stored()).toEqual([]);
});
