import { describe, expect, it } from "vitest";
import { buildBalanceSeries, daysBetween, seriesChange } from "./series";

describe("daysBetween", () => {
  it("lists every UTC day, both ends included, across a month end", () => {
    expect(daysBetween("2026-02-27", "2026-03-02")).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
      "2026-03-02",
    ]);
  });
});

describe("buildBalanceSeries", () => {
  it("works back from today's balance through each later day's transactions", () => {
    const points = buildBalanceSeries({
      currentBalanceCents: 1_000,
      snapshots: new Map(),
      // Day 3 received 300, day 2 spent 100.
      dailyNet: new Map([
        ["2026-03-03", 300],
        ["2026-03-02", -100],
      ]),
      from: "2026-03-01",
      today: "2026-03-03",
    });
    expect(points).toEqual([
      { date: "2026-03-01", balanceCents: 800, approximate: true },
      { date: "2026-03-02", balanceCents: 700, approximate: true },
      { date: "2026-03-03", balanceCents: 1_000, approximate: false },
    ]);
  });

  it("takes snapshots as stated and works back from the earliest one", () => {
    const points = buildBalanceSeries({
      currentBalanceCents: 5_000,
      snapshots: new Map([
        ["2026-03-02", 2_000],
        ["2026-03-03", 9_999], // today: the current balance is newer
      ]),
      dailyNet: new Map([["2026-03-02", 500]]),
      from: "2026-03-01",
      today: "2026-03-03",
    });
    expect(points.map((p) => [p.balanceCents, p.approximate])).toEqual([
      [1_500, true],
      [2_000, false],
      [5_000, false],
    ]);
  });
});

describe("seriesChange", () => {
  const pts = [100, 150, 120, 200].map((balanceCents) => ({ balanceCents }));

  it("compares the last point with the one `days` earlier", () => {
    expect(seriesChange(pts, 2)).toEqual({
      fromCents: 150,
      toCents: 200,
      deltaCents: 50,
      pct: 50 / 150,
    });
  });

  it("falls back to the first point and has no percentage from zero", () => {
    expect(seriesChange(pts, 30)?.fromCents).toBe(100);
    expect(seriesChange([{ balanceCents: 0 }, { balanceCents: 10 }], 1)?.pct).toBeNull();
    expect(seriesChange([], 1)).toBeNull();
  });

  it("measures a change from a debt against its size", () => {
    // -1,000 paid down to -800: a 20 % improvement, not -20 %.
    expect(seriesChange([{ balanceCents: -1_000 }, { balanceCents: -800 }], 1)?.pct).toBeCloseTo(
      0.2,
    );
  });
});
