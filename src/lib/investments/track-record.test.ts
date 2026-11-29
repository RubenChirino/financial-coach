import { describe, expect, it } from "vitest";
import type { SeriesPoint } from "./adjust";
import { holdingsTwr, returnSince, shadowPortfolio, thinPoints } from "./track-record";

const series = (start: string, values: number[]): SeriesPoint[] =>
  values.map((value, i) => {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { day: d.toISOString().slice(0, 10), value };
  });

describe("shadow portfolios", () => {
  it("holds a plan at its weights from the day after the analysis, cash earning nothing", () => {
    const s = new Map([
      [1, series("2026-01-01", [100, 110, 121])],
      [2, series("2026-01-01", [50, 50, 50])],
    ]);
    const r = shadowPortfolio(
      [
        {
          fromDay: "2026-01-01",
          weights: new Map([
            [1, 5_000],
            [2, 3_000],
          ]),
        },
      ],
      s,
      "2026-01-03",
    );
    // 50% in a fund up 10% a day, 30% flat, 20% cash: +5% a day.
    expect(r?.twr).toBeCloseTo(1.05 * 1.05 - 1, 10);
    expect(r?.startDay).toBe("2026-01-01");
    expect(r?.points.map((p) => p.day)).toEqual(["2026-01-01", "2026-01-02", "2026-01-03"]);
  });

  it("never judges a plan on the day it was made", () => {
    const s = new Map([
      [1, series("2026-01-01", [100, 200, 200])],
      [2, series("2026-01-01", [100, 100, 150])],
    ]);
    const r = shadowPortfolio(
      [
        { fromDay: "2026-01-01", weights: new Map([[1, 10_000]]) },
        // Made on the 2nd: the jump in fund 1 that day belongs to the first plan.
        { fromDay: "2026-01-02", weights: new Map([[2, 10_000]]) },
      ],
      s,
      "2026-01-03",
    );
    expect(r?.twr).toBeCloseTo(2 * 1.5 - 1, 10);
  });

  it("is null without a plan or a later bar", () => {
    expect(shadowPortfolio([], new Map(), "2026-01-01")).toBeNull();
    const s = new Map([[1, series("2026-01-01", [100])]]);
    expect(
      shadowPortfolio(
        [{ fromDay: "2026-01-01", weights: new Map([[1, 10_000]]) }],
        s,
        "2026-01-05",
      ),
    ).toBeNull();
  });
});

describe("holdings TWR", () => {
  it("doesn't count new money as performance", () => {
    const s = new Map([[1, series("2026-01-01", [100, 110, 110, 121])]]);
    const r = holdingsTwr(
      [
        { day: "2026-01-01", listingId: 1, cents: 100_000, unitsAfter: 10 },
        // A second buy after the first rise: a flow, not a return.
        { day: "2026-01-03", listingId: 1, cents: 500_000, unitsAfter: 20 },
      ],
      s,
      "2026-01-04",
    );
    expect(r?.twr).toBeCloseTo(1.1 * 1.1 - 1, 10);
  });

  it("stops a position when it's sold", () => {
    const s = new Map([
      [1, series("2026-01-01", [100, 110, 55])],
      [2, series("2026-01-01", [100, 100, 100])],
    ]);
    const r = holdingsTwr(
      [
        { day: "2026-01-01", listingId: 1, cents: 100_000, unitsAfter: 10 },
        { day: "2026-01-01", listingId: 2, cents: 100_000, unitsAfter: 10 },
        { day: "2026-01-02", listingId: 1, cents: -110_000, unitsAfter: 0 },
      ],
      s,
      "2026-01-03",
    );
    // Day 2: (110k + 100k) / 200k; day 3: only the flat fund is left.
    expect(r?.twr).toBeCloseTo(210 / 200 - 1, 10);
  });
});

describe("helpers", () => {
  it("measures a return since a day, from the last value on or before it", () => {
    const s = series("2026-01-01", [100, 120, 90]);
    expect(returnSince(s, "2026-01-01")).toBeCloseTo(-0.1, 10);
    expect(returnSince(s, "2025-12-01")).toBeNull();
    expect(returnSince(s, "2026-01-03")).toBeNull();
  });

  it("thins points but keeps the last", () => {
    const points = Array.from({ length: 200 }, (_, i) => ({ day: String(i), value: i }));
    const thin = thinPoints(points, 60);
    expect(thin.length).toBeLessThanOrEqual(61);
    expect(thin.at(-1)?.day).toBe("199");
  });
});
