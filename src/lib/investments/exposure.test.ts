import { describe, expect, it } from "vitest";
import { currencyExposure, lookThrough } from "./exposure";

const base = {
  vehicle: "etf" as const,
  exposureKey: null,
  hedgedTo: null,
  domicile: null,
  quoteCurrency: "EUR",
  ccyExposureJson: null,
};

describe("look-through currency exposure", () => {
  it("reads through a world fund quoted in euros", () => {
    const { weights, source } = lookThrough({ ...base, exposureKey: "eq_global" });
    expect(source).toBe("exposure");
    expect(weights.USD).toBeGreaterThan(6_000);
    expect(Object.values(weights).reduce((s, w) => s + w, 0)).toBeCloseTo(10_000, 6);
  });

  it("prefers the security's own weights, then a hedge, then the stock's country", () => {
    expect(
      lookThrough({
        ...base,
        exposureKey: "eq_global",
        ccyExposureJson: JSON.stringify({ weights: { USD: 5_000, JPY: 5_000 }, asOf: "2026-10" }),
      }),
    ).toEqual({ weights: { USD: 5_000, JPY: 5_000 }, source: "security" });
    expect(lookThrough({ ...base, exposureKey: "eq_global", hedgedTo: "EUR" })).toEqual({
      weights: { EUR: 10_000 },
      source: "hedged",
    });
    expect(lookThrough({ ...base, vehicle: "stock", domicile: "US" }).weights).toEqual({
      USD: 10_000,
    });
    expect(lookThrough({ ...base, vehicle: "stock", domicile: "NL" }).weights).toEqual({
      EUR: 10_000,
    });
    expect(lookThrough({ ...base, vehicle: "stock", quoteCurrency: "GBP" })).toEqual({
      weights: { GBP: 10_000 },
      source: "quote",
    });
  });

  it("sums the portfolio, largest first and other last", () => {
    const mix = currencyExposure(
      [
        { ...base, exposureKey: "eq_us", valueCents: 60_000 },
        { ...base, exposureKey: "bond_eur_gov", valueCents: 30_000 },
        { ...base, exposureKey: "eq_em", valueCents: 10_000 },
        { ...base, vehicle: "stock", quoteCurrency: "CHF", valueCents: 5_000 },
        { ...base, exposureKey: "gold", valueCents: null },
      ],
      "EUR",
    );
    expect(mix.totalCents).toBe(105_000);
    expect(mix.shares.map((s) => s.currency)).toEqual(["USD", "EUR", "CHF", "other"]);
    expect(mix.guessedCents).toBe(5_000);
    expect(mix.foreignBps).toBe(Math.round((75_000 / 105_000) * 10_000));
  });
});
