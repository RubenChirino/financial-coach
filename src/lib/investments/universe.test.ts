import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { eq } = await import("drizzle-orm");
const { investListings, investSecurities } = await import("@/db/schema");
const { SEED_SECURITIES, ensureUniverse, resetUniverseForTests } = await import("./universe");
const { exchangeInfo } = await import("./exchanges");
const { buyability, isValidIsin, normalizeSymbol, splitSymbol } = await import("./symbols");

describe("seed universe", () => {
  it("has valid symbols, ISINs and known exchanges", () => {
    const symbols = SEED_SECURITIES.flatMap((s) => s.listings.map((l) => l.symbol));
    expect(new Set(symbols).size).toBe(symbols.length);
    for (const symbol of symbols) {
      expect(normalizeSymbol(symbol)).toBe(symbol);
      expect(exchangeInfo(splitSymbol(symbol).exchange)).not.toBeNull();
    }
    for (const s of SEED_SECURITIES) if (s.isin) expect(isValidIsin(s.isin), s.isin).toBe(true);
  });

  it("only makes UCITS funds and EU ETCs recommendable", () => {
    for (const s of SEED_SECURITIES) {
      for (const l of s.listings) {
        const reason = buyability({
          name: s.name,
          vehicle: s.vehicle,
          isUcits: s.isUcits,
          domicile: s.domicile,
          leveraged: false,
          metadataSource: "seed",
          confirmedAt: null,
          investable: l.investable ?? true,
          status: "active",
          exchange: splitSymbol(l.symbol).exchange,
          lastPrice: null,
        });
        if (s.domicile === "US" && s.vehicle === "etf") expect(reason).toBe("not_investable");
        if (s.vehicle === "etc") expect(reason).toBeNull();
        if (s.vehicle === "etf" && s.isUcits) expect(reason).toBeNull();
      }
    }
  });

  it("prices metals held directly at spot, per troy ounce in dollars, and never recommends them", () => {
    const gold = SEED_SECURITIES.find((s) => s.listings.some((l) => l.symbol === "XAUUSD.FOREX"));
    expect(gold).toMatchObject({
      vehicle: "commodity",
      sleeve: "real_assets",
      exposureKey: "gold",
    });
    expect(gold?.listings[0]?.quoteCurrency).toBe("USD");
    const metals = SEED_SECURITIES.filter((s) => s.vehicle === "commodity");
    expect(metals.map((m) => m.listings[0]?.symbol)).toEqual([
      "XAUUSD.FOREX",
      "XAGUSD.FOREX",
      "XPTUSD.FOREX",
      "XPDUSD.FOREX",
    ]);
    for (const m of metals) {
      const reason = buyability({
        name: m.name,
        vehicle: m.vehicle,
        isUcits: m.isUcits,
        domicile: m.domicile,
        leveraged: false,
        metadataSource: "seed",
        confirmedAt: null,
        investable: true,
        status: "active",
        exchange: "FOREX",
        lastPrice: null,
      });
      expect(reason).toBe("commodity");
    }
  });

  it("seeds once, idempotently, and keeps a runtime-invalidated status", async () => {
    await ensureUniverse();
    const listingCount = SEED_SECURITIES.reduce((n, s) => n + s.listings.length, 0);
    expect(await fixture.db.$count(investListings)).toBe(listingCount);
    expect(await fixture.db.$count(investSecurities)).toBe(SEED_SECURITIES.length);

    await fixture.db
      .update(investListings)
      .set({ status: "invalid" })
      .where(eq(investListings.symbol, "VWCE.XETRA"));
    resetUniverseForTests();
    await ensureUniverse();
    expect(await fixture.db.$count(investListings)).toBe(listingCount);
    const [vwce] = await fixture.db
      .select()
      .from(investListings)
      .where(eq(investListings.symbol, "VWCE.XETRA"));
    expect(vwce).toMatchObject({ status: "invalid", exchange: "XETRA", timezone: "Europe/Berlin" });
  });
});
