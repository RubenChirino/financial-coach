import { describe, expect, it } from "vitest";
import {
  bandBreaks,
  bandsOf,
  equityRest,
  horizonTooShort,
  MAX_SATELLITE_HOLDINGS,
  profileToTier,
  sleeveTargets,
  sumWeights,
  TIER_SPECS,
} from "./tiers";
import { BPS, TIERS } from "./types";

describe("tier invariants", () => {
  for (const tier of TIERS) {
    const spec = TIER_SPECS[tier];

    it(`${tier}: targets sum to 100% and sit inside their bands, in both modes`, () => {
      for (const mode of ["baseline", "model"] as const) {
        const w = sleeveTargets(spec, mode);
        expect(sumWeights(w)).toBe(BPS);
        expect(bandBreaks(spec, w)).toEqual([]);
        for (const v of Object.values(w)) expect(v).toBeGreaterThanOrEqual(0);
      }
      expect(sleeveTargets(spec, "baseline").satellite).toBe(0);
    });

    it(`${tier}: the bands leave room for a portfolio that sums to 100%`, () => {
      const bands = Object.entries(bandsOf(spec))
        .filter(([group]) => group !== "satellite")
        .map(([, band]) => band);
      const min = bands.reduce((s, b) => s + b.min, 0);
      const max = bands.reduce((s, b) => s + b.max, 0);
      expect(min).toBeLessThanOrEqual(BPS);
      expect(max).toBeGreaterThanOrEqual(BPS);
      expect(spec.satellite.max).toBeLessThanOrEqual(spec.equity.max);
    });

    it(`${tier}: the per-holding caps can fill the satellite target`, () => {
      if (spec.satellite.target === 0) return;
      const biggest = Math.max(spec.caps.stock ?? 0, spec.caps.thematic ?? 0);
      expect(biggest * MAX_SATELLITE_HOLDINGS).toBeGreaterThanOrEqual(spec.satellite.max);
    });
  }

  it("follows the equity/rest rungs", () => {
    expect(TIERS.map((t) => equityRest(TIER_SPECS[t]))).toEqual(["39/61", "60/40", "78/22"]);
  });

  it("reports a broken band with its limits", () => {
    const w = sleeveTargets(TIER_SPECS.moderate, "model");
    w.core_equity += 1200;
    w.fixed_income -= 1200;
    expect(bandBreaks(TIER_SPECS.moderate, w)).toEqual([
      { group: "equity", value: 7200, min: 5500, max: 6500 },
      { group: "fixed_income", value: 1800, min: 2500, max: 3500 },
    ]);
  });
});

describe("profileToTier", () => {
  const profile = (over: Partial<Parameters<typeof profileToTier>[0] & object> = {}) => ({
    riskTolerance: "hold" as const,
    horizon: "7_15y" as const,
    ageRange: "35_44" as const,
    ...over,
  });

  it("maps the drawdown answer to a tier", () => {
    expect(profileToTier(profile({ riskTolerance: "sell_all" }), null).tier).toBe("conservative");
    expect(profileToTier(profile({ riskTolerance: "sell_some" }), null).tier).toBe("conservative");
    expect(profileToTier(profile(), null)).toEqual({
      tier: "moderate",
      source: "profile",
      suggested: "moderate",
      cappedBy: null,
    });
    expect(profileToTier(profile({ riskTolerance: "buy_more" }), null).tier).toBe("aggressive");
  });

  it("caps short horizons and age 65+", () => {
    const short = profileToTier(profile({ riskTolerance: "buy_more", horizon: "3_7y" }), null);
    expect(short).toMatchObject({ tier: "moderate", cappedBy: "horizon" });
    const older = profileToTier(profile({ riskTolerance: "buy_more", ageRange: "65_plus" }), null);
    expect(older).toMatchObject({ tier: "moderate", cappedBy: "age" });
    expect(profileToTier(profile({ horizon: "1_3y" }), null).tier).toBe("conservative");
  });

  it("lets a preferred tier override the profile, and defaults without either", () => {
    expect(profileToTier(profile(), "aggressive")).toEqual({
      tier: "aggressive",
      source: "preference",
      suggested: "moderate",
      cappedBy: null,
    });
    expect(profileToTier(null, null)).toEqual({
      tier: "moderate",
      source: "default",
      suggested: null,
      cappedBy: null,
    });
  });

  it("treats horizons under three years as too short to invest", () => {
    expect(horizonTooShort({ horizon: "under_1y" })).toBe(true);
    expect(horizonTooShort({ horizon: "1_3y" })).toBe(true);
    expect(horizonTooShort({ horizon: "3_7y" })).toBe(false);
    expect(horizonTooShort(null)).toBe(false);
  });
});
