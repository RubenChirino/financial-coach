import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

// Replace the real db before importing summary.ts.
const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { accounts, categories, institutions, investFxRates, requisitions, transactions } =
  await import("@/db/schema");
const {
  getMonthNetInHome,
  getMonthSummaries,
  getMonthSummary,
  getTopCategoriesByMonth,
  getTopCategoriesThisMonth,
  getAccountsTotal,
  getNeedsReviewCount,
  listInstitutionGroups,
  toFlow,
} = await import("./summary");

// The data owner under test. A second user (USER_B) is used by the isolation
// test to prove one user's queries never see another's rows.
const USER_A = 1;
const USER_B = 2;

async function seed(userId = USER_A, balanceCents = 250_000) {
  // institutions, requisition, account
  const inst = await fixture.db
    .insert(institutions)
    .values({
      providerInstitutionId: `INST-${userId}`,
      name: "Test Bank",
      logoUrl: null,
      country: "ES",
    })
    .returning({ id: institutions.id });
  const req = await fixture.db
    .insert(requisitions)
    .values({
      userId,
      institutionId: inst[0]!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: `ref-${userId}`,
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
      balanceCents,
      currency: "EUR",
    })
    .returning({ id: accounts.id });

  // two categories — shared taxonomy, so insert once and reuse across users
  // (the isolation test seeds a second user without re-creating categories).
  await fixture.db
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
      },
    ])
    .onConflictDoNothing();
  const cat = await fixture.db
    .select({ id: categories.id, slug: categories.slug })
    .from(categories);

  const groceriesId = cat.find((c) => c.slug === "groceries")!.id;
  const restaurantsId = cat.find((c) => c.slug === "restaurants")!.id;

  const now = new Date();
  const thisMonth = (day: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, 12));
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12));

  await fixture.db.insert(transactions).values([
    // current month — income
    {
      userId,
      accountId: acc[0]!.id,
      externalId: `tx-income-${userId}`,
      bookingDate: thisMonth(1),
      amountCents: 200_000,
      currency: "EUR",
      merchantName: "Salary",
      rawDescription: "Salary",
      categoryId: null,
      needsReview: false,
    },
    // current month — groceries -50, -30
    {
      userId,
      accountId: acc[0]!.id,
      externalId: `tx-g1-${userId}`,
      bookingDate: thisMonth(5),
      amountCents: -5000,
      currency: "EUR",
      merchantName: "Mercadona",
      rawDescription: "Mercadona",
      categoryId: groceriesId,
      needsReview: false,
    },
    {
      userId,
      accountId: acc[0]!.id,
      externalId: `tx-g2-${userId}`,
      bookingDate: thisMonth(10),
      amountCents: -3000,
      currency: "EUR",
      merchantName: "Lidl",
      rawDescription: "Lidl",
      categoryId: groceriesId,
      needsReview: false,
    },
    // current month — restaurants -25
    {
      userId,
      accountId: acc[0]!.id,
      externalId: `tx-r1-${userId}`,
      bookingDate: thisMonth(12),
      amountCents: -2500,
      currency: "EUR",
      merchantName: "Cafe",
      rawDescription: "Cafe",
      categoryId: restaurantsId,
      needsReview: false,
    },
    // current month — needs review (uncategorized)
    {
      userId,
      accountId: acc[0]!.id,
      externalId: `tx-rv-${userId}`,
      bookingDate: thisMonth(15),
      amountCents: -1000,
      currency: "EUR",
      merchantName: "Mystery",
      rawDescription: "?",
      categoryId: null,
      needsReview: true,
    },
    // last month — should NOT count toward this-month aggregates
    {
      userId,
      accountId: acc[0]!.id,
      externalId: `tx-old-${userId}`,
      bookingDate: lastMonth,
      amountCents: -9999,
      currency: "EUR",
      merchantName: "Old",
      rawDescription: "Old",
      categoryId: groceriesId,
      needsReview: false,
    },
  ]);
}

describe("dashboard/summary", () => {
  beforeEach(async () => {
    await fixture.client.execute("DELETE FROM transactions");
    await fixture.client.execute("DELETE FROM accounts");
    await fixture.client.execute("DELETE FROM requisitions");
    await fixture.client.execute("DELETE FROM institutions");
    await fixture.client.execute("DELETE FROM categories");
    await seed();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("getMonthSummary splits income vs expense within current month only", async () => {
    const s = await getMonthSummary(USER_A, 0);
    expect(s.incomeCents).toBe(200_000);
    expect(s.expenseCents).toBe(-(5000 + 3000 + 2500 + 1000));
    expect(s.netCents).toBe(s.incomeCents + s.expenseCents);
    expect(s.txCount).toBe(5); // excludes last-month tx
    expect(s.currency).toBe("EUR");
  });

  it("getMonthSummaries groups months in one query, equal to month-by-month, zero-filled", async () => {
    const months = await getMonthSummaries(USER_A, -5, 0);
    expect(months).toHaveLength(6);
    for (let i = 0; i < 6; i++) {
      expect(months[i]).toEqual(await getMonthSummary(USER_A, i - 5));
    }
    // The current month as asserted above; the previous one holds the seeded
    // last-month row; the older ones are empty.
    expect(months[5]?.txCount).toBe(5);
    expect(months[4]?.txCount).toBeGreaterThan(0);
    expect(months.slice(0, 4).every((m) => m.txCount === 0 && m.netCents === 0)).toBe(true);
    // Labels are consecutive months, oldest first.
    const now = new Date();
    const label = (back: number) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    };
    expect(months.map((m) => m.month)).toEqual([5, 4, 3, 2, 1, 0].map(label));
    // The flow chart derives from the same rows.
    const flow = toFlow(months, "en");
    expect(flow[5]).toMatchObject({
      incomeCents: months[5]?.incomeCents,
      expenseCents: Math.abs(months[5]?.expenseCents ?? 0),
    });
  });

  it("getTopCategoriesByMonth equals the single-month query for every month, in one query", async () => {
    const byMonth = await getTopCategoriesByMonth(USER_A, -2, 0, 1);
    const months = await getMonthSummaries(USER_A, -2, 0);
    expect([...byMonth.keys()]).toEqual(months.map((m) => m.month));
    for (let offset = -2; offset <= 0; offset++) {
      const label = months[offset + 2]?.month ?? "";
      expect(byMonth.get(label)).toEqual(await getTopCategoriesThisMonth(USER_A, 1, offset));
    }
    expect(byMonth.get(months[2]?.month ?? "")?.map((c) => c.slug)).toEqual(["groceries"]);
  });

  it("getTopCategoriesThisMonth orders by spend desc and excludes income", async () => {
    const top = await getTopCategoriesThisMonth(USER_A, 10, 0);
    expect(top.map((c) => c.slug)).toEqual(["groceries", "restaurants"]);
    expect(top[0]?.spentCents).toBe(8000); // 5000 + 3000
    expect(top[1]?.spentCents).toBe(2500);
  });

  it("getAccountsTotal sums balances across accounts", async () => {
    const t = await getAccountsTotal(USER_A);
    expect(t.totalCents).toBe(250_000);
    expect(t.accountCount).toBe(1);
    expect(t.currency).toBe("EUR");
  });

  it("getNeedsReviewCount counts only flagged transactions", async () => {
    const n = await getNeedsReviewCount(USER_A);
    expect(n).toBe(1);
  });

  it("isolates each user's data: one user never sees another's rows", async () => {
    // Seed a second, independent user with a different balance + a single income
    // transaction this month. USER_A's aggregates must stay exactly as before.
    await seed(USER_B, 999_000);

    const aTotal = await getAccountsTotal(USER_A);
    expect(aTotal.totalCents).toBe(250_000);
    expect(aTotal.accountCount).toBe(1);

    const bTotal = await getAccountsTotal(USER_B);
    expect(bTotal.totalCents).toBe(999_000);
    expect(bTotal.accountCount).toBe(1);

    // USER_A's month summary is unchanged by USER_B's rows.
    const aSummary = await getMonthSummary(USER_A, 0);
    expect(aSummary.incomeCents).toBe(200_000);
    expect(aSummary.txCount).toBe(5);

    // USER_B sees only its own seeded month (same fixture shape → 5 tx this month).
    const bSummary = await getMonthSummary(USER_B, 0);
    expect(bSummary.incomeCents).toBe(200_000);
    expect(bSummary.txCount).toBe(5);

    // A guest-like user with no accounts sees nothing.
    const emptyTotal = await getAccountsTotal(999);
    expect(emptyTotal.totalCents).toBe(0);
    expect(emptyTotal.accountCount).toBe(0);
  });
});

describe("accounts in more than one currency", () => {
  const today = new Date().toISOString().slice(0, 10);

  beforeEach(async () => {
    await fixture.client.executeMultiple(`
      DELETE FROM transactions; DELETE FROM accounts; DELETE FROM requisitions;
      DELETE FROM institutions; DELETE FROM categories; DELETE FROM invest_fx_rates;
    `);
    await seed(); // one EUR account holding €2,500.00
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function addAccount(currency: string, balanceCents: number) {
    const [req] = await fixture.db.select({ id: requisitions.id }).from(requisitions);
    await fixture.db.insert(accounts).values({
      userId: USER_A,
      requisitionId: req!.id,
      providerAccountId: `ENC-${currency}`,
      name: `${currency} account`,
      balanceCents,
      currency,
    });
  }

  it("converts each account to the home currency before adding them up", async () => {
    // 1 EUR = 1.25 USD, stored today so nothing is fetched.
    await fixture.db
      .insert(investFxRates)
      .values({ base: "EUR", quote: "USD", day: today, rate: 1.25 });
    await addAccount("USD", 100_000); // $1,000.00 = €800.00

    const t = await getAccountsTotal(USER_A);
    expect(t).toMatchObject({
      totalCents: 330_000,
      currency: "EUR",
      accountCount: 2,
      unconverted: 0,
    });

    const [group] = await listInstitutionGroups(USER_A);
    expect(group).toMatchObject({ totalCents: 330_000, totalCurrency: "EUR" });
  });

  it("leaves out and counts an account whose rate can't be found", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await addAccount("GBP", 100_000);

    const t = await getAccountsTotal(USER_A);
    expect(t).toMatchObject({ totalCents: 250_000, accountCount: 2, unconverted: 1 });
  });

  async function addTx(currency: string, amountCents: number, externalId: string) {
    const [acc] = await fixture.db.select({ id: accounts.id }).from(accounts);
    await fixture.db.insert(transactions).values({
      userId: USER_A,
      accountId: acc!.id,
      externalId,
      bookingDate: new Date(),
      amountCents,
      currency,
      rawDescription: externalId,
      needsReview: false,
    });
  }

  it("converts this month's cash flow per currency", async () => {
    // The stored rate is enough; if the day rolls over mid-suite and a sync is
    // attempted, it fails instead of reaching the network.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await fixture.client.execute("DELETE FROM transactions"); // seed() adds EUR rows
    await fixture.db
      .insert(investFxRates)
      .values({ base: "EUR", quote: "USD", day: today, rate: 1.25 });
    await addTx("EUR", 5_000, "eur-in");
    await addTx("USD", 10_000, "usd-in"); // $100.00 = €80.00
    expect(await getMonthNetInHome(USER_A)).toBe(13_000);
  });

  it("gives no cash flow when a currency can't be converted", async () => {
    await fixture.client.execute("DELETE FROM transactions"); // seed() adds EUR rows
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await addTx("EUR", 5_000, "eur-in");
    await addTx("GBP", 10_000, "gbp-in");
    expect(await getMonthNetInHome(USER_A)).toBeNull();
  });
});

describe("transactions in more than one currency", () => {
  const today = new Date().toISOString().slice(0, 10);
  let groceriesId = 0;
  let restaurantsId = 0;

  beforeEach(async () => {
    await fixture.client.executeMultiple(`
      DELETE FROM transactions; DELETE FROM accounts; DELETE FROM requisitions;
      DELETE FROM institutions; DELETE FROM categories; DELETE FROM invest_fx_rates;
    `);
    await seed();
    await fixture.client.execute("DELETE FROM transactions"); // seed() adds EUR rows
    const cats = await fixture.db
      .select({ id: categories.id, slug: categories.slug })
      .from(categories);
    groceriesId = cats.find((c) => c.slug === "groceries")!.id;
    restaurantsId = cats.find((c) => c.slug === "restaurants")!.id;
    // Nothing goes online: a missing rate stays missing.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    // 1 EUR = 1.25 USD, so $1 = €0.80. No GBP rate.
    await fixture.db
      .insert(investFxRates)
      .values({ base: "EUR", quote: "USD", day: today, rate: 1.25 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  let n = 0;
  async function addTx(currency: string, amountCents: number, categoryId: number | null = null) {
    const [acc] = await fixture.db.select({ id: accounts.id }).from(accounts);
    await fixture.db.insert(transactions).values({
      userId: USER_A,
      accountId: acc!.id,
      externalId: `multi-${n++}`,
      bookingDate: new Date(),
      amountCents,
      currency,
      rawDescription: "multi",
      categoryId,
      needsReview: false,
    });
  }

  async function seedMixed() {
    await addTx("EUR", 100_000); // income €1,000
    await addTx("USD", 50_000); // income $500 = €400
    await addTx("EUR", -4_500, groceriesId); // €45
    await addTx("usd", -1_000, groceriesId); // $10 = €8 (lower-case code from a provider)
    await addTx("USD", -6_000, restaurantsId); // $60 = €48
  }

  it("converts each month's income and spending to the home currency", async () => {
    await seedMixed();
    const s = await getMonthSummary(USER_A, 0);
    expect(s).toMatchObject({
      incomeCents: 140_000,
      expenseCents: -10_100,
      netCents: 129_900,
      txCount: 5,
      currency: "EUR",
      unconverted: [],
    });
    const [range] = await getMonthSummaries(USER_A, 0, 0);
    expect(range).toEqual(s);
  });

  it("leaves out and lists a currency with no rate in the month summary", async () => {
    await seedMixed();
    await addTx("GBP", -2_000, groceriesId);
    const s = await getMonthSummary(USER_A, 0);
    expect(s).toMatchObject({
      incomeCents: 140_000,
      expenseCents: -10_100,
      txCount: 6,
      unconverted: ["GBP"],
    });
  });

  it("ranks and totals categories by their spending in the home currency", async () => {
    await seedMixed();
    // Summed as raw cents, restaurants (6,000) would lead groceries (5,500);
    // converted, groceries is €53 and restaurants €48.
    const top = await getTopCategoriesThisMonth(USER_A, 10, 0);
    expect(top.map((c) => [c.slug, c.spentCents, c.txCount, c.unconverted])).toEqual([
      ["groceries", 5_300, 2, []],
      ["restaurants", 4_800, 1, []],
    ]);
    // The limit applies after converting, too.
    const first = await getTopCategoriesThisMonth(USER_A, 1, 0);
    expect(first.map((c) => [c.slug, c.spentCents])).toEqual([["groceries", 5_300]]);
    const byMonth = await getTopCategoriesByMonth(USER_A, 0, 0, 10);
    expect([...byMonth.values()][0]).toEqual(top);
  });

  it("leaves out and lists a currency with no rate in category spending", async () => {
    await seedMixed();
    await addTx("GBP", -2_000, restaurantsId);
    const top = await getTopCategoriesThisMonth(USER_A, 10, 0);
    expect(top.map((c) => [c.slug, c.spentCents, c.txCount, c.unconverted])).toEqual([
      ["groceries", 5_300, 2, []],
      ["restaurants", 4_800, 2, ["GBP"]],
    ]);
  });
});
