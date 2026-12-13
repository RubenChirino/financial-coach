import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const {
  accounts,
  advisorConversations,
  advisorMessages,
  categories,
  categoryRules,
  investBrokers,
  investFxRates,
  investJobs,
  investJournal,
  investListings,
  investPriceBars,
  investSecurities,
  investSettings,
  investTransactions,
  transactions,
  users,
} = await import("@/db/schema");
const { ensureImportedAccount } = await import("@/lib/import/ingest");
const { wipeLocalInstallation } = await import("./wipe");

const USER = 1;
const KEPT = new Set([
  "categories",
  "category_rules",
  "city_countries",
  "__drizzle_migrations",
  // Shared market data cache: no user data once added instruments are gone.
  "invest_securities",
  "invest_listings",
  "invest_price_bars",
  "invest_corporate_actions",
  "invest_fx_rates",
  "invest_news",
]);

async function seed() {
  await fixture.db
    .insert(users)
    .values({ id: USER, encryptionSalt: "a", pinHash: "h", pinSalt: "p", role: "owner" });
  const [sys] = await fixture.db
    .insert(categories)
    .values({ slug: "groceries", nameEs: "x", nameEn: "x", icon: "x", color: "#000" })
    .returning({ id: categories.id });
  const [custom] = await fixture.db
    .insert(categories)
    .values({ slug: "mine", nameEs: "x", nameEn: "x", icon: "x", color: "#000", isSystem: false })
    .returning({ id: categories.id });
  const categoryId = sys?.id ?? 0;
  await fixture.db.insert(categoryRules).values([
    { matchPattern: "lidl", matchType: "contains", categoryId }, // built-in
    { userId: USER, createdBy: "user", matchPattern: "acme", matchType: "contains", categoryId },
    {
      userId: USER,
      createdBy: "user",
      matchPattern: "mine",
      matchType: "contains",
      categoryId: custom?.id ?? 0,
    },
  ]);
  const { accountRowId } = await ensureImportedAccount({
    userId: USER,
    encryptionKey: Buffer.alloc(32, 7),
    keySalt: "a",
  });
  await fixture.db.insert(transactions).values({
    userId: USER,
    accountId: accountRowId,
    externalId: "t1",
    bookingDate: new Date(),
    amountCents: -100,
    currency: "EUR",
    rawDescription: "x",
    categoryId,
  });
  const [conv] = await fixture.db
    .insert(advisorConversations)
    .values({ userId: USER })
    .returning({ id: advisorConversations.id });
  await fixture.db
    .insert(advisorMessages)
    .values({ conversationId: conv?.id ?? 0, role: "user", content: "hi" });
  await seedInvestments();
}

/** A seeded ETF (kept) and a stock the user added (wiped), each with a price. */
async function seedInvestments() {
  const [seeded, added] = await fixture.db
    .insert(investSecurities)
    .values([
      { name: "Seed ETF", vehicle: "etf", metadataSource: "seed", isin: "IE00BK5BQT80" },
      { name: "Added stock", vehicle: "stock", metadataSource: "user" },
    ])
    .returning({ id: investSecurities.id });
  const [seededListing, addedListing] = await fixture.db
    .insert(investListings)
    .values([
      {
        symbol: "VWCE.XETRA",
        securityId: seeded?.id ?? 0,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
      },
      {
        symbol: "ACME.US",
        securityId: added?.id ?? 0,
        exchange: "US",
        quoteCurrency: "USD",
        timezone: "America/New_York",
      },
    ])
    .returning({ id: investListings.id });
  await fixture.db.insert(investPriceBars).values([
    { listingId: seededListing?.id ?? 0, day: "2026-11-27", close: 140 },
    { listingId: addedListing?.id ?? 0, day: "2026-11-27", close: 12 },
  ]);
  await fixture.db
    .insert(investFxRates)
    .values({ base: "EUR", quote: "USD", day: "2026-11-27", rate: 1.05 });
  const [broker] = await fixture.db
    .insert(investBrokers)
    .values({ userId: USER, name: "Broker" })
    .returning({ id: investBrokers.id });
  await fixture.db.insert(investSettings).values({ userId: USER, disclaimerAckAt: new Date() });
  const [txn] = await fixture.db
    .insert(investTransactions)
    .values({
      userId: USER,
      type: "buy",
      listingId: addedListing?.id ?? 0,
      executedAt: new Date("2026-11-27T15:00:00Z"),
      tz: "Europe/Madrid",
      unitsE8: 100_000_000,
      price: 12,
      priceCurrency: "USD",
      fxToHome: 0.95,
      grossCents: 1140,
      currency: "EUR",
      brokerId: broker?.id ?? null,
    })
    .returning({ id: investTransactions.id });
  await fixture.db
    .insert(investJournal)
    .values({ userId: USER, type: "txn_recorded", transactionId: txn?.id ?? null });
  await fixture.db.insert(investJobs).values({ key: `review:${USER}`, userId: USER });
}

async function nonEmptyTables(): Promise<string[]> {
  const tables = await fixture.client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const out: string[] = [];
  for (const { name } of tables.rows) {
    const n = await fixture.client.execute(`SELECT count(*) AS n FROM "${String(name)}"`);
    if (Number(n.rows[0]?.n) > 0) out.push(String(name));
  }
  return out.sort();
}

describe("wipeLocalInstallation", () => {
  it("is all-or-nothing: a failing statement leaves every row in place", async () => {
    await seed();
    const before = await nonEmptyTables();
    await fixture.client.execute(
      "CREATE TRIGGER fail_wipe BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    try {
      await expect(wipeLocalInstallation(USER)).rejects.toThrow(/boom/);
    } finally {
      await fixture.client.execute("DROP TRIGGER fail_wipe");
    }
    expect(await nonEmptyTables()).toEqual(before);
    expect(before).toEqual(expect.arrayContaining(["accounts", "transactions", "users"]));
  });

  it("does nothing for anyone but the current owner", async () => {
    const before = await nonEmptyTables();
    expect(await wipeLocalInstallation(USER + 1)).toBe(false);
    expect(await nonEmptyTables()).toEqual(before);
  });

  it("empties every user table and keeps the system taxonomy and built-in rules", async () => {
    expect(await wipeLocalInstallation(USER)).toBe(true);
    expect((await nonEmptyTables()).filter((t) => !KEPT.has(t))).toEqual([]);
    const cats = await fixture.db
      .select({ slug: categories.slug, isSystem: categories.isSystem })
      .from(categories);
    expect(cats.map((c) => c.slug)).toContain("groceries");
    expect(cats.map((c) => c.slug)).not.toContain("mine");
    expect(cats.every((c) => c.isSystem)).toBe(true);
    const rules = await fixture.db
      .select({ pattern: categoryRules.matchPattern, userId: categoryRules.userId })
      .from(categoryRules);
    expect(rules.map((r) => r.pattern)).toContain("lidl");
    expect(rules.every((r) => r.userId === null)).toBe(true);
    expect(await fixture.db.select().from(accounts)).toEqual([]);
    const securities = await fixture.db
      .select({ name: investSecurities.name })
      .from(investSecurities);
    expect(securities.map((r) => r.name)).toEqual(["Seed ETF"]);
    const listings = await fixture.db
      .select({ symbol: investListings.symbol })
      .from(investListings);
    expect(listings.map((r) => r.symbol)).toEqual(["VWCE.XETRA"]);
    expect(await fixture.db.select().from(investPriceBars)).toHaveLength(1);
  });
});
