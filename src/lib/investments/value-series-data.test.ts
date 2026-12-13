import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { eq } = await import("drizzle-orm");
const {
  investAnalyses,
  investCorporateActions,
  investFxRates,
  investListings,
  investRecommendations,
  investSecurities,
  users,
} = await import("@/db/schema");
const ledger = await import("./ledger");
const { getPortfolio } = await import("./portfolio");
const { upsertBars, upsertCorporateActions } = await import("./market-store");
const { getPortfolioValueSeries } = await import("./value-series-data");
const { getHoldingDetail, parseHoldingKey } = await import("./holding-detail");

const USER = 1;
const U = 100_000_000;
let etfId = 0;
let usdId = 0;
let etfSec = 0;
let recId = 0;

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

/** Weekday bars from `from` for `n` days, with closes from `close(i)`. */
function bars(from: string, n: number, close: (i: number) => number) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const c = close(i);
    out.push({ day: d.toISOString().slice(0, 10), open: c, high: c, low: c, close: c, volume: 1 });
  }
  return out;
}

/** The reads value "today" too, so the clock stays with the fixture's dates. */
const NOW = Date.parse("2026-12-05T12:00:00Z");
afterAll(() => {
  vi.useRealTimers();
});

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "a", currency: "EUR" });
  const secs = await fixture.db
    .insert(investSecurities)
    .values([
      { name: "World ETF", vehicle: "etf", metadataSource: "seed", sleeve: "core_equity" },
      { name: "US Corp", vehicle: "stock", metadataSource: "seed", sleeve: "satellite" },
    ])
    .returning();
  etfSec = secs[0]!.id;
  const listings = await fixture.db
    .insert(investListings)
    .values([
      {
        symbol: "WRLD.XETRA",
        securityId: etfSec,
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
  etfId = listings[0]!.id;
  usdId = listings[1]!.id;
  await fixture.db.insert(investFxRates).values([
    { base: "EUR", quote: "USD", day: "2026-11-02", rate: 1.25 },
    { base: "EUR", quote: "USD", day: "2026-11-20", rate: 1.0 },
  ]);
  // The ETF closes at 100 on 2 Nov and rises 1 a day; the stock sits at $50.
  await upsertBars(
    etfId,
    bars("2026-11-02", 33, (i) => 100 + i),
  );
  await upsertBars(
    usdId,
    bars("2026-11-02", 33, () => 50),
  );

  const [analysis] = await fixture.db
    .insert(investAnalyses)
    .values({ userId: USER, kind: "full", trigger: "manual", status: "ok" })
    .returning();
  const [rec] = await fixture.db
    .insert(investRecommendations)
    .values({
      userId: USER,
      analysisId: analysis!.id,
      tier: "moderate",
      listingId: usdId,
      origin: "baseline",
      sleeve: "satellite",
      weightBps: 1000,
      targetCents: 20_000,
      currency: "EUR",
    })
    .returning();
  recId = rec!.id;

  const now = NOW;
  await ledger.recordTransaction(
    USER,
    {
      ...base,
      type: "buy",
      listingId: etfId,
      executedAt: new Date("2026-11-02T10:00:00Z"),
      unitsE8: 10 * U,
      price: 100,
      priceCurrency: "EUR",
      fxToHome: 1,
      grossCents: 100_000,
    },
    now,
  );
  // 5 shares at $50 with EUR/USD 1.25: €200, bought on a recommendation.
  await ledger.recordTransaction(
    USER,
    {
      ...base,
      type: "buy",
      listingId: usdId,
      executedAt: new Date("2026-11-03T15:00:00Z"),
      unitsE8: 5 * U,
      price: 50,
      priceCurrency: "USD",
      fxToHome: 0.8,
      grossCents: 20_000,
      recommendationId: recId,
    },
    now,
  );
  await ledger.recordTransaction(
    USER,
    {
      ...base,
      type: "sell",
      listingId: etfId,
      executedAt: new Date("2026-11-16T10:00:00Z"),
      unitsE8: 4 * U,
      price: 114,
      priceCurrency: "EUR",
      fxToHome: 1,
      grossCents: 45_600,
      closeReason: "manual",
    },
    now,
  );
});

describe("getPortfolioValueSeries", () => {
  it("ends on the portfolio's total, value and cost alike", async () => {
    const [series, portfolio] = await Promise.all([
      getPortfolioValueSeries(USER),
      getPortfolio(USER),
    ]);
    expect(series.status).toBe("ok");
    expect(series.homeCurrency).toBe("EUR");
    const all = series.ranges.find((r) => r.range === "ALL");
    expect(all?.points[0]?.day).toBe("2026-11-02");
    expect(all?.points.at(-1)?.valueCents).toBe(portfolio.totals.valueCents);
    expect(all?.points.at(-1)?.costCents).toBe(portfolio.totals.costCents);
    expect(series.valueCents).toBe(portfolio.totals.valueCents);
  });

  it("values each day from stored closes, converted on the day", async () => {
    const series = await getPortfolioValueSeries(USER, { maxPoints: 1000 });
    const all = series.ranges.find((r) => r.range === "ALL")?.points ?? [];
    const on = (day: string) => all.find((p) => p.day === day);
    // Day one: 10 ETF units at 100.
    expect(on("2026-11-02")).toEqual({
      day: "2026-11-02",
      valueCents: 100_000,
      costCents: 100_000,
    });
    // 3 Nov: ETF at 101, plus 5 × $50 at 1.25 USD per EUR (€200).
    expect(on("2026-11-03")?.valueCents).toBe(101_000 + 20_000);
    // 20 Nov: 6 ETF units at 118, the stock now €250 at parity; cost after the sell 60,000 + 20,000.
    expect(on("2026-11-20")).toEqual({
      day: "2026-11-20",
      valueCents: 70_800 + 25_000,
      costCents: 80_000,
    });
  });

  it("gains over all time what the position made: unrealized, realized and income", async () => {
    const [series, portfolio] = await Promise.all([
      getPortfolioValueSeries(USER, { maxPoints: 1000 }),
      getPortfolio(USER),
    ]);
    const all = series.ranges.find((r) => r.range === "ALL");
    const { unrealizedCents, realizedCents, dividendsNetCents } = portfolio.totals;
    expect(all?.change?.gainCents).toBe((unrealizedCents ?? 0) + realizedCents + dividendsNetCents);
  });

  it("is empty for a user without transactions", async () => {
    await fixture.db.insert(users).values({ id: 2, encryptionSalt: "b", currency: "EUR" });
    expect(await getPortfolioValueSeries(2)).toMatchObject({ status: "empty", ranges: [] });
  });

  it("gives no series when a transaction's currency has no rate for its day", async () => {
    // Recorded while the home currency was pounds; there are no EUR/GBP rates.
    await fixture.db.insert(users).values({ id: 3, encryptionSalt: "c", currency: "EUR" });
    await ledger.recordTransaction(
      3,
      {
        ...base,
        currency: "GBP",
        type: "buy",
        listingId: etfId,
        executedAt: new Date("2026-11-02T10:00:00Z"),
        unitsE8: U,
        price: 100,
        priceCurrency: "EUR",
        fxToHome: 0.85,
        grossCents: 8_500,
      },
      NOW,
    );
    expect(await getPortfolioValueSeries(3)).toMatchObject({ status: "missing_fx", ranges: [] });
  });

  it("keeps a buy before its sell across listings whose local days differ", async () => {
    await fixture.db.insert(users).values({ id: 4, encryptionSalt: "d", currency: "EUR" });
    const [sec] = await fixture.db
      .insert(investSecurities)
      .values({
        name: "Dual Listed",
        vehicle: "stock",
        metadataSource: "seed",
        sleeve: "satellite",
      })
      .returning();
    const listing = (symbol: string, exchange: string, timezone: string) => ({
      symbol,
      securityId: sec!.id,
      exchange,
      quoteCurrency: "EUR",
      timezone,
      status: "active" as const,
    });
    const [tokyo, newYork] = await fixture.db
      .insert(investListings)
      .values([
        listing("DUAL.TSE", "TSE", "Asia/Tokyo"),
        listing("DUAL.US", "US", "America/New_York"),
      ])
      .returning();
    await upsertBars(
      tokyo!.id,
      bars("2026-11-02", 33, () => 20),
    );
    const now = NOW;
    const trade = { ...base, price: 20, priceCurrency: "EUR", fxToHome: 1 };
    // 10 Nov in Tokyo, still 9 Nov in New York when the sell runs a minute later.
    await ledger.recordTransaction(
      4,
      {
        ...trade,
        type: "buy",
        listingId: tokyo!.id,
        executedAt: new Date("2026-11-10T00:00:00Z"),
        unitsE8: 10 * U,
        grossCents: 20_000,
      },
      now,
    );
    await ledger.recordTransaction(
      4,
      {
        ...trade,
        type: "sell",
        listingId: newYork!.id,
        executedAt: new Date("2026-11-10T00:01:00Z"),
        unitsE8: 5 * U,
        grossCents: 10_000,
        closeReason: "manual",
      },
      now,
    );
    const series = await getPortfolioValueSeries(4, { maxPoints: 1000 });
    const all = series.ranges.find((r) => r.range === "ALL")?.points ?? [];
    expect(all[0]).toEqual({ day: "2026-11-10", valueCents: 10_000, costCents: 10_000 });
    expect(all.find((p) => p.day === "2026-11-20")?.valueCents).toBe(10_000);
  });
});

describe("holding detail", () => {
  it("parses only well-formed keys", () => {
    expect(parseHoldingKey("12:sole")).toEqual({ securityId: 12, ownership: "sole" });
    expect(parseHoldingKey("12:shared")).toBe(null);
    expect(parseHoldingKey("0:sole")).toBe(null);
    expect(parseHoldingKey("x:sole")).toBe(null);
    // Not canonical: it would load security 12 but miss the "12:sole" holding.
    expect(parseHoldingKey("012:sole")).toBe(null);
  });

  it("returns the price line, the user's trades on it and the open position", async () => {
    const detail = await getHoldingDetail(USER, `${etfSec}:sole`);
    expect(detail?.listing).toMatchObject({ id: etfId, symbol: "WRLD.XETRA", currency: "EUR" });
    expect(detail?.prices[0]?.day).toBe("2026-11-02");
    expect(detail?.prices[0]?.close).toBeCloseTo(100, 9);
    expect(detail?.markers.map((m) => [m.type, m.day, m.price, m.onChart])).toEqual([
      ["buy", "2026-11-02", 100, true],
      ["sell", "2026-11-16", 114, true],
    ]);
    expect(detail?.holding?.unitsE8).toBe(6 * U);
  });

  it("reads the holding again when a split is stored while it loads", async () => {
    const market = await import("./market-store");
    const getBars = market.getBars;
    // A refresh stores a 2:1 split and the halved price just before the bars are read.
    const spy = vi.spyOn(market, "getBars").mockImplementationOnce(async (id, range) => {
      await upsertCorporateActions(
        etfId,
        [{ exDate: "2026-11-30", numerator: 2, denominator: 1 }],
        [],
      );
      return getBars(id, range);
    });
    const detail = await getHoldingDetail(USER, `${etfSec}:sole`);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
    // The line, the trades and the position, all after the split.
    expect(detail?.prices[0]?.close).toBeCloseTo(50, 9);
    expect(detail?.markers.map((m) => m.price)).toEqual([50, 57]);
    expect(detail?.holding?.unitsE8).toBe(12 * U);
    await fixture.db.delete(investCorporateActions);
  });

  it("is null for a holding the user never had", async () => {
    expect(await getHoldingDetail(USER, "999:sole")).toBe(null);
    expect(await getHoldingDetail(2, `${etfSec}:sole`)).toBe(null);
  });
});

describe("portfolio additions", () => {
  it("flags lots bought on a recommendation", async () => {
    const portfolio = await getPortfolio(USER);
    const lots = portfolio.holdings.flatMap((h) =>
      h.lots.map((l) => [h.symbol, l.fromRecommendation]),
    );
    expect(lots.sort()).toEqual([
      ["CORP.US", true],
      ["WRLD.XETRA", false],
    ]);
  });

  it("gives today's change for holdings with a live quote", async () => {
    await fixture.db
      .update(investListings)
      .set({ lastPrice: 110, previousClose: 100, lastPriceAt: new Date() })
      .where(eq(investListings.id, etfId));
    const portfolio = await getPortfolio(USER);
    const etf = portfolio.holdings.find((h) => h.listingId === etfId);
    // 6 units at 110 = €660, up 10% from €600.
    expect(etf?.valueCents).toBe(66_000);
    expect(etf?.dayChangeCents).toBe(6_000);
    expect(portfolio.holdings.find((h) => h.listingId === usdId)?.dayChangeCents).toBe(null);
    expect(portfolio.dayChange).toEqual({ cents: 6_000, pct: 0.1, complete: false });
  });

  it("has no change today from an earlier day's quote, which still values the holding", async () => {
    // Tuesday: Monday's quote is newer than the last close, Friday's.
    vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    await fixture.db
      .update(investListings)
      .set({ lastPrice: 110, previousClose: 100, lastPriceAt: new Date("2026-12-07T16:00:00Z") })
      .where(eq(investListings.id, etfId));
    const portfolio = await getPortfolio(USER);
    vi.setSystemTime(NOW);
    const etf = portfolio.holdings.find((h) => h.listingId === etfId);
    expect([etf?.valueCents, etf?.dayChangeCents]).toEqual([66_000, null]);
    expect(portfolio.dayChange).toBeNull();
  });
});
