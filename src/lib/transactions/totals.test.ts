import { describe, expect, it } from "vitest";
import { sumsByCurrency, totalsInHome } from "./totals";

describe("sumsByCurrency", () => {
  it("keeps money in and out per currency and leaves out transfers", () => {
    expect(
      sumsByCurrency([
        { currency: "EUR", amountCents: -1_000 },
        { currency: "usd", amountCents: -1_000 },
        { currency: "EUR", amountCents: 5_000 },
        { currency: "EUR", amountCents: -9_999, transferGroupId: "t1" },
      ]),
    ).toEqual([
      { currency: "EUR", inCents: 5_000, outCents: 1_000 },
      { currency: "USD", inCents: 0, outCents: 1_000 },
    ]);
  });
});

describe("totalsInHome", () => {
  it("converts each currency before adding, whatever order the rows come in", () => {
    // €10 and $10 at 1 USD = 0.8 EUR: €18, never a raw €20.
    const rates = { USD: 0.8 };
    for (const rows of [
      [
        { currency: "EUR", amountCents: -1_000 },
        { currency: "USD", amountCents: -1_000 },
      ],
      [
        { currency: "USD", amountCents: -1_000 },
        { currency: "EUR", amountCents: -1_000 },
      ],
    ]) {
      expect(totalsInHome(sumsByCurrency(rows), rates, "EUR")).toEqual({
        inCents: 0,
        outCents: 1_800,
        netCents: -1_800,
        currency: "EUR",
        unconverted: [],
      });
    }
  });

  it("leaves out and lists a currency without a rate, unless it sums to nothing", () => {
    const t = totalsInHome(
      [
        { currency: "EUR", inCents: 2_000, outCents: 500 },
        { currency: "GBP", inCents: 0, outCents: 700 },
        { currency: "CHF", inCents: 0, outCents: 0 },
      ],
      {},
      "EUR",
    );
    expect(t).toEqual({
      inCents: 2_000,
      outCents: 500,
      netCents: 1_500,
      currency: "EUR",
      unconverted: ["GBP"],
    });
  });

  it("merges codes that differ only in case before rounding", () => {
    // Two 2-cent outflows at 0.8: 4 × 0.8 = 3.2 → 3, whether the server
    // grouped "USD" and "usd" apart or the view grouped them together.
    const apart = totalsInHome(
      [
        { currency: "USD", inCents: 0, outCents: 2 },
        { currency: "usd", inCents: 0, outCents: 2 },
      ],
      { USD: 0.8 },
      "EUR",
    );
    const together = totalsInHome(
      sumsByCurrency([
        { currency: "USD", amountCents: -2 },
        { currency: "usd", amountCents: -2 },
      ]),
      { USD: 0.8 },
      "EUR",
    );
    expect(apart.outCents).toBe(3);
    expect(together).toEqual(apart);
  });
});
