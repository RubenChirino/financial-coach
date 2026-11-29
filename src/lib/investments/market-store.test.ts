import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { eq } = await import("drizzle-orm");
const { investListings, investSecurities, investPriceBars } = await import("@/db/schema");
const store = await import("./market-store");

let listingId = 0;

beforeAll(async () => {
  const [sec] = await fixture.db
    .insert(investSecurities)
    .values({ name: "Test plc", vehicle: "stock", metadataSource: "user" })
    .returning({ id: investSecurities.id });
  const [listing] = await fixture.db
    .insert(investListings)
    .values({
      symbol: "TST.LSE",
      securityId: sec!.id,
      exchange: "LSE",
      quoteCurrency: "GBP",
      priceScale: 0.01,
      timezone: "Europe/London",
    })
    .returning({ id: investListings.id });
  listingId = listing!.id;
});

const bar = (day: string, close: number, high = close * 1.01, low = close * 0.99) => ({
  day,
  open: close,
  high,
  low,
  close,
  volume: 10,
});

describe("market store", () => {
  it("scales pence to pounds and flags impossible bars", async () => {
    await store.upsertBars(
      listingId,
      [
        bar("2026-11-02", 1000),
        bar("2026-11-03", 1010),
        { day: "2026-11-04", open: 1, high: 900, low: 1000, close: 950, volume: 1 },
      ],
      { scale: 0.01 },
    );
    const bars = await store.getBars(listingId);
    expect(bars.map((b) => [b.day, b.close])).toEqual([
      ["2026-11-02", 10],
      ["2026-11-03", 10.1],
    ]);
    const [bad] = await fixture.db
      .select()
      .from(investPriceBars)
      .where(eq(investPriceBars.day, "2026-11-04"));
    expect(bad?.badBar).toBe(true);
    const [listing] = await fixture.db
      .select()
      .from(investListings)
      .where(eq(investListings.id, listingId));
    expect(listing?.firstBarDay).toBe("2026-11-02");
    expect(listing?.historyFetchedAt).not.toBeNull();
  });

  it("never lets a typed price replace a provider bar, but the provider replaces typed ones", async () => {
    await store.upsertBars(listingId, [bar("2026-11-03", 99), bar("2026-11-05", 12)], {
      source: "manual",
    });
    expect((await store.barOnOrBefore(listingId, "2026-11-03"))?.close).toBe(10.1);
    expect((await store.barOnOrBefore(listingId, "2026-11-05"))?.source).toBe("manual");
    await store.upsertBars(listingId, [bar("2026-11-05", 1200)], { scale: 0.01 });
    const replaced = await store.barOnOrBefore(listingId, "2026-11-05");
    expect(replaced).toMatchObject({ close: 12, source: "provider" });
    expect((await store.barOnOrAfter(listingId, "2026-11-04"))?.day).toBe("2026-11-05");
    expect(await store.latestBarDay(listingId)).toBe("2026-11-05");
  });

  it("stores dividends in major units and reads actions back by listing", async () => {
    await store.upsertCorporateActions(
      listingId,
      [{ exDate: "2026-06-01", numerator: 2, denominator: 1 }],
      [{ exDate: "2026-09-01", amountPerUnit: 12.5, currency: "GBX", payDate: null }],
    );
    const actions = (await store.getCorporateActions([listingId])).get(listingId);
    expect(actions?.splits).toEqual([{ exDate: "2026-06-01", numerator: 2, denominator: 1 }]);
    expect(actions?.dividends[0]).toMatchObject({ amountPerUnit: 0.125, currency: "GBP" });
  });

  it("saves delayed quotes scaled to the quote currency", async () => {
    await store.saveQuote(
      listingId,
      { symbol: "TST.LSE", price: 1234, at: 1_790_000_000_000, previousClose: 1200 },
      0.01,
    );
    const [l] = await fixture.db
      .select()
      .from(investListings)
      .where(eq(investListings.id, listingId));
    expect(l?.lastPrice).toBeCloseTo(12.34);
    expect(l?.previousClose).toBeCloseTo(12);
  });

  it("normalizes minor-unit currencies", () => {
    expect(store.majorCurrency("GBX")).toEqual({ currency: "GBP", scale: 0.01 });
    expect(store.majorCurrency("GBp")).toEqual({ currency: "GBP", scale: 0.01 });
    expect(store.majorCurrency("gbp")).toEqual({ currency: "GBP", scale: 1 });
  });
});
