import { describe, expect, it } from "vitest";
import type { SeriesPoint } from "./adjust";
import { addDays } from "./exchanges";
import {
  alignedReturns,
  betaAndCorrelation,
  dailyReturns,
  maxDrawdown,
  monthsBefore,
  seriesStats,
  volatility,
  windowReturns,
  zScoreOfLast,
} from "./stats";

/** One point per calendar day from `start`, valued by `f(i)`. */
function daily(start: string, n: number, f: (i: number) => number): SeriesPoint[] {
  return Array.from({ length: n }, (_, i) => ({ day: addDays(start, i), value: f(i) }));
}

describe("stats", () => {
  it("steps back whole months, clamped to the month's end", () => {
    expect(monthsBefore("2026-03-31", 1)).toBe("2026-02-28");
    expect(monthsBefore("2024-03-31", 1)).toBe("2024-02-29");
    expect(monthsBefore("2026-01-15", 12)).toBe("2025-01-15");
  });

  it("measures window returns, null when the history is too short", () => {
    // Doubles every 365 days.
    const s = daily("2023-01-01", 3 * 365 + 10, (i) => 100 * 2 ** (i / 365));
    const r = windowReturns(s);
    expect(r.y1).toBeCloseTo(1, 2);
    expect(r.y3).toBeCloseTo(1, 2); // annualized
    expect(r.y5).toBeNull();
    expect(r.m1).toBeGreaterThan(0.05);
    expect(r.ytd).not.toBeNull();
    expect(windowReturns([])).toMatchObject({ m1: null, y1: null });
  });

  it("measures volatility, drawdowns, averages and the last move's z-score", () => {
    expect(
      volatility(dailyReturns(daily("2026-01-01", 100, (i) => 100 * 1.001 ** i)), 63),
    ).toBeCloseTo(0, 10);
    const zigzag = daily("2026-01-01", 300, (i) => (i % 2 === 0 ? 100 : 101));
    const v = volatility(dailyReturns(zigzag), 252) as number;
    expect(v).toBeGreaterThan(0.1);
    expect(volatility(dailyReturns(zigzag.slice(0, 50)), 252)).toBeNull();

    const path = [100, 120, 90, 130].map((value, i) => ({ day: addDays("2026-01-01", i), value }));
    expect(maxDrawdown(path)).toBeCloseTo(-0.25, 10);

    const calm = Array.from({ length: 300 }, (_, i) => (i % 2 === 0 ? 0.001 : -0.001));
    expect(zScoreOfLast([...calm, 0.05]) as number).toBeGreaterThan(20);
  });

  it("summarizes a series: SMA gap, 52-week fall and volatility ratio", () => {
    const rising = daily("2025-01-01", 400, (i) => 100 + i * 0.1);
    const fell = [...rising, { day: addDays("2025-01-01", 400), value: 120 }];
    const s = seriesStats(fell, fell);
    expect(s?.asOf).toBe(addDays("2025-01-01", 400));
    expect(s?.drawdown52w).toBeCloseTo(120 / 139.9 - 1, 6);
    expect(s?.sma200).not.toBeNull();
    expect(s?.sma200Gap as number).toBeLessThan(0);
    expect(s?.sma50).not.toBeNull();
    expect(seriesStats([], [])).toBeNull();
  });

  it("aligns two series on common days only, never carrying a price forward", () => {
    const a = [10, 11, 12, 13].map((value, i) => ({ day: `2026-01-0${i + 1}`, value }));
    const b = [
      { day: "2026-01-01", value: 100 },
      { day: "2026-01-03", value: 110 },
      { day: "2026-01-04", value: 121 },
    ];
    const r = alignedReturns(a, b);
    expect(r.a).toEqual([12 / 10 - 1, 13 / 12 - 1]);
    expect(r.b).toEqual([110 / 100 - 1, 121 / 110 - 1]);
  });

  it("estimates beta and correlation", () => {
    const moves = Array.from({ length: 300 }, (_, i) => Math.sin(i) * 0.01);
    let m = 100;
    let x = 100;
    const market: SeriesPoint[] = [];
    const asset: SeriesPoint[] = [];
    moves.forEach((r, i) => {
      m *= 1 + r;
      x *= 1 + 2 * r;
      const day = addDays("2025-01-01", i);
      market.push({ day, value: m });
      asset.push({ day, value: x });
    });
    const res = betaAndCorrelation(asset, market);
    expect(res.beta).toBeCloseTo(2, 6);
    expect(res.correlation).toBeCloseTo(1, 6);
    expect(betaAndCorrelation(asset.slice(0, 30), market).beta).toBeNull();
  });
});
