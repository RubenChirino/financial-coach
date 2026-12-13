import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({ db: {} }));

const { rotationOrder, secondaryListings } = await import("./universe-refresh");
const { lastClosedWeekday } = await import("../refresh");
const { addDays } = await import("../exchanges");
const { isFresh } = await import("./freshness");
type UniverseListing = import("./inputs").UniverseListing;

const item = (over: Partial<UniverseListing>): UniverseListing =>
  ({
    listingId: 1,
    securityId: 1,
    symbol: "X.XETRA",
    name: "X",
    vehicle: "etf",
    sleeve: "core_equity",
    exposureKey: "eq_global",
    distribution: "acc",
    terBps: 20,
    hedgedTo: null,
    quoteCurrency: "EUR",
    fundSizeMEur: null,
    blocked: null,
    held: false,
    exchange: "XETRA",
    isin: null,
    tracks: null,
    newsQuery: null,
    metadataSource: "seed",
    investable: true,
    price: 1,
    priceDay: "2026-12-10",
    fxToHome: 1,
    unitPriceCents: 100,
    ...over,
  }) as UniverseListing;

describe("secondaryListings", () => {
  it("keeps one listing per security first: held, then home currency, then symbol", () => {
    const items = [
      item({ listingId: 1, securityId: 9, symbol: "IWDA.AS" }),
      item({ listingId: 2, securityId: 9, symbol: "EUNL.XETRA" }),
      item({ listingId: 3, securityId: 8, symbol: "A.US", quoteCurrency: "USD" }),
      item({ listingId: 4, securityId: 8, symbol: "A.XETRA" }),
    ];
    expect([...secondaryListings(items, "EUR")].sort()).toEqual([1, 3]);
    const held = items.map((i) => (i.listingId === 1 ? { ...i, held: true } : i));
    expect([...secondaryListings(held, "EUR")].sort()).toEqual([2, 3]);
  });
});

describe("rotationOrder", () => {
  it("refreshes holdings, then the stalest price; core first and second listings last at the same age", () => {
    const sat = { sleeve: "satellite" as const };
    const order = rotationOrder(
      [
        item({ listingId: 1, securityId: 1, symbol: "SAT.OLD", ...sat, priceDay: "2026-12-01" }),
        item({ listingId: 2, securityId: 2, symbol: "CORE.NEW", priceDay: "2026-12-10" }),
        item({ listingId: 3, securityId: 3, symbol: "SAT.NONE", ...sat, priceDay: null }),
        item({ listingId: 4, securityId: 4, symbol: "CORE.NONE", priceDay: null }),
        item({ listingId: 5, securityId: 7, symbol: "B.AS" }),
        item({ listingId: 6, securityId: 7, symbol: "A.AS" }),
        item({ listingId: 7, securityId: 8, symbol: "SAT.NEW", ...sat, priceDay: "2026-12-10" }),
        item({ listingId: 8, securityId: 9, symbol: "HELD", ...sat, held: true }),
      ],
      "EUR",
    );
    expect(order.map((o) => o.symbol)).toEqual([
      "HELD",
      "CORE.NONE",
      "SAT.NONE",
      "SAT.OLD",
      "A.AS",
      "CORE.NEW",
      "SAT.NEW",
      "B.AS",
    ]);
  });

  it("doesn't let an optional tilt go before a staler satellite", () => {
    const order = rotationOrder(
      [
        item({
          listingId: 1,
          securityId: 1,
          symbol: "TILT.XETRA",
          exposureKey: "eq_world_quality",
          priceDay: "2026-12-05",
        }),
        item({
          listingId: 2,
          securityId: 2,
          symbol: "SHORT.XETRA",
          sleeve: "fixed_income",
          exposureKey: "bond_eur_gov_short",
          priceDay: "2026-12-01",
        }),
        item({
          listingId: 3,
          securityId: 3,
          symbol: "V.US",
          sleeve: "satellite",
          exposureKey: "single_stock",
          priceDay: "2026-12-03",
        }),
        item({ listingId: 4, securityId: 4, symbol: "ANCHOR.XETRA", priceDay: "2026-12-10" }),
      ],
      "EUR",
    );
    expect(order.map((o) => o.symbol)).toEqual([
      "SHORT.XETRA",
      "V.US",
      "TILT.XETRA",
      "ANCHOR.XETRA",
    ]);
  });

  it("reaches every listing within the week on a small plan, however many core funds there are", () => {
    // More core funds than calls a day: ordered by sleeve first, satellites never got one.
    const items = Array.from({ length: 56 }, (_, i) =>
      item({
        listingId: i + 1,
        securityId: i + 1,
        symbol: `S${i}`,
        sleeve: i < 26 ? "core_equity" : "satellite",
        priceDay: null,
      }),
    );
    let day = "2026-01-01";
    for (let d = 0; d < 30; d++, day = addDays(day, 1)) {
      const closed = lastClosedWeekday(day);
      const due = rotationOrder(items, "EUR").filter((i) => (i.priceDay ?? "") < closed);
      for (const i of due.slice(0, 16)) i.priceDay = closed;
      if (d >= 7) expect(items.filter((i) => !isFresh(i.priceDay, day))).toEqual([]);
    }
  });
});
