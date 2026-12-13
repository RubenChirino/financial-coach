import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { eq } = await import("drizzle-orm");
const { investListings, investPriceBars, investSecurities, investTransactions, users } =
  await import("@/db/schema");
const { lastClosedWeekday, refreshForUser, refreshListing, refreshQuotes } = await import(
  "./refresh"
);
const { budgeted } = await import("./providers/budget");
const { ProviderError } = await import("./providers/http");
type MarketDataProvider = import("./providers/market-data").MarketDataProvider;

const USER = 1;
const NOW = Date.parse("2026-11-27T12:00:00Z");
let good = 0;
let gone = 0;

function fakeProvider(
  overrides: Partial<MarketDataProvider> = {},
): MarketDataProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    id: "fake",
    calls,
    async dailyBars(symbol, from) {
      calls.push(`bars:${symbol}:${from}`);
      if (symbol === "GONE.XETRA") throw new ProviderError("not_found", "no data");
      return [
        { day: "2026-11-26", open: 10, high: 10.5, low: 9.8, close: 10.2, volume: 5 },
        { day: "2026-11-27", open: 10.2, high: 10.6, low: 10, close: 10.4, volume: 5 },
      ];
    },
    async intraday() {
      return [];
    },
    async quotes(symbols) {
      calls.push(`quotes:${symbols.join(",")}`);
      return new Map(
        symbols.map((s) => [s, { symbol: s, price: 10.5, at: NOW, previousClose: 10.4 }]),
      );
    },
    async splits() {
      return [];
    },
    async dividends() {
      return [];
    },
    async search() {
      return [];
    },
    ...overrides,
  };
}

beforeAll(async () => {
  await fixture.db.insert(users).values({ id: USER, encryptionSalt: "s" });
  const [sec] = await fixture.db
    .insert(investSecurities)
    .values({ name: "Fund", vehicle: "etf", metadataSource: "user" })
    .returning();
  const listings = await fixture.db
    .insert(investListings)
    .values([
      {
        symbol: "GOOD.XETRA",
        securityId: sec!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      },
      {
        symbol: "GONE.XETRA",
        securityId: sec!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      },
    ])
    .returning();
  good = listings[0]!.id;
  gone = listings[1]!.id;
  for (const listingId of [good, gone]) {
    await fixture.db.insert(investTransactions).values({
      userId: USER,
      type: "buy",
      listingId,
      executedAt: new Date("2026-11-20T10:00:00Z"),
      tz: "Europe/Madrid",
      unitsE8: 100_000_000,
      price: 10,
      priceCurrency: "EUR",
      fxToHome: 1,
      grossCents: 1000,
      currency: "EUR",
    });
  }
});

describe("refreshForUser", () => {
  it("does nothing with the provider in manual-price mode", async () => {
    const result = await refreshForUser(USER, { provider: null, now: NOW });
    expect(result).toMatchObject({ mode: "manual", listings: 2, issues: [] });
  });

  it("fetches history, marks a listing the provider doesn't know as invalid, and saves quotes", async () => {
    const provider = fakeProvider();
    const result = await refreshForUser(USER, { provider, now: NOW });
    expect(result.issues).toEqual([{ symbol: "GONE.XETRA", code: "not_found" }]);
    expect(await fixture.db.$count(investPriceBars, eq(investPriceBars.listingId, good))).toBe(2);
    const [g] = await fixture.db.select().from(investListings).where(eq(investListings.id, gone));
    expect(g?.status).toBe("invalid");
    const [l] = await fixture.db.select().from(investListings).where(eq(investListings.id, good));
    expect(l?.lastPrice).toBe(10.5);
    expect(provider.calls).toContain("quotes:GOOD.XETRA");
    expect(provider.calls.find((c) => c.startsWith("bars:GOOD"))).toBe(
      "bars:GOOD.XETRA:2021-11-28",
    );
  });

  it("skips fresh data on the next call and stops at an auth failure", async () => {
    const fresh = fakeProvider();
    await refreshForUser(USER, { provider: fresh, now: NOW + 60_000 });
    expect(fresh.calls).toEqual([]);

    const denied = fakeProvider({
      async dailyBars() {
        throw new ProviderError("unauthorized", "bad key");
      },
    });
    await fixture.db.update(investListings).set({ historyFetchedAt: null });
    const result = await refreshForUser(USER, { provider: denied, now: NOW });
    expect(result.issues).toEqual([{ symbol: "GOOD.XETRA", code: "unauthorized" }]);
  });
});

describe("a budget that runs out", () => {
  const usage = (left: number) => async () => ({
    used: 5000 - left,
    dailyLimit: 5000,
    extra: 0,
    day: "2026-11-27",
  });
  const reset = () =>
    fixture.db.update(investListings).set({ historyFetchedAt: null, actionsFetchedAt: null });

  it("reports bars that were stored before it refused the listing's other calls", async () => {
    await reset();
    // 501 left with 500 in reserve: one call, the bars.
    const provider = fakeProvider({ usage: usage(501) });
    const result = await refreshForUser(USER, { provider, now: NOW });
    expect(result.issues).toEqual([{ symbol: "GOOD.XETRA", code: "rate_limited" }]);
    expect(provider.calls.filter((c) => c.startsWith("bars"))).toHaveLength(1);
    expect(result.changed).toBe(true);
  });

  it("refuses a background refresh at the reserve but not a page open", async () => {
    await reset();
    const provider = fakeProvider({ usage: usage(500) });
    const background = await refreshForUser(USER, { provider, now: NOW });
    expect(background).toMatchObject({ changed: false, issues: [{ code: "rate_limited" }] });
    const page = await refreshForUser(USER, { provider, now: NOW, useReserve: true });
    expect(page).toMatchObject({ changed: true, issues: [] });
  });
});

describe("overlapping refreshes of one person", () => {
  const reset = () =>
    fixture.db.update(investListings).set({ historyFetchedAt: null, actionsFetchedAt: null });
  const providerWith = (left: number) =>
    fakeProvider({
      usage: async () => ({ used: 5000 - left, dailyLimit: 5000, extra: 0, day: "2026-11-27" }),
    });
  const bars = (p: { calls: string[] }) => p.calls.filter((c) => c.startsWith("bars"));

  it("runs again with the reserve when a page opens during a run that had no calls", async () => {
    await reset();
    const provider = providerWith(500);
    const background = refreshForUser(USER, { provider, now: NOW });
    const page = refreshForUser(USER, { provider, now: NOW, useReserve: true });
    const second = refreshForUser(USER, { provider, now: NOW, useReserve: true });
    expect(second).toBe(page);
    expect((await background).issues).toEqual([{ symbol: "GOOD.XETRA", code: "rate_limited" }]);
    expect(await page).toMatchObject({ changed: true, issues: [] });
    expect(bars(provider)).toHaveLength(1);
  });

  it("keeps what the first run stored when the second one fails", async () => {
    await reset();
    // One call over the reserve: the bars are stored, the splits refused.
    const provider = providerWith(501);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // Each run starts by reading the holdings: the second one can't.
    const read = fixture.db.selectDistinct.bind(fixture.db) as () => unknown;
    const reads = vi.spyOn(fixture.db, "selectDistinct").mockImplementation(((
      ...args: Parameters<typeof read>
    ) => {
      if (reads.mock.calls.length > 1) throw new Error("database is locked");
      return read(...args);
    }) as never);
    void refreshForUser(USER, { provider, now: NOW });
    const result = await refreshForUser(USER, { provider, now: NOW, useReserve: true });
    reads.mockRestore();
    error.mockRestore();
    expect(result.changed).toBe(true);
    expect(result.issues).toEqual([
      { symbol: "GOOD.XETRA", code: "rate_limited" },
      { symbol: "refresh", code: "unknown" },
    ]);
  });

  it("shares the run when it had calls enough, or asked for the same", async () => {
    await reset();
    const provider = providerWith(5000);
    const usage = vi.spyOn(provider, "usage");
    const background = refreshForUser(USER, { provider, now: NOW });
    expect(refreshForUser(USER, { provider, now: NOW })).toBe(background);
    const page = refreshForUser(USER, { provider, now: NOW, useReserve: true });
    expect(await page).toEqual(await background);
    expect(bars(provider)).toHaveLength(1);
    // One run: a second one would have asked what's left again.
    expect(usage).toHaveBeenCalledTimes(1);
  });
});

describe("dividends of a held fund", () => {
  const asked = async (dailyLimit: number, distribution: "acc" | "dist") => {
    await fixture.db.update(investListings).set({ historyFetchedAt: null, actionsFetchedAt: null });
    await fixture.db.update(investSecurities).set({ distribution });
    const symbols: string[] = [];
    const provider = fakeProvider({
      usage: async () => ({ used: 0, dailyLimit, extra: 0, day: "2026-11-27" }),
      async dividends(symbol) {
        symbols.push(symbol);
        return [];
      },
    });
    await refreshForUser(USER, { provider, now: NOW });
    await fixture.db.update(investSecurities).set({ distribution: null });
    return symbols;
  };

  it("aren't asked for on a small plan when it accumulates", async () => {
    expect(await asked(20, "acc")).toEqual([]);
    expect(await asked(20, "dist")).toEqual(["GOOD.XETRA"]);
    expect(await asked(5000, "acc")).toEqual(["GOOD.XETRA"]);
  });
});

describe("refreshQuotes", () => {
  it("stores what the budget covers, oldest quotes first, before it refuses the rest", async () => {
    const [old] = await fixture.db.select().from(investListings).where(eq(investListings.id, good));
    const listings = [
      { ...old!, symbol: "NEWER.XETRA", quoteFetchedAt: new Date(NOW - 3_600_000) },
      { ...old!, symbol: "OLDER.XETRA", quoteFetchedAt: new Date(NOW - 7_200_000) },
    ];
    // 501 left with 500 in reserve: one quote.
    const fake = fakeProvider({
      usage: async () => ({ used: 4499, dailyLimit: 5000, extra: 0, day: "2026-11-27" }),
    });
    const { provider } = await budgeted(fake, NOW);
    let stored = 0;
    await expect(
      refreshQuotes(listings, provider, NOW, () => {
        stored += 1;
      }),
    ).rejects.toMatchObject({ code: "rate_limited" });
    expect(fake.calls).toEqual(["quotes:OLDER.XETRA"]);
    expect(stored).toBe(1);
  });
});

describe("refreshListing", () => {
  it("fetches a spot metal's history but never asks for its splits or dividends", async () => {
    const [sec] = await fixture.db
      .insert(investSecurities)
      .values({ name: "Gold (spot, troy ounce)", vehicle: "commodity", metadataSource: "seed" })
      .returning();
    const [listing] = await fixture.db
      .insert(investListings)
      .values({
        symbol: "XAUUSD.FOREX",
        securityId: sec!.id,
        exchange: "FOREX",
        quoteCurrency: "USD",
        timezone: "UTC",
        status: "active",
      })
      .returning();
    const actions: string[] = [];
    const provider = fakeProvider({
      async splits(symbol) {
        actions.push(`splits:${symbol}`);
        return [];
      },
      async dividends(symbol) {
        actions.push(`dividends:${symbol}`);
        return [];
      },
    });
    expect(await refreshListing(listing!, provider, { now: NOW })).toBe(true);
    expect(provider.calls).toEqual(["bars:XAUUSD.FOREX:2021-11-28"]);
    expect(actions).toEqual([]);
    expect(
      await fixture.db.$count(investPriceBars, eq(investPriceBars.listingId, listing!.id)),
    ).toBe(2);
  });

  it("on a lean refresh, skips bars until a newer session closed, and dividends when asked", async () => {
    const [sec] = await fixture.db
      .insert(investSecurities)
      .values({ name: "Lean fund", vehicle: "etf", metadataSource: "seed" })
      .returning();
    const [listing] = await fixture.db
      .insert(investListings)
      .values({
        symbol: "LEAN.XETRA",
        securityId: sec!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      })
      .returning();
    // NOW is Friday 2026-11-27: Thursday's bar is the newest closed session.
    await fixture.db
      .insert(investPriceBars)
      .values({ listingId: listing!.id, day: "2026-11-26", close: 10 });
    const actions: string[] = [];
    const provider = fakeProvider({
      async dividends(symbol) {
        actions.push(`dividends:${symbol}`);
        return [];
      },
    });
    await refreshListing(listing!, provider, { now: NOW, lean: true, dividends: false });
    expect(provider.calls).toEqual([]);
    expect(actions).toEqual([]);

    await fixture.db.delete(investPriceBars).where(eq(investPriceBars.listingId, listing!.id));
    await fixture.db
      .insert(investPriceBars)
      .values({ listingId: listing!.id, day: "2026-11-25", close: 10 });
    await fixture.db
      .update(investListings)
      .set({ historyFetchedAt: null })
      .where(eq(investListings.id, listing!.id));
    const [stale] = await fixture.db
      .select()
      .from(investListings)
      .where(eq(investListings.id, listing!.id));
    await refreshListing(stale!, provider, { now: NOW, lean: true });
    expect(provider.calls).toEqual(["bars:LEAN.XETRA:2026-11-20"]);
  });
});

describe("a lean refresh over a bar that can't be real", () => {
  it("asks again although the session is stored", async () => {
    const where = eq(investListings.id, good);
    await fixture.db.delete(investPriceBars).where(eq(investPriceBars.listingId, good));
    await fixture.db
      .insert(investPriceBars)
      .values({ listingId: good, day: "2026-11-26", close: 0, badBar: true });
    await fixture.db
      .update(investListings)
      .set({ historyFetchedAt: null, actionsFetchedAt: new Date(NOW) })
      .where(where);
    const [listing] = await fixture.db.select().from(investListings).where(where);
    const provider = fakeProvider();
    await refreshListing(listing!, provider, { now: NOW, lean: true });
    expect(provider.calls).toEqual(["bars:GOOD.XETRA:2026-11-21"]);
    // Corrected: the session is stored now, and nothing more is asked.
    await refreshListing(listing!, provider, { now: NOW, lean: true });
    expect(provider.calls).toHaveLength(1);
  });
});

describe("lastClosedWeekday", () => {
  it("is the previous weekday, skipping the weekend", () => {
    expect(lastClosedWeekday("2026-11-27")).toBe("2026-11-26");
    expect(lastClosedWeekday("2026-11-30")).toBe("2026-11-27");
    expect(lastClosedWeekday("2026-11-29")).toBe("2026-11-27");
  });
});
