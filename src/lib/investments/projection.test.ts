import { describe, expect, it } from "vitest";
import { DEFAULT_SLEEVE_ASSUMPTIONS, resolveCma } from "./cma";
import { normalCdf, portfolioMoments, project, seededRandom } from "./projection";
import { emptyWeights, sleeveTargets, TIER_SPECS } from "./tiers";
import { SLEEVES } from "./types";

const cma = resolveCma(null, null);
const weights = (tier: keyof typeof TIER_SPECS) => sleeveTargets(TIER_SPECS[tier], "baseline");

describe("capital market assumptions", () => {
  it("uses the defaults, and the user's overrides on top", () => {
    expect(cma.source).toBe("default");
    expect(cma.inflationBps).toBe(200);
    const custom = resolveCma(
      JSON.stringify({ sleeves: { core_equity: { returnBps: 500 } }, asOf: "2027-01" }),
      250,
    );
    expect(custom.sleeves.core_equity).toEqual({ returnBps: 500, volBps: 1600 });
    expect(custom.sleeves.cash).toEqual(DEFAULT_SLEEVE_ASSUMPTIONS.cash);
    expect(custom).toMatchObject({ source: "custom", inflationBps: 250, asOf: "2027-01" });
  });

  it("ignores malformed or out-of-range overrides", () => {
    expect(resolveCma("{not json", null).source).toBe("default");
    expect(resolveCma(JSON.stringify({ sleeves: { cash: { volBps: -5 } } }), null).source).toBe(
      "default",
    );
    expect(resolveCma(null, 99_999).inflationBps).toBe(200);
  });

  it("has a valid correlation matrix (positive definite)", () => {
    // Cholesky succeeds only for a positive-definite matrix.
    const n = SLEEVES.length;
    const l: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = cma.correlation(SLEEVES[i]!, SLEEVES[j]!);
        for (let k = 0; k < j; k++) sum -= l[i]![k]! * l[j]![k]!;
        if (i === j) {
          expect(sum).toBeGreaterThan(0);
          l[i]![i] = Math.sqrt(sum);
        } else {
          l[i]![j] = sum / l[j]![j]!;
        }
      }
    }
    expect(cma.correlation("cash", "core_equity")).toBe(cma.correlation("core_equity", "cash"));
  });
});

describe("projection", () => {
  it("computes the mix's moments from weights and correlations", () => {
    const allCash = { ...emptyWeights(), cash: 10_000 };
    expect(portfolioMoments(allCash, cma)).toEqual({ mean: 0.02, vol: 0.005 });
    const m = portfolioMoments(weights("moderate"), cma);
    expect(m.mean).toBeCloseTo(0.6 * 0.065 + 0.3 * 0.03 + 0.07 * 0.04 + 0.03 * 0.02, 10);
    // Diversification: below the weighted average of volatilities.
    expect(m.vol).toBeLessThan(0.6 * 0.16 + 0.3 * 0.05 + 0.07 * 0.15 + 0.03 * 0.005);
    expect(m.vol).toBeGreaterThan(0.08);
  });

  it("gives closed-form percentiles for a lump sum", () => {
    const p = project({
      weights: weights("moderate"),
      cma,
      startCents: 1_000_000,
      monthlyCents: 0,
      years: 7,
    });
    expect(p.method).toBe("closed_form");
    expect(p.nominal.p10).toBeLessThan(p.nominal.p50);
    expect(p.nominal.p50).toBeLessThan(p.nominal.p90);
    expect(p.real.p50).toBe(Math.round(p.nominal.p50 / 1.02 ** 7));
    expect(p.lossProbability).toBeGreaterThan(0);
    expect(p.lossProbability).toBeLessThan(0.25);
    expect(p.realLossProbability).toBeGreaterThan(p.lossProbability);
  });

  it("is reproducible, and the Monte Carlo agrees with the closed form", () => {
    const base = { weights: weights("aggressive"), cma, startCents: 1_000_000, years: 10 };
    const closed = project({ ...base, monthlyCents: 0 });
    // A one-cent contribution switches to the simulation without changing the answer.
    const mc = project({ ...base, monthlyCents: 1 });
    expect(mc.method).toBe("monte_carlo");
    expect(project({ ...base, monthlyCents: 1 })).toEqual(mc);
    for (const k of ["p10", "p50", "p90"] as const) {
      expect(Math.abs(mc.nominal[k] / closed.nominal[k] - 1)).toBeLessThan(0.04);
    }
    expect(Math.abs(mc.lossProbability - closed.lossProbability)).toBeLessThan(0.02);
    expect(project({ ...base, monthlyCents: 1, seed: 7 })).not.toEqual(mc);
  });

  it("counts contributions and is riskier for riskier tiers", () => {
    const run = (tier: keyof typeof TIER_SPECS) =>
      project({ weights: weights(tier), cma, startCents: 500_000, monthlyCents: 20_000, years: 5 });
    const [c, m, a] = [run("conservative"), run("moderate"), run("aggressive")];
    expect(c.contributedCents).toBe(500_000 + 20_000 * 60);
    expect(c.typicalWorstDrawdown).toBeLessThan(m.typicalWorstDrawdown);
    expect(m.typicalWorstDrawdown).toBeLessThan(a.typicalWorstDrawdown);
    expect(c.nominal.p90 - c.nominal.p10).toBeLessThan(a.nominal.p90 - a.nominal.p10);
  });

  it("has a sane normal CDF and PRNG", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.2815515655446004)).toBeCloseTo(0.9, 6);
    expect(normalCdf(-1.959963985)).toBeCloseTo(0.025, 6);
    const r = seededRandom(1);
    const draws = Array.from({ length: 10_000 }, r);
    expect(Math.min(...draws)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...draws)).toBeLessThan(1);
    expect(draws.reduce((s, x) => s + x, 0) / draws.length).toBeCloseTo(0.5, 1);
  });
  it("gives a year-by-year path that ends on the final percentiles", () => {
    for (const monthlyCents of [0, 20_000]) {
      const p = project({
        weights: weights("moderate"),
        cma,
        startCents: 1_000_000,
        monthlyCents,
        years: 10,
      });
      expect(p.path.map((y) => y.year)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(p.path[0]?.nominal).toEqual({ p10: 1_000_000, p50: 1_000_000, p90: 1_000_000 });
      expect(p.path.at(-1)?.nominal).toEqual(p.nominal);
      expect(p.path.at(-1)?.real).toEqual(p.real);
      expect(p.path.at(-1)?.contributedCents).toBe(p.contributedCents);
      for (let y = 1; y < p.path.length; y++) {
        const prev = p.path[y - 1]!;
        const cur = p.path[y]!;
        // The band widens and the median grows with a positive expected return.
        expect(cur.nominal.p90 - cur.nominal.p10).toBeGreaterThan(
          prev.nominal.p90 - prev.nominal.p10,
        );
        expect(cur.nominal.p50).toBeGreaterThan(prev.nominal.p50);
      }
    }
  });
});
