import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

// Replace the real db before importing modules that read it.
const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
// The Investments block has its own tests; here the tool is off.
vi.mock("@/lib/investments/config", () => ({ investEnabled: () => false, marketData: () => null }));

const {
  accountInterestRates,
  accounts,
  budgets,
  categories,
  goals,
  institutions,
  investFxRates,
  investSettings,
  recurringSubscriptions,
  requisitions,
  transactions,
  users,
} = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { buildAdvisorContext } = await import("./context");

// Captured from the seeded user row so every call scopes to the same owner.
let userId = 0;

async function seed() {
  const usr = await fixture.db
    .insert(users)
    .values({ encryptionSalt: "salt", name: "Owner" })
    .returning({ id: users.id });
  userId = usr[0]!.id;

  const inst = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "INST-1", name: "Bank", logoUrl: null, country: "ES" })
    .returning({ id: institutions.id });
  const req = await fixture.db
    .insert(requisitions)
    .values({
      userId,
      institutionId: inst[0]!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "ref",
      link: null,
    })
    .returning({ id: requisitions.id });
  const acc = await fixture.db
    .insert(accounts)
    .values({
      userId,
      requisitionId: req[0]!.id,
      providerAccountId: "ENC",
      ibanLast4: "1234",
      name: "Checking",
      ownerName: null,
      balanceCents: 357_900, // 3,579 EUR
      currency: "EUR",
    })
    .returning({ id: accounts.id });

  const cat = await fixture.db
    .insert(categories)
    .values([
      {
        slug: "groceries",
        nameEs: "Alimentación",
        nameEn: "Groceries",
        icon: "🛒",
        color: "#10b981",
        sortOrder: 1,
      },
      {
        slug: "restaurants",
        nameEs: "Restaurantes",
        nameEn: "Restaurants",
        icon: "🍽️",
        color: "#f59e0b",
        sortOrder: 2,
        // no budget
      },
    ])
    .returning({ id: categories.id, slug: categories.slug });

  const groceriesId = cat.find((c) => c.slug === "groceries")!.id;
  const restaurantsId = cat.find((c) => c.slug === "restaurants")!.id;

  // Budgets are per-user now — 300 EUR on groceries for this owner.
  await fixture.db
    .insert(budgets)
    .values({ userId, categoryId: groceriesId, monthlyCents: 30_000 });

  const now = new Date();
  const thisMonth = (day: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, 12));

  await fixture.db.insert(transactions).values([
    // Income this month
    {
      userId,
      accountId: acc[0]!.id,
      externalId: "tx-income",
      bookingDate: thisMonth(1),
      amountCents: 250_000,
      currency: "EUR",
      merchantName: "Salary",
      rawDescription: "Salary",
      categoryId: null,
      needsReview: false,
    },
    // Groceries this month — merchant name contains an IBAN that MUST be redacted
    {
      userId,
      accountId: acc[0]!.id,
      externalId: "tx-g1",
      bookingDate: thisMonth(5),
      amountCents: -12_000, // 120 EUR
      currency: "EUR",
      merchantName: "Mercadona ES7600491500051234567892",
      rawDescription: "Mercadona",
      categoryId: groceriesId,
      needsReview: false,
    },
    {
      userId,
      accountId: acc[0]!.id,
      externalId: "tx-g2",
      bookingDate: thisMonth(10),
      amountCents: -8_000, // 80 EUR
      currency: "EUR",
      merchantName: "Lidl",
      rawDescription: "Lidl",
      categoryId: groceriesId,
      needsReview: false,
    },
    {
      userId,
      accountId: acc[0]!.id,
      externalId: "tx-r1",
      bookingDate: thisMonth(12),
      amountCents: -4_500, // 45 EUR
      currency: "EUR",
      merchantName: "Cafe Central",
      rawDescription: "Cafe Central",
      categoryId: restaurantsId,
      needsReview: false,
    },
  ]);
}

describe("buildAdvisorContext", () => {
  beforeEach(async () => {
    await fixture.client.execute("DELETE FROM invest_fx_rates");
    await fixture.client.execute("DELETE FROM budgets");
    await fixture.client.execute("DELETE FROM transactions");
    await fixture.client.execute("DELETE FROM account_interest_rates");
    await fixture.client.execute("DELETE FROM accounts");
    await fixture.client.execute("DELETE FROM requisitions");
    await fixture.client.execute("DELETE FROM institutions");
    await fixture.client.execute("DELETE FROM categories");
    await fixture.client.execute("DELETE FROM users");
    await seed();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns aggregates in whole units (euros, not cents)", async () => {
    const ctx = await buildAdvisorContext({ userId });
    expect(ctx.accounts.totalBalance).toBe(3_579);
    expect(ctx.accounts.count).toBe(1);
    expect(ctx.currency).toBe("EUR");

    const current = ctx.months[0]!;
    expect(current.income).toBe(2_500);
    expect(current.expense).toBe(-(120 + 80 + 45));
    expect(current.net).toBe(2_500 - (120 + 80 + 45));
    // Categories within the month also in whole units
    const g = current.categories.find((c) => c.slug === "groceries");
    expect(g?.spent).toBe(200); // 120 + 80
  });

  it("sends no cents, whatever the amounts in the database", async () => {
    const [acc] = await fixture.db.select({ id: accounts.id }).from(accounts);
    const [groceries] = await fixture.db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.slug, "groceries"));
    await fixture.db.insert(transactions).values({
      userId,
      accountId: acc!.id,
      categoryId: groceries!.id,
      externalId: "tx-cents",
      bookingDate: new Date(),
      amountCents: -1_234,
      currency: "EUR",
      merchantName: "Corner Shop",
      rawDescription: "Corner Shop",
      needsReview: false,
    });
    await fixture.db.insert(recurringSubscriptions).values({
      userId,
      merchantName: "Weekly Box",
      seriesKey: "-weekly box",
      averageAmountCents: 1_099,
      currency: "EUR",
      frequencyDays: 7,
      lastSeenAt: new Date(),
      isActive: true,
    });

    const ctx = await buildAdvisorContext({ userId });
    expect(ctx.subscriptions[0]?.amountPerCharge).toBe(11);
    const fractions: string[] = [];
    JSON.stringify(ctx, (key, value) => {
      if (typeof value === "number" && !Number.isInteger(value)) fractions.push(`${key}: ${value}`);
      return value;
    });
    expect(fractions).toEqual([]);
  });

  it("marks a month whose figures leave out a currency with no exchange rate", async () => {
    // Nothing goes online: GBP has no stored rate, so it stays left out.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    try {
      const complete = await buildAdvisorContext({ userId });
      expect(JSON.stringify(complete.months)).not.toContain("unconverted");

      const [acc] = await fixture.db.select({ id: accounts.id }).from(accounts);
      const [groceries] = await fixture.db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, "groceries"));
      await fixture.db.insert(transactions).values({
        userId,
        accountId: acc!.id,
        categoryId: groceries!.id,
        externalId: "tx-gbp",
        bookingDate: new Date(),
        amountCents: -9_000,
        currency: "GBP",
        rawDescription: "London",
        needsReview: false,
      });
      const ctx = await buildAdvisorContext({ userId });
      // The GBP spending isn't in the totals, and the month says so.
      expect(ctx.months[0]).toMatchObject({
        expense: -(120 + 80 + 45),
        unconverted: ["GBP"],
      });
      // Its category says so too; the others stay as they were.
      const cats = ctx.months[0]!.categories;
      expect(cats.find((c) => c.slug === "groceries")).toMatchObject({
        spent: 200,
        unconverted: ["GBP"],
      });
      expect(cats.filter((c) => "unconverted" in c).map((c) => c.slug)).toEqual(["groceries"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe("with spending in other currencies", () => {
    // Nothing goes online: only the rates a test stores exist.
    beforeEach(() => {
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

    async function spend(
      rows: { merchant: string; cents: number; currency: string; monthsAgo?: number }[],
    ) {
      const [acc] = await fixture.db.select({ id: accounts.id }).from(accounts);
      const [groceries] = await fixture.db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, "groceries"));
      const now = new Date();
      await fixture.db.insert(transactions).values(
        rows.map((r, i) => ({
          userId,
          accountId: acc!.id,
          categoryId: groceries!.id,
          externalId: `tx-fx-${i}`,
          bookingDate: new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (r.monthsAgo ?? 0), 10, 12),
          ),
          amountCents: -r.cents,
          currency: r.currency,
          merchantName: r.merchant,
          rawDescription: r.merchant,
          needsReview: false,
        })),
      );
    }

    it("converts merchant and budget spending to the home currency", async () => {
      await fixture.db.insert(investFxRates).values({
        base: "EUR",
        quote: "USD",
        day: new Date().toISOString().slice(0, 10),
        rate: 2, // 1 EUR = 2 USD
      });
      await spend([{ merchant: "Lidl", cents: 10_000, currency: "USD" }]);

      const ctx = await buildAdvisorContext({ userId });
      // 80 EUR + 100 USD, one row for the merchant, and no marker.
      expect(ctx.topMerchants.filter((m) => m.name === "Lidl")).toEqual([
        { name: "Lidl", totalSpent: 130, txCount: 2, categorySlug: "groceries" },
      ]);
      expect(ctx.topMerchants[0]?.name).toBe("Lidl");
      expect(ctx.budgets).toEqual([
        {
          slug: "groceries",
          nameEn: "Groceries",
          monthlyBudget: 300,
          spentThisMonth: 250,
          pctUsed: 83,
        },
      ]);
    });

    it("converts a budget and a goal set in another currency, or says which one it is", async () => {
      const day = new Date().toISOString().slice(0, 10);
      await fixture.db.insert(investFxRates).values({ base: "EUR", quote: "USD", day, rate: 2 }); // 1 EUR = 2 USD
      await fixture.db.update(budgets).set({ currency: "USD" });
      await fixture.db.insert(goals).values([
        { userId, title: "Trip", targetCents: 100_000, savedCents: 20_000, currency: "USD" },
        { userId, title: "Pub", targetCents: 100_000, savedCents: 20_000, currency: "GBP" },
      ]);
      const ctx = await buildAdvisorContext({ userId });
      // $300 is €150, with €200 spent.
      expect(ctx.budgets[0]).toMatchObject({ monthlyBudget: 150, spentThisMonth: 200 });
      expect(ctx.budgets[0]).not.toHaveProperty("budgetCurrency");
      const [trip, pub] = ["Trip", "Pub"].map((x) => ctx.goals.find((g) => g.title === x));
      expect(trip).toMatchObject({ target: 500, saved: 100, pctComplete: 20 });
      expect(trip).not.toHaveProperty("currency");
      expect(pub).toMatchObject({ target: 1_000, saved: 200, pctComplete: 20, currency: "GBP" });

      await fixture.db.update(budgets).set({ currency: "GBP" });
      const unknown = await buildAdvisorContext({ userId });
      expect(unknown.budgets[0]).toMatchObject({
        monthlyBudget: 300,
        budgetCurrency: "GBP",
        pctUsed: null,
      });
    });

    it("leaves out and names a currency with no exchange rate", async () => {
      await spend([
        { merchant: "Lidl", cents: 900_000, currency: "GBP" },
        { merchant: "Tesco", cents: 5_000, currency: "GBP" },
      ]);

      const ctx = await buildAdvisorContext({ userId });
      const byName = new Map(ctx.topMerchants.map((m) => [String(m.name), m]));
      expect(byName.get("Lidl")).toMatchObject({ totalSpent: 80, unconverted: ["GBP"] });
      expect(byName.get("Tesco")).toMatchObject({ totalSpent: 0, unconverted: ["GBP"] });
      expect(byName.get("Cafe Central")).not.toHaveProperty("unconverted");
      expect(ctx.budgets[0]).toMatchObject({
        spentThisMonth: 200,
        pctUsed: 67,
        unconverted: ["GBP"],
      });
    });

    it("says how many months the sizing estimates leave out, until nothing is estimated", async () => {
      const complete = await buildAdvisorContext({ userId });
      expect(complete.investmentSizing).not.toBeNull();
      expect(complete.investmentSizing).not.toHaveProperty("monthsUnconverted");

      // Three complete months, and an older one the coach's own window doesn't reach.
      await spend([
        ...[1, 2, 3].map((monthsAgo) => ({
          merchant: "Lidl",
          cents: 10_000,
          currency: "EUR",
          monthsAgo,
        })),
        { merchant: "Tesco", cents: 5_000, currency: "GBP", monthsAgo: 5 },
      ]);
      const ctx = await buildAdvisorContext({ userId });
      expect(JSON.stringify(ctx.months)).not.toContain("unconverted");
      expect(ctx.investmentSizing).toMatchObject({
        monthsUnconverted: 1,
        incompleteEstimate: "spending",
      });

      // With spending typed, income is still estimated; with both, the
      // emergency months still follow how steady past income was.
      const typed = { userId, moneyOverridesCurrency: "EUR", monthlyExpenseOverrideCents: 100_000 };
      await fixture.db.insert(investSettings).values(typed);
      expect((await buildAdvisorContext({ userId })).investmentSizing).toMatchObject({
        monthsUnconverted: 1,
        incompleteEstimate: "income",
      });
      await fixture.db.update(investSettings).set({ monthlyIncomeOverrideCents: 200_000 });
      expect((await buildAdvisorContext({ userId })).investmentSizing).toMatchObject({
        monthsUnconverted: 1,
        incompleteEstimate: "emergency_months",
      });
      await fixture.db.update(investSettings).set({ emergencyMonthsOverride: 4 });
      expect((await buildAdvisorContext({ userId })).investmentSizing).not.toHaveProperty(
        "monthsUnconverted",
      );
    });
  });

  it("groups money by purpose and sends debts without their names", async () => {
    const [first] = await fixture.db
      .select({ requisitionId: accounts.requisitionId })
      .from(accounts)
      .limit(1);
    const requisitionId = first!.requisitionId;
    const base = { userId, requisitionId, providerAccountId: "ENC", currency: "EUR" };
    await fixture.db.insert(accounts).values([
      { ...base, name: "Rainy day", kind: "cash", balanceCents: 400_000, purpose: "emergency" },
      { ...base, name: "Holiday pot", kind: "cash", balanceCents: 150_000, purpose: "savings" },
      {
        ...base,
        name: "Loan from Alex",
        kind: "loan",
        balanceCents: -250_000,
        debtRateBps: 1_800,
        debtMinPaymentCents: 10_000,
      },
    ]);
    const ctx = await buildAdvisorContext({ userId });
    expect(ctx.accounts.byPurpose).toEqual({
      spending: 3_579,
      emergencyFund: 4_000,
      savings: 1_500,
    });
    expect(ctx.debts).toMatchObject({
      total: 2_500,
      expensiveTotal: 2_500,
      items: [{ owed: 2_500, ratePct: 18, minPayment: 100, expensive: true }],
    });
    expect(ctx.debts?.plan?.monthlyPayment).toBeGreaterThanOrEqual(100);
    expect(ctx.investmentSizing?.guard).toBe("pay_debt_first");
    expect(JSON.stringify(ctx)).not.toContain("Alex");
  });

  it("sends the estimated interest of accounts with a rate, without their names", async () => {
    expect((await buildAdvisorContext({ userId })).interest).toBeNull();
    const [first] = await fixture.db
      .select({ requisitionId: accounts.requisitionId })
      .from(accounts)
      .limit(1);
    const [pot] = await fixture.db
      .insert(accounts)
      .values({
        userId,
        requisitionId: first!.requisitionId,
        providerAccountId: "ENC",
        currency: "EUR",
        name: "Holiday pot at Alex's bank",
        kind: "cash",
        balanceCents: 1_200_000,
        purpose: "savings",
      })
      .returning({ id: accounts.id });
    const now = new Date();
    await fixture.db.insert(accountInterestRates).values({
      userId,
      accountId: pot!.id,
      rateBps: 300,
      effectiveFrom: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
    });
    const ctx = await buildAdvisorContext({ userId });
    expect(ctx.interest).toMatchObject({
      byPurpose: [{ purpose: "savings", balance: 12_000, averageRatePct: 3 }],
      page: "/banks",
    });
    // About 3% of 12,000 over a year, compounding.
    expect(ctx.interest?.expectedNext12Months).toBeGreaterThan(340);
    expect(ctx.interest?.expectedNext12Months).toBeLessThan(370);
    expect(JSON.stringify(ctx.interest)).not.toContain("Alex");

    // A second account for the same purpose is added to it, never listed apart.
    const [other] = await fixture.db
      .insert(accounts)
      .values({
        userId,
        requisitionId: first!.requisitionId,
        providerAccountId: "ENC",
        currency: "EUR",
        name: "Other pot",
        kind: "cash",
        balanceCents: 400_000,
        purpose: "savings",
      })
      .returning({ id: accounts.id });
    await fixture.db.insert(accountInterestRates).values({
      userId,
      accountId: other!.id,
      rateBps: 100,
      effectiveFrom: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
    });
    const both = (await buildAdvisorContext({ userId })).interest;
    expect(both?.byPurpose).toEqual([{ purpose: "savings", balance: 16_000, averageRatePct: 2.5 }]);
    expect(both).not.toHaveProperty("accounts");
  });

  it("builds the snapshot without the interest when it can't be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fixture.client.execute("ALTER TABLE account_interest_rates RENAME TO rates_away");
    try {
      const ctx = await buildAdvisorContext({ userId });
      expect(ctx.interest).toBeNull();
      expect(ctx.accounts.totalBalance).toBe(3_579);
      expect(warn).toHaveBeenCalledWith("[advisor] interest estimate skipped:", expect.any(String));
    } finally {
      await fixture.client.execute("ALTER TABLE rates_away RENAME TO account_interest_rates");
    }
  });

  it("redacts PII in merchant names — IBAN never reaches the LLM payload", async () => {
    const ctx = await buildAdvisorContext({ userId, topMerchantLimit: 5 });
    const blob = JSON.stringify(ctx);
    // The literal IBAN must not appear anywhere in the serialized snapshot.
    expect(blob).not.toMatch(/ES7600491500051234567892/);
    // The merchant we synthesized SHOULD show up — but redacted.
    const mercadona = ctx.topMerchants.find((m) => m.name.startsWith("Mercadona"));
    expect(mercadona).toBeDefined();
    expect(mercadona?.name).toMatch(/\[IBAN\]/);
  });

  it("includes only categories with positive budgets and computes pctUsed", async () => {
    const ctx = await buildAdvisorContext({ userId });
    expect(ctx.budgets).toHaveLength(1);
    const groceries = ctx.budgets[0]!;
    expect(groceries.slug).toBe("groceries");
    expect(groceries.monthlyBudget).toBe(300);
    expect(groceries.spentThisMonth).toBe(200);
    expect(groceries.pctUsed).toBe(67); // 200/300 ≈ 0.6666 → 67
  });

  it("clamps monthsBack and topMerchantLimit to safe bounds", async () => {
    const tooMany = await buildAdvisorContext({ userId, monthsBack: 999, topMerchantLimit: 999 });
    expect(tooMany.months.length).toBeLessThanOrEqual(12);
    expect(tooMany.topMerchants.length).toBeLessThanOrEqual(25);

    const tooFew = await buildAdvisorContext({ userId, monthsBack: 0, topMerchantLimit: 0 });
    expect(tooFew.months.length).toBeGreaterThanOrEqual(1);
  });

  it("never leaks raw transaction-level rows", async () => {
    const ctx = await buildAdvisorContext({ userId });
    // The shape exposes only aggregated keys — nothing per-tx.
    expect(Object.keys(ctx)).toEqual(
      expect.arrayContaining(["accounts", "months", "topMerchants", "budgets"]),
    );
    // No per-transaction identifiers or raw IBAN patterns anywhere.
    const blob = JSON.stringify(ctx);
    expect(blob).not.toMatch(/externalId/);
    // A raw IBAN-shaped string would be 2 letters + digits — must not survive redaction.
    expect(blob).not.toMatch(/\bES\d{20,}\b/);
  });
});

describe("snapshot date", () => {
  it("dates the snapshot by day, so the system prompt is stable across turns", async () => {
    const ctx = await buildAdvisorContext({ userId });
    expect(ctx.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
