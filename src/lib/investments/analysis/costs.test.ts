import { describe, expect, it } from "vitest";
import { type CostInput, DEFAULT_FEE_RATE, positionCosts } from "./costs";

const base: CostInput = {
  brokerName: null,
  jurisdiction: "ES",
  today: "2026-12-12",
  holdings: [],
  newMoneyCents: 0,
};
const eur = (securityId: number) => ({ securityId, quoteCurrency: "EUR" });

describe("positionCosts", () => {
  it("uses the default fee for an unknown broker and the catalog's for a known one", () => {
    expect(positionCosts(base)(eur(1))).toEqual({
      weight: 0,
      feeRate: DEFAULT_FEE_RATE,
      taxRate: 0,
    });
    // One euro on an order of 500: 5% of the example portfolio.
    const known = positionCosts({ ...base, brokerName: "Trade Republic" });
    expect(known(eur(1)).feeRate).toBeCloseTo(1 / 500);
  });

  it("weighs a holding against everything there is to invest, across its lots", () => {
    const of = positionCosts({
      ...base,
      holdings: [
        { securityId: 1, valueCents: 300_000, unrealizedCents: 0 },
        { securityId: 1, valueCents: 100_000, unrealizedCents: 0 },
      ],
      newMoneyCents: 400_000,
    });
    expect(of(eur(1)).weight).toBeCloseTo(0.5);
    expect(of(eur(2)).weight).toBe(0);
  });

  it("taxes a gain in Spain, at 19% for a small one, and never a loss", () => {
    const holdings = [
      { securityId: 1, valueCents: 100_000, unrealizedCents: 20_000 },
      { securityId: 2, valueCents: 100_000, unrealizedCents: -20_000 },
    ];
    const es = positionCosts({ ...base, holdings });
    expect(es(eur(1)).taxRate).toBeCloseTo(0.2 * 0.19);
    expect(es(eur(2)).taxRate).toBe(0);
    expect(positionCosts({ ...base, holdings, jurisdiction: "other" })(eur(1)).taxRate).toBe(0);
  });
});
