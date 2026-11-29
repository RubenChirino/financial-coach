import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { investListings, investSecurities } = await import("@/db/schema");
const { barAt, resolveEntryPrice } = await import("./entry-price");
const { getListing } = await import("./ledger");
const { upsertBars } = await import("./market-store");
const { ProviderError } = await import("./providers/http");
type MarketDataProvider = import("./providers/market-data").MarketDataProvider;
type LedgerListing = import("./ledger").LedgerListing;

let listing: LedgerListing;
const NOW = Date.parse("2026-11-27T20:00:00Z"); // Friday evening

function provider(overrides: Partial<MarketDataProvider>): MarketDataProvider {
  return {
    id: "fake",
    dailyBars: async () => [],
    intraday: async () => {
      throw new ProviderError("unauthorized", "no intraday in plan");
    },
    quotes: async () => new Map(),
    splits: async () => [],
    dividends: async () => [],
    search: async () => [],
    ...overrides,
  };
}

beforeAll(async () => {
  const [sec] = await fixture.db
    .insert(investSecurities)
    .values({ name: "World ETF", vehicle: "etf", metadataSource: "seed" })
    .returning();
  const [l] = await fixture.db
    .insert(investListings)
    .values({
      symbol: "WRLD.XETRA",
      securityId: sec!.id,
      exchange: "XETRA",
      quoteCurrency: "EUR",
      timezone: "Europe/Berlin",
      status: "active",
    })
    .returning();
  await upsertBars(l!.id, [
    { day: "2026-11-23", open: 100, high: 102, low: 99, close: 101, volume: 1 },
    { day: "2026-11-24", open: 101, high: 103, low: 100, close: 102, volume: 1 },
    // 2026-11-25 is a (pretend) holiday: no bar.
    { day: "2026-11-26", open: 104, high: 106, low: 103, close: 105, volume: 1 },
  ]);
  listing = (await getListing(l!.id))!;
});

describe("resolveEntryPrice", () => {
  it("uses the daily close for an order during the session without intraday data", async () => {
    const at = Date.parse("2026-11-24T12:00:00Z");
    const r = await resolveEntryPrice(listing, at, { provider: provider({}), now: NOW });
    expect(r).toMatchObject({
      ok: true,
      value: { price: 102, executedAt: at, snapped: false, source: "daily", basis: "close" },
    });
  });

  it("moves an evening order to the next open, skipping a holiday", async () => {
    const r = await resolveEntryPrice(listing, Date.parse("2026-11-24T19:00:00Z"), { now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ day: "2026-11-26", price: 104, snapped: true, basis: "open" });
    expect(new Date(r.value.executedAt).toISOString()).toBe("2026-11-26T08:00:00.000Z");
    expect(r.value.requestedAt).toBe(Date.parse("2026-11-24T19:00:00Z"));
  });

  it("prefers the intraday bar containing the instant", async () => {
    const at = Date.parse("2026-11-24T12:03:30Z");
    const p = provider({
      intraday: async () => [
        {
          at: Date.parse("2026-11-24T12:02:00Z"),
          open: 101.4,
          high: 101.5,
          low: 101.3,
          close: 101.45,
          volume: 1,
        },
        {
          at: Date.parse("2026-11-24T12:03:00Z"),
          open: 101.5,
          high: 101.6,
          low: 101.4,
          close: 101.55,
          volume: 1,
        },
      ],
    });
    const r = await resolveEntryPrice(listing, at, { provider: p, now: NOW });
    expect(r).toMatchObject({
      ok: true,
      value: { price: 101.5, source: "intraday", basis: "1m", executedAt: at },
    });
  });

  it("refuses the future and an order whose next session hasn't opened", async () => {
    expect(await resolveEntryPrice(listing, NOW + 3_600_000, { now: NOW })).toEqual({
      ok: false,
      error: "future",
    });
    // Friday 20:00 Berlin → next open is Monday.
    expect(await resolveEntryPrice(listing, NOW - 60_000, { now: NOW })).toEqual({
      ok: false,
      error: "not_yet_traded",
    });
  });

  it("fetches missing history around an old date, or reports no price", async () => {
    const calls: string[] = [];
    const p = provider({
      dailyBars: async (_s, from, to) => {
        calls.push(`${from}..${to}`);
        return [{ day: "2024-03-05", open: 80, high: 81, low: 79, close: 80.5, volume: 1 }];
      },
    });
    const r = await resolveEntryPrice(listing, Date.parse("2024-03-05T13:00:00Z"), {
      provider: p,
      now: NOW,
    });
    expect(r).toMatchObject({ ok: true, value: { price: 80.5, day: "2024-03-05" } });
    expect(calls).toEqual(["2024-03-02..2024-03-15"]);
    const none = await resolveEntryPrice(listing, Date.parse("2019-03-05T13:00:00Z"), { now: NOW });
    expect(none).toEqual({ ok: false, error: "no_price" });
  });
});

describe("barAt", () => {
  it("returns the bar containing the instant, or the next one after a gap", () => {
    const bars = [
      { at: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { at: 300_000, open: 2, high: 2, low: 2, close: 2, volume: 1 },
    ];
    expect(barAt(bars, 100_000, 60_000)?.open).toBe(2);
    expect(barAt(bars, 30_000, 60_000)?.open).toBe(1);
    expect(barAt(bars, 400_000, 60_000)).toBeNull();
  });
});
