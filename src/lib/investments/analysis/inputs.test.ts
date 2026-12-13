import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client, localDbPath: null }));
const { investListings, investPriceBars, investSecurities } = await import("@/db/schema");
const { currentPrice, loadUniverse } = await import("./inputs");

describe("currentPrice", () => {
  const quote = { price: 100, at: new Date("2026-11-25T19:00:00Z") };
  const close = { day: "2026-11-25", close: 105 };
  const at = (now: string) =>
    currentPrice(quote, close, { timezone: "America/New_York", now: Date.parse(now) });

  it("keeps the quote until the day is over on the exchange, not in UTC", () => {
    expect(at("2026-11-26T00:30:00Z")).toEqual({ price: 100, day: "2026-11-25" });
    expect(at("2026-11-26T05:30:00Z")).toEqual({ price: 105, day: "2026-11-25" });
  });

  it("keeps a quote newer than the close, and takes whichever there is", () => {
    const clock = { timezone: "America/New_York", now: Date.parse("2026-11-27T12:00:00Z") };
    expect(currentPrice(quote, { day: "2026-11-24", close: 99 }, clock).price).toBe(100);
    expect(currentPrice(quote, undefined, clock).price).toBe(100);
    expect(currentPrice({ price: null, at: null }, close, clock).price).toBe(105);
    expect(currentPrice({ price: null, at: null }, undefined, clock)).toEqual({
      price: null,
      day: null,
    });
  });
});

describe("loadUniverse", () => {
  it("leaves out a close dated after the run's day, as the portfolio does", async () => {
    const [security] = await fixture.db
      .insert(investSecurities)
      .values({ name: "World ETF", vehicle: "etf", metadataSource: "seed", sleeve: "core_equity" })
      .returning();
    const [listing] = await fixture.db
      .insert(investListings)
      .values({
        symbol: "WRLD.XETRA",
        securityId: security!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      })
      .returning();
    const listingId = listing!.id;
    await fixture.db.insert(investPriceBars).values([
      { listingId, day: "2026-11-26", close: 105 },
      { listingId, day: "2026-11-27", close: 120 },
    ]);
    const started = Date.parse("2026-11-26T23:59:00Z");
    const { universe } = await loadUniverse("EUR", new Set([listingId]), "2026-11-26", started);
    expect(universe[0]).toMatchObject({ price: 105, priceDay: "2026-11-26" });
  });
});
