import { describe, expect, it } from "vitest";
import { computeTrade } from "./trade";

const U = 100_000_000;

describe("computeTrade", () => {
  it("units × price × fx gives the gross", () => {
    expect(computeTrade({ side: "buy", units: 3, price: 104.2, fx: 1, feesCents: 100 })).toEqual({
      ok: true,
      unitsE8: 3 * U,
      grossCents: 31_260,
      price: 104.2,
      priceImplied: false,
    });
    const usd = computeTrade({ side: "buy", units: 2, price: 200, fx: 0.9, feesCents: 0 });
    expect(usd.ok && usd.grossCents).toBe(36_000);
  });

  it("an amount alone buys units at the price, rounded down", () => {
    const r = computeTrade({ side: "buy", amountCents: 100_000, price: 300, fx: 1, feesCents: 0 });
    expect(r).toMatchObject({ ok: true, grossCents: 100_000, unitsE8: 333_333_333 });
  });

  it("backs fees out of a 'total debited' amount, and adds them to 'net received'", () => {
    const buy = computeTrade({
      side: "buy",
      amountCents: 10_100,
      amountIncludesFees: true,
      feesCents: 100,
      price: 10,
      fx: 1,
    });
    expect(buy.ok && buy.grossCents).toBe(10_000);
    const sell = computeTrade({
      side: "sell",
      amountCents: 9_900,
      amountIncludesFees: true,
      feesCents: 100,
      price: 10,
      fx: 1,
    });
    expect(sell.ok && sell.grossCents).toBe(10_000);
  });

  it("derives the price from amount and units", () => {
    const r = computeTrade({ side: "buy", units: 4, amountCents: 50_000, fx: 1, feesCents: 0 });
    expect(r).toMatchObject({ ok: true, price: 125, priceImplied: true, unitsE8: 4 * U });
  });

  it("explains what is missing", () => {
    expect(computeTrade({ side: "buy", fx: 1, feesCents: 0 })).toEqual({
      ok: false,
      error: "missing_units_or_amount",
    });
    expect(computeTrade({ side: "buy", units: 1, fx: 1, feesCents: 0 })).toEqual({
      ok: false,
      error: "missing_price",
    });
    expect(
      computeTrade({
        side: "buy",
        amountCents: 50,
        amountIncludesFees: true,
        feesCents: 100,
        price: 1,
        fx: 1,
      }),
    ).toEqual({ ok: false, error: "fees_exceed_amount" });
  });
});
