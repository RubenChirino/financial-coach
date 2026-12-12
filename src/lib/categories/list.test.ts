import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const {
  accounts,
  budgets,
  categories,
  institutions,
  investFxRates,
  requisitions,
  transactions,
  users,
} = await import("@/db/schema");
const { listCategoriesWithSpend } = await import("./list");
const { countBudgets, getTopCategoriesThisMonth } = await import("@/lib/dashboard/summary");
const { ne } = await import("drizzle-orm");
const { getCategoryHistory } = await import("./history");

const USER = 1;
let accountId = 0;
let groceriesId = 0;
let travelId = 0;
let emptyId = 0;
let n = 0;

async function spend(currency: string, cents: number, categoryId: number, date = new Date()) {
  await fixture.db.insert(transactions).values({
    userId: USER,
    accountId,
    externalId: `tx-${n++}`,
    bookingDate: date,
    amountCents: -cents,
    currency,
    rawDescription: "spend",
    categoryId,
    needsReview: false,
  });
}

beforeAll(async () => {
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "s" }); // home: EUR
  const [inst] = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "BANK", name: "Bank", country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await fixture.db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst!.id,
      providerRequisitionId: "enc",
      status: "linked",
      reference: "ref",
    })
    .returning({ id: requisitions.id });
  const [acc] = await fixture.db
    .insert(accounts)
    .values({ userId: USER, requisitionId: req!.id, providerAccountId: "enc", name: "Main" })
    .returning({ id: accounts.id });
  accountId = acc!.id;
  const cats = await fixture.db
    .insert(categories)
    .values([
      {
        slug: "groceries",
        nameEs: "Alimentación",
        nameEn: "Groceries",
        icon: "🛒",
        color: "#0a0",
        sortOrder: 1,
      },
      {
        slug: "travel",
        nameEs: "Viajes",
        nameEn: "Travel",
        icon: "✈️",
        color: "#00a",
        sortOrder: 2,
      },
      { slug: "empty", nameEs: "Vacía", nameEn: "Empty", icon: "·", color: "#aaa", sortOrder: 3 },
    ])
    .returning({ id: categories.id });
  groceriesId = cats[0]!.id;
  travelId = cats[1]!.id;
  emptyId = cats[2]!.id;
  await fixture.db
    .insert(budgets)
    .values({ userId: USER, categoryId: travelId, monthlyCents: 10_000 });
  // 1 EUR = 1.25 USD, so $1 = €0.80. No GBP rate.
  await fixture.db
    .insert(investFxRates)
    .values({ base: "EUR", quote: "USD", day: new Date().toISOString().slice(0, 10), rate: 1.25 });
});

beforeEach(async () => {
  // Each test seeds its own spending.
  await fixture.client.execute("DELETE FROM transactions");
  // Nothing goes online: a missing rate stays missing.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getCategoryHistory", () => {
  it("gives every month, converted, with the ones it can't convert marked", async () => {
    const now = new Date("2026-03-20T12:00:00Z");
    await spend("EUR", 1_000, travelId, new Date("2025-12-31T23:00:00Z")); // before the window
    await spend("EUR", 2_000, travelId, new Date("2026-01-01T00:00:00Z"));
    await spend("USD", 1_000, travelId, new Date("2026-01-31T23:00:00Z")); // €8
    await spend("EUR", 500, travelId, new Date("2026-03-02T12:00:00Z"));
    await spend("GBP", 900, travelId, new Date("2026-03-03T12:00:00Z"));
    await spend("EUR", 7_777, groceriesId, new Date("2026-03-03T12:00:00Z"));
    expect(await getCategoryHistory(USER, travelId, { months: 3, now })).toEqual([
      { month: "2026-01", spentCents: 2_800, unconverted: [] },
      { month: "2026-02", spentCents: 0, unconverted: [] },
      { month: "2026-03", spentCents: 500, unconverted: ["GBP"] },
    ]);
  });
});

describe("listCategoriesWithSpend", () => {
  it("gives each category's spending in the home currency, one row per category", async () => {
    await spend("EUR", 4_000, groceriesId);
    await spend("EUR", 6_000, travelId);
    await spend("USD", 6_000, travelId); // $60 = €48
    await spend("USD", 9_999, travelId, new Date(Date.now() - 62 * 24 * 60 * 60 * 1000)); // another month

    // Migrations seed a few categories of their own; look at this test's.
    const mine = new Set(["groceries", "travel", "empty"]);
    const rows = (await listCategoriesWithSpend(USER)).filter((r) => mine.has(r.slug));
    expect(rows.map((r) => [r.slug, r.spentThisMonthCents, r.txCount, r.unconverted])).toEqual([
      ["groceries", 4_000, 1, []],
      // €60 + €48 = €108 against a €100 budget (as raw cents it would read 12,000).
      ["travel", 10_800, 2, []],
      ["empty", 0, 0, []],
    ]);
    expect(rows.find((r) => r.slug === "travel")?.budgetMonthlyCents).toBe(10_000);
  });

  it("converts a budget typed in another currency, and keeps it as typed", async () => {
    await spend("EUR", 4_000, groceriesId);
    await spend("EUR", 4_000, travelId);
    await fixture.db.insert(budgets).values([
      { userId: USER, categoryId: groceriesId, monthlyCents: 10_000, currency: "USD" },
      { userId: USER, categoryId: emptyId, monthlyCents: 10_000, currency: "GBP" },
    ]);
    const bySlug = new Map((await listCategoriesWithSpend(USER)).map((r) => [r.slug, r]));
    expect(bySlug.get("groceries")).toMatchObject({
      budgetMonthlyCents: 8_000, // $100
      budgetSet: { cents: 10_000, currency: "USD" },
    });
    // No rate for pounds: there is a budget, but nothing to compare it with.
    expect(bySlug.get("empty")).toMatchObject({
      budgetMonthlyCents: null,
      budgetSet: { cents: 10_000, currency: "GBP" },
    });
    expect(bySlug.get("travel")?.budgetSet).toEqual({ cents: 10_000, currency: "EUR" });
    // Home's and the insights' list converts the same way.
    const top = await getTopCategoriesThisMonth(USER, 10);
    expect(new Map(top.map((c) => [c.slug, c.budgetMonthlyCents])).get("groceries")).toBe(8_000);
    // The home currency changes: what was typed stays the same money.
    const usd = await listCategoriesWithSpend(USER, new Date(), "USD");
    expect(usd.find((r) => r.slug === "travel")).toMatchObject({
      budgetMonthlyCents: 12_500,
      spentThisMonthCents: 5_000,
    });
    await fixture.db.delete(budgets).where(ne(budgets.categoryId, travelId));
  });

  it("keeps a budget that converts to less than a cent, and counts every one set", async () => {
    await fixture.db.insert(budgets).values([
      // $0.01 is €0.008, and pounds have no rate.
      { userId: USER, categoryId: emptyId, monthlyCents: 1, currency: "USD" },
      { userId: USER, categoryId: groceriesId, monthlyCents: 10_000, currency: "GBP" },
    ]);
    await fixture.db.update(investFxRates).set({ rate: 400 });
    const rows = await listCategoriesWithSpend(USER);
    expect(rows.find((r) => r.slug === "empty")?.budgetMonthlyCents).toBe(1);
    await fixture.db.update(investFxRates).set({ rate: 1.25 });
    expect(await countBudgets(USER)).toBe(3);
    await fixture.db.delete(budgets).where(ne(budgets.categoryId, travelId));
  });

  it("leaves out and lists a currency with no stored rate", async () => {
    await spend("EUR", 4_000, groceriesId);
    await spend("GBP", 2_000, groceriesId);
    const groceries = (await listCategoriesWithSpend(USER)).find((r) => r.slug === "groceries");
    expect(groceries).toMatchObject({
      spentThisMonthCents: 4_000,
      txCount: 2,
      unconverted: ["GBP"],
    });
  });
});
