import { describe, expect, it } from "vitest";
import type { UniverseItem } from "../baseline";
import {
  baselineItems,
  completeness,
  completenessLine,
  dataAgeDays,
  freshPrice,
  isFresh,
} from "./freshness";

describe("dataAgeDays", () => {
  it("counts calendar days and is null without a price", () => {
    expect(dataAgeDays("2026-12-11", "2026-12-12")).toBe(1);
    expect(dataAgeDays("2026-12-12", "2026-12-12")).toBe(0);
    expect(dataAgeDays("2026-11-30", "2026-12-02")).toBe(2);
    expect(dataAgeDays(null, "2026-12-12")).toBeNull();
  });
});

describe("isFresh", () => {
  it("allows a week, not more", () => {
    expect(isFresh("2026-12-04", "2026-12-11")).toBe(true);
    expect(isFresh("2026-12-04", "2026-12-12")).toBe(false);
    expect(isFresh(null, "2026-12-11")).toBe(false);
  });
});

describe("freshPrice", () => {
  it("is the price while it's current, and nothing after that", () => {
    const item = { price: 100, priceDay: "2026-12-04" };
    expect(freshPrice(item, "2026-12-11")).toBe(100);
    expect(freshPrice(item, "2026-12-12")).toBeNull();
  });
});

describe("completeness", () => {
  it("counts recommendable instruments only and lists the stale ones", () => {
    const c = completeness(
      [
        { symbol: "B.XETRA", blocked: null, priceDay: "2026-11-20" },
        { symbol: "A.XETRA", blocked: null, priceDay: "2026-12-11" },
        { symbol: "C.XETRA", blocked: null, priceDay: null },
        { symbol: "VIX.INDX", blocked: "not_investable", priceDay: null },
      ],
      "2026-12-12",
    );
    expect(c).toEqual({ total: 3, fresh: 1, stale: ["B.XETRA", "C.XETRA"] });
    expect(completenessLine(c)).toContain("1 of 3");
    expect(completenessLine(c)).toContain("the 2 without one are left out");
    expect(completenessLine(c)).toContain("except holdings");
    expect(completenessLine({ total: 0, fresh: 0, stale: [] })).toBeNull();
  });
});

describe("baselineItems", () => {
  const fund = (over: Partial<UniverseItem> & { priceDay: string | null }) => ({
    listingId: 1,
    securityId: 1,
    symbol: "X.XETRA",
    name: "X",
    vehicle: "etf" as const,
    sleeve: "core_equity" as const,
    exposureKey: "eq_global",
    distribution: "acc" as const,
    terBps: 20,
    hedgedTo: null,
    quoteCurrency: "EUR",
    fundSizeMEur: null,
    blocked: null,
    held: false,
    ...over,
  });
  const opts = { home: "EUR", jurisdiction: "ES" as const };
  const symbols = (items: ReturnType<typeof fund>[]) =>
    baselineItems(items, "2026-12-12", opts).map((i) => i.symbol);

  it("drops a cheaper fund with an old price when a current one fills the sleeve", () => {
    expect(
      symbols([
        fund({ symbol: "OLD", terBps: 5, priceDay: "2026-12-04" }),
        fund({ symbol: "NEW", priceDay: "2026-12-11" }),
      ]),
    ).toEqual(["NEW"]);
  });

  it("keeps holdings, and a core sleeve in which nothing is current", () => {
    expect(
      symbols([
        fund({ symbol: "HELD", held: true, priceDay: "2026-10-01" }),
        fund({ symbol: "GOLD", sleeve: "real_assets", exposureKey: "gold", priceDay: null }),
        fund({ symbol: "SAT", sleeve: "satellite", exposureKey: "x", priceDay: null }),
      ]),
    ).toEqual(["HELD", "GOLD"]);
  });

  it("doesn't let a current fund that can't fill the sleeve hide the ones that can", () => {
    expect(
      symbols([
        fund({ symbol: "HEDGED", hedgedTo: "EUR", priceDay: "2026-12-11" }),
        fund({ symbol: "OLD", priceDay: "2026-12-04" }),
      ]),
    ).toEqual(["HEDGED", "OLD"]);
  });
});
