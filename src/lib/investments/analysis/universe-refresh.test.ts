import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({ db: {} }));

const { rotationOrder, secondaryListings } = await import("./universe-refresh");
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
  it("refreshes core sleeves first, then the stalest price, second listings last", () => {
    const order = rotationOrder(
      [
        item({
          listingId: 1,
          securityId: 1,
          symbol: "SAT1.XETRA",
          sleeve: "satellite",
          priceDay: "2026-12-01",
        }),
        item({ listingId: 2, securityId: 2, symbol: "CORE1.XETRA", priceDay: "2026-12-10" }),
        item({ listingId: 3, securityId: 3, symbol: "CORE2.XETRA", priceDay: null }),
        item({
          listingId: 4,
          securityId: 4,
          symbol: "SAT2.XETRA",
          sleeve: "satellite",
          priceDay: "2026-11-20",
        }),
        item({ listingId: 5, securityId: 7, symbol: "B.AS" }),
        item({ listingId: 6, securityId: 7, symbol: "A.AS" }),
      ],
      "EUR",
    );
    expect(order.map((o) => o.symbol)).toEqual([
      "CORE2.XETRA",
      "A.AS",
      "CORE1.XETRA",
      "SAT2.XETRA",
      "SAT1.XETRA",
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
      "ANCHOR.XETRA",
      "SHORT.XETRA",
      "V.US",
      "TILT.XETRA",
    ]);
  });
});
