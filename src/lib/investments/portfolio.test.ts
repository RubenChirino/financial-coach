import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { eq } = await import("drizzle-orm");
const { investFxRates, investListings, investSecurities, users } = await import("@/db/schema");
const ledger = await import("./ledger");
const { getHistory, getPortfolio, heldUnits } = await import("./portfolio");
const { upsertBars } = await import("./market-store");

const USER = 1;
const U = 100_000_000;
let eurId = 0;
let usdId = 0;

const base = {
  tz: "Europe/Madrid",
  priceSource: "user" as const,
  feesCents: 0,
  withholdingCents: 0,
  currency: "EUR",
  brokerId: null,
  ownership: "sole" as const,
  source: "manual" as const,
};

beforeAll(async () => {
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "a", currency: "EUR" });
  const secs = await fixture.db
    .insert(investSecurities)
    .values([
      { name: "World ETF", vehicle: "etf", metadataSource: "seed", sleeve: "core_equity" },
      { name: "US Corp", vehicle: "stock", metadataSource: "seed", sleeve: "satellite" },
    ])
    .returning();
  const listings = await fixture.db
    .insert(investListings)
    .values([
      {
        symbol: "WRLD.XETRA",
        securityId: secs[0]!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      },
      {
        symbol: "CORP.US",
        securityId: secs[1]!.id,
        exchange: "US",
        quoteCurrency: "USD",
        timezone: "America/New_York",
        status: "active",
      },
    ])
    .returning();
  eurId = listings[0]!.id;
  usdId = listings[1]!.id;
  // EUR→USD 1.25 in January, 1.00 now: the dollar strengthened.
  await fixture.db.insert(investFxRates).values([
    { base: "EUR", quote: "USD", day: "2026-01-05", rate: 1.25 },
    { base: "EUR", quote: "USD", day: "2026-11-20", rate: 1.0 },
  ]);
  const now = Date.parse("2026-11-27T12:00:00Z");
  await ledger.recordTransaction(
    USER,
    {
      ...base,
      type: "buy",
      listingId: eurId,
      executedAt: new Date("2026-01-10T10:00:00Z"),
      unitsE8: 10 * U,
      price: 100,
      priceCurrency: "EUR",
      fxToHome: 1,
      grossCents: 100_000,
    },
    now,
  );
  await ledger.recordTransaction(
    USER,
    {
      ...base,
      type: "sell",
      listingId: eurId,
      executedAt: new Date("2026-06-10T10:00:00Z"),
      unitsE8: 4 * U,
      price: 120,
      priceCurrency: "EUR",
      fxToHome: 1,
      grossCents: 48_000,
      feesCents: 200,
      closeReason: "manual",
    },
    now,
  );
  // 10 shares at $100 with EUR/USD 1.25 → €80 a share.
  await ledger.recordTransaction(
    USER,
    {
      ...base,
      type: "buy",
      listingId: usdId,
      executedAt: new Date("2026-01-12T15:00:00Z"),
      unitsE8: 10 * U,
      price: 100,
      priceCurrency: "USD",
      fxToHome: 0.8,
      grossCents: 80_000,
    },
    now,
  );
  await ledger.recordTransaction(
    USER,
    {
      ...base,
      type: "dividend",
      listingId: eurId,
      executedAt: new Date("2026-07-01T10:00:00Z"),
      unitsE8: 0,
      price: null,
      priceCurrency: null,
      fxToHome: null,
      grossCents: 1_000,
      withholdingCents: 190,
    },
    now,
  );
  const today = new Date().toISOString().slice(0, 10);
  await upsertBars(eurId, [{ day: today, open: 110, high: 112, low: 109, close: 111, volume: 1 }]);
  await upsertBars(usdId, [{ day: today, open: 109, high: 111, low: 108, close: 110, volume: 1 }]);
});

describe("getPortfolio", () => {
  it("values holdings in the home currency and splits price and FX effects", async () => {
    const p = await getPortfolio(USER);
    expect(p.homeCurrency).toBe("EUR");
    const world = p.holdings.find((h) => h.symbol === "WRLD.XETRA")!;
    expect(world).toMatchObject({
      unitsE8: 6 * U,
      costCents: 60_000,
      valueCents: 66_600,
      unrealizedCents: 6_600,
    });
    const corp = p.holdings.find((h) => h.symbol === "CORP.US")!;
    // Value 10 × $110 × 1.00 = €1100; cost €800.
    expect(corp).toMatchObject({ costCents: 80_000, valueCents: 110_000, unrealizedCents: 30_000 });
    // Price effect: 10 × ($110 − $100) × 0.8 = €80; FX effect: 10 × $110 × (1.0 − 0.8) = €220.
    expect(corp.priceEffectCents).toBe(8_000);
    expect(corp.fxEffectCents).toBe(22_000);
    expect(p.totals).toMatchObject({
      costCents: 140_000,
      valueCents: 176_600,
      realizedCents: 48_000 - 200 - 40_000,
      dividendsNetCents: 810,
    });
    expect(p.totals.xirr).not.toBeNull();
    expect(p.totals.xirrState).toBe("ok");
    expect(p.problems).toEqual([]);
  });

  it("reports held units for the sell dialog", async () => {
    expect(await heldUnits(USER, eurId, "sole")).toBe(6 * U);
    expect(await heldUnits(USER, eurId, "joint")).toBe(0);
  });

  it("marks holdings without any price instead of guessing", async () => {
    await fixture.db
      .update(investListings)
      .set({ lastPrice: null })
      .where(eq(investListings.id, usdId));
    const { investPriceBars } = await import("@/db/schema");
    await fixture.db.delete(investPriceBars).where(eq(investPriceBars.listingId, usdId));
    const p = await getPortfolio(USER);
    expect(p.unpricedCount).toBe(1);
    expect(p.totals.valueCents).toBeNull();
    expect(p.totals.xirr).toBeNull();
    expect(p.totals.xirrState).toBe("needs_prices");
  });
});

describe("getHistory", () => {
  it("summarizes realized P/L by sell, security, month and year", async () => {
    const h = await getHistory(USER);
    expect(h.sells).toHaveLength(1);
    expect(h.sells[0]).toMatchObject({ realizedCents: 7_800, unitsE8: 4 * U, holdingDays: 151 });
    expect(h.byMonth).toEqual([
      { key: "2026-06", label: "2026-06", realizedCents: 7_800, sells: 1 },
    ]);
    expect(h.byYear[0]?.key).toBe("2026");
    expect(h.bySecurity[0]?.label).toBe("World ETF");
    expect(h.totals).toMatchObject({ wins: 1, losses: 0, winRate: 1, dividendsNetCents: 810 });
    expect(h.dividends[0]).toMatchObject({
      grossCents: 1_000,
      withholdingCents: 190,
      netCents: 810,
    });
  });

  it("groups a sale by the month where it happened, not the UTC one", async () => {
    // 00:30 on 1 July in Madrid is still 30 June in UTC.
    await ledger.recordTransaction(
      USER,
      {
        ...base,
        type: "sell",
        listingId: eurId,
        executedAt: new Date("2026-06-30T22:30:00Z"),
        unitsE8: 1 * U,
        price: 120,
        priceCurrency: "EUR",
        fxToHome: 1,
        grossCents: 12_000,
        closeReason: "manual",
      },
      Date.parse("2026-11-27T12:00:00Z"),
    );
    const h = await getHistory(USER);
    expect(h.byMonth.map((g) => g.key)).toEqual(["2026-07", "2026-06"]);
  });
});

describe("a stored quote and the close of its own day", () => {
  const priceAt = async (now: string) => {
    vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
    try {
      return (await getPortfolio(USER)).holdings.find((h) => h.listingId === eurId)?.price;
    } finally {
      vi.useRealTimers();
    }
  };

  it("keeps the live quote for the day, then gives way to the close", async () => {
    await upsertBars(eurId, [
      { day: "2026-11-25", open: 99, high: 99, low: 99, close: 99, volume: 1 },
    ]);
    await fixture.db
      .update(investListings)
      .set({ lastPrice: 100, previousClose: 99, lastPriceAt: new Date("2026-11-26T10:00:00Z") })
      .where(eq(investListings.id, eurId));
    // Newer than the last close: it stands, whatever the day.
    expect(await priceAt("2026-11-27T08:00:00Z")).toMatchObject({ value: 100, source: "quote" });
    await upsertBars(eurId, [
      { day: "2026-11-26", open: 100, high: 106, low: 99, close: 105, volume: 1 },
    ]);
    expect(await priceAt("2026-11-26T20:00:00Z")).toMatchObject({ value: 100, source: "quote" });
    expect(await priceAt("2026-11-27T08:00:00Z")).toMatchObject({ value: 105, source: "close" });
  });

  it("goes by the caller's clock, so a run that crosses midnight prices it one way", async () => {
    const started = Date.parse("2026-11-26T20:00:00Z");
    await upsertBars(eurId, [
      { day: "2026-11-26", open: 100, high: 106, low: 99, close: 105, volume: 1 },
    ]);
    await fixture.db
      .update(investListings)
      .set({ lastPrice: 100, previousClose: 99, lastPriceAt: new Date("2026-11-26T10:00:00Z") })
      .where(eq(investListings.id, eurId));
    vi.useFakeTimers({ now: new Date("2026-11-27T08:00:00Z"), toFake: ["Date"] });
    try {
      const { holdings } = await getPortfolio(USER, undefined, started);
      expect(holdings.find((h) => h.listingId === eurId)?.price).toMatchObject({ value: 100 });
    } finally {
      vi.useRealTimers();
    }
  });
});
