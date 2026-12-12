import { describe, expect, it } from "vitest";
import { forecastBand } from "./band";

const month = (m: string, expense: number, net: number) => ({
  month: m,
  projectedIncomeCents: net + expense,
  projectedExpenseCents: -expense,
  projectedNetCents: net,
});

describe("forecastBand", () => {
  it("needs three months of history", () => {
    const h = [
      { expenseCents: -100, netCents: 0 },
      { expenseCents: -100, netCents: 0 },
    ];
    expect(forecastBand(h, [month("2026-04", 100, 0)])).toBeNull();
  });

  it("is a zero-width band when past months never varied", () => {
    const h = Array.from({ length: 4 }, () => ({ expenseCents: -100_000, netCents: 50_000 }));
    expect(
      forecastBand(h, [month("2026-04", 100_000, 50_000), month("2026-05", 100_000, 50_000)]),
    ).toEqual([
      {
        month: "2026-04",
        expenseLowCents: 100_000,
        expenseHighCents: 100_000,
        cumulativeLowCents: 50_000,
        cumulativeHighCents: 50_000,
      },
      {
        month: "2026-05",
        expenseLowCents: 100_000,
        expenseHighCents: 100_000,
        cumulativeLowCents: 100_000,
        cumulativeHighCents: 100_000,
      },
    ]);
  });

  it("spans the projection, widening the cumulative range over time", () => {
    const h = [80_000, 120_000, 100_000, 100_000].map((e) => ({
      expenseCents: -e,
      netCents: 200_000 - e,
    }));
    const band = forecastBand(
      h,
      [1, 2, 3].map((i) => month(`2026-0${i + 3}`, 100_000, 100_000)),
    );
    if (!band) throw new Error("expected a band");
    for (const b of band) {
      expect(b.expenseLowCents).toBeLessThan(100_000);
      expect(b.expenseHighCents).toBeGreaterThan(100_000);
    }
    const width = (i: number) =>
      (band[i]?.cumulativeHighCents ?? 0) - (band[i]?.cumulativeLowCents ?? 0);
    expect(width(2)).toBeGreaterThan(width(0));
    // The projection itself sits in the middle.
    expect((band[2]?.cumulativeLowCents ?? 0) + width(2) / 2).toBeCloseTo(300_000, -1);
  });

  it("never goes below zero spending", () => {
    const h = [0, 200_000, 0, 200_000].map((e) => ({ expenseCents: -e, netCents: 0 }));
    expect(forecastBand(h, [month("2026-04", 10_000, 0)])?.[0]?.expenseLowCents).toBe(0);
  });
});
