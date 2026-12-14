import { describe, expect, it } from "vitest";
import { addDays } from "../exchanges";
import { seededRandom } from "../projection";
import { cholesky } from "./linalg";
import {
  coverable,
  historicalCvar,
  mixRisk,
  riskShares,
  shrunkCovariance,
  type WeeklyLevels,
  weeklyLevels,
  weekOf,
} from "./risk";

/** Weekly levels from returns, one Monday after another. */
function levels(returns: readonly number[], firstMonday = "2023-01-02"): WeeklyLevels {
  const out = new Map([[firstMonday, 100]]);
  let value = 100;
  returns.forEach((r, i) => {
    value *= 1 + r;
    out.set(addDays(firstMonday, 7 * (i + 1)), value);
  });
  return out;
}

function noise(seed: number, n: number, scale: number): number[] {
  const next = seededRandom(seed);
  return Array.from({ length: n }, () => (next() + next() + next() - 1.5) * scale);
}

describe("weekly levels", () => {
  it("keys weeks by their Monday and keeps each week's last value", () => {
    expect(weekOf("2026-12-12")).toBe("2026-12-07");
    expect(weekOf("2026-12-07")).toBe("2026-12-07");
    const w = weeklyLevels([
      { day: "2026-11-30", value: 10 },
      { day: "2026-12-04", value: 11 },
      { day: "2026-12-10", value: 12 },
    ]);
    expect([...w]).toEqual([
      ["2026-11-30", 11],
      ["2026-12-07", 12],
    ]);
  });

  it("drops a final week that hasn't reached Thursday", () => {
    const w = weeklyLevels([
      { day: "2026-12-04", value: 11 },
      { day: "2026-12-09", value: 12 },
    ]);
    expect([...w.keys()]).toEqual(["2026-11-30"]);
  });
});

describe("coverable", () => {
  const long = levels(noise(1, 160, 0.02));
  const short = levels(noise(2, 60, 0.02), addDays("2023-01-02", 7 * 100));

  it("leaves out a young instrument that would shorten everyone's window", () => {
    const weekly = new Map([
      [1, long],
      [2, short],
      [3, levels(noise(3, 160, 0.03))],
    ]);
    expect(coverable([1], [2, 3], weekly)).toEqual([1, 3]);
  });

  it("leaves out an instrument whose prices stopped", () => {
    const weekly = new Map([
      [1, long],
      [2, levels(noise(2, 140, 0.02))],
    ]);
    expect(coverable([1], [2], weekly)).toEqual([1]);
  });

  it("keeps a recent week when two instruments each miss a different one", () => {
    const weeks = [...long.keys()];
    const without = (w: string) => new Map([...long].filter(([k]) => k !== w));
    const weekly = new Map([
      [1, long],
      [2, without(weeks.at(-1)!)],
      [3, without(weeks.at(-2)!)],
    ]);
    expect(coverable([1], [2], weekly)).toEqual([1, 2]);
    expect(coverable([1], [3], weekly)).toEqual([1, 3]);
    expect(coverable([1], [2, 3], weekly)).toEqual([1, 2]);
  });

  it("is null without a year of common weeks for the required ones", () => {
    expect(coverable([1], [], new Map([[1, levels(noise(1, 40, 0.02))]]))).toBeNull();
    expect(coverable([1, 9], [], new Map([[1, long]]))).toBeNull();
  });
});

describe("shrunkCovariance", () => {
  it("stays positive definite with more instruments than weeks", () => {
    const columns = Array.from({ length: 30 }, (_, i) => noise(i + 1, 20, 0.02));
    const rows = Array.from({ length: 20 }, (_, t) => columns.map((c) => c[t]!));
    const { matrix, shrinkage } = shrunkCovariance(rows);
    expect(cholesky(matrix)).not.toBeNull();
    expect(shrinkage).toBeGreaterThan(0);
    expect(shrinkage).toBeLessThanOrEqual(1);
  });

  it("stays positive definite when two funds are the same", () => {
    const a = noise(7, 100, 0.02);
    const { matrix } = shrunkCovariance(a.map((r, t) => [r, r, noise(8, 100, 0.01)[t]!]));
    expect(cholesky(matrix)).not.toBeNull();
  });

  it("keeps each volatility: only correlations shrink", () => {
    const a = noise(1, 156, 0.02);
    const b = noise(2, 156, 0.06);
    const { matrix } = shrunkCovariance(a.map((r, t) => [r, b[t]!]));
    const variance = (v: number[]) => {
      const m = v.reduce((s, x) => s + x, 0) / v.length;
      return (v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length) * 52;
    };
    expect(matrix[0]![0]).toBeCloseTo(variance(a), 10);
    expect(matrix[1]![1]).toBeCloseTo(variance(b), 10);
  });
});

describe("a mix's risk", () => {
  it("splits the variance into shares that sum to one", () => {
    const shares = riskShares(
      [0.6, 0.4],
      [
        [0.04, 0.002],
        [0.002, 0.0025],
      ],
    );
    expect(shares[0]! + shares[1]!).toBeCloseTo(1);
    expect(shares[0]).toBeGreaterThan(0.9);
    expect(
      riskShares(
        [0, 0],
        [
          [1, 0],
          [0, 1],
        ],
      ),
    ).toEqual([0, 0]);
  });

  it("averages the worst weeks", () => {
    const returns = [...new Array<number>(38).fill(0.01), -0.1, -0.2];
    expect(historicalCvar(returns)).toBeCloseTo(0.15);
    expect(historicalCvar([0.01, 0.02])).toBe(0);
  });

  it("measures the fall of the mix, with uninvested money standing still", () => {
    const weekly = new Map([[1, levels([0.1, -0.2, 0.05, ...new Array<number>(60).fill(0)])]]);
    const model = { ids: [1], cov: [[0.04]] };
    const half = mixRisk([{ listingId: 1, weight: 0.5 }], model, weekly)!;
    expect(half.maxDrawdown).toBeCloseTo(0.1);
    expect(half.volatility).toBeCloseTo(0.1);
    expect(half.lines[0]!.riskShare).toBeCloseTo(1);
    expect(mixRisk([{ listingId: 2, weight: 1 }], model, weekly)).toBeNull();
  });
});
