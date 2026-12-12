import { describe, expect, it } from "vitest";
import { heroRanges, portfolioFigure } from "./hero-ranges";

describe("heroRanges", () => {
  it("draws value over cost, and keeps each range's own change", () => {
    const out = heroRanges([
      {
        range: "1M",
        points: [
          { day: "2026-11-11", valueCents: 1_000, costCents: 900 },
          { day: "2026-12-11", valueCents: 2_100, costCents: 1_900 },
        ],
        change: { gainCents: 100, pct: 0.05 },
      },
      {
        range: "1W",
        points: [{ day: "2026-12-11", valueCents: 2_100, costCents: 1_900 }],
        change: null,
      },
    ]);
    expect(out["1M"]).toEqual({
      points: [
        { date: "2026-11-11", value: 1_000 },
        { date: "2026-12-11", value: 2_100 },
      ],
      compare: [900, 1_900],
      change: { cents: 100, ratio: 0.05 },
    });
    // One point draws no line.
    expect(out["1W"]).toBeUndefined();
  });

  it("marks a return it can't work out as null, not as last less first", () => {
    const out = heroRanges([
      {
        range: "3M",
        // No price at the range's start: a deposit doubled the value.
        points: [
          { day: "2026-10-01", valueCents: 10_000, costCents: 10_000 },
          { day: "2026-12-11", valueCents: 20_000, costCents: 20_000 },
        ],
        change: null,
      },
    ]);
    expect(out["3M"]?.change).toBeNull();
  });
});

describe("heroRanges from another valuation", () => {
  it("keeps the lines but drops each range's change", () => {
    const out = heroRanges(
      [
        {
          range: "1M",
          points: [
            { day: "2026-11-11", valueCents: 1_000, costCents: 900 },
            { day: "2026-12-11", valueCents: 2_100, costCents: 1_900 },
          ],
          change: { gainCents: 100, pct: 0.05 },
        },
      ],
      { withChange: false },
    );
    expect(out["1M"]?.points).toHaveLength(2);
    expect(out["1M"]?.change).toBeNull();
  });
});

describe("portfolioFigure", () => {
  const h = (valueCents: number | null, costCents: number) => ({ valueCents, costCents });

  it("is the value when everything is priced", () => {
    expect(
      portfolioFigure({ totals: { valueCents: 5_000 }, holdings: [h(3_000, 1), h(2_000, 1)] }),
    ).toBe(5_000);
  });

  it("puts cost in for the unpriced holdings only", () => {
    const holdings = [h(3_000, 2_500), h(null, 1_200)];
    expect(portfolioFigure({ totals: { valueCents: null }, holdings })).toBe(4_200);
    expect(portfolioFigure({ totals: { valueCents: null }, holdings: [h(null, 700)] })).toBe(700);
  });
});
