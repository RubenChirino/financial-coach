import type { InvestorProfile } from "@/lib/opportunities/profile-types";
import { BPS, SLEEVES, type Sleeve, type Tier } from "./types";

/**
 * The three model portfolios ("tiers") and their sleeve bands. Client-safe
 * and pure.
 *
 * Sleeves are mutually exclusive and a tier's targets sum to 10_000 bps. The
 * satellite (single stocks and thematic ETFs) is carved out of the equity
 * budget: the rules-based baseline leaves it at 0, so core equity takes the
 * whole equity target, and the model refinement may fill it within its band.
 * Bands are absolute: a target ± 5 percentage points, or an explicit range.
 *
 * Equity/rest follows three of MyInvestor's rungs: 39/61, 60/40 and 78/22.
 */

/** A weight range in bps of the whole portfolio. */
export interface Band {
  target: number;
  min: number;
  max: number;
}

export interface TierSpec {
  tier: Tier;
  /** Core equity plus satellite. */
  equity: Band;
  /** Part of `equity`; the baseline keeps it at 0. */
  satellite: Band;
  fixedIncome: Band;
  realAssets: Band;
  cash: Band;
  /** Recommended holding period, in years. */
  horizonYears: { min: number; max: number };
  /**
   * Per-holding caps in bps of the portfolio, for the satellite. Null means
   * that kind of holding isn't used in the tier. A core fund may fill its
   * whole sleeve.
   */
  caps: { stock: number | null; thematic: number | null };
  /**
   * Bounded tilts inside the core sleeves. Core equity keeps one global
   * anchor fund holding at least `anchorMinShare` of the sleeve, plus up to
   * `equityFunds` regional or factor funds of at most `equityMaxBps` of the
   * portfolio each. Fixed income keeps its anchor plus at most `bondFunds`
   * fund of another duration or exposure, holding at most `bondMaxShare` of
   * the sleeve. Shares are in bps of the sleeve.
   */
  tilts: {
    equityFunds: number;
    equityMaxBps: number;
    anchorMinShare: number;
    bondFunds: number;
    bondMaxShare: number;
  };
}

/** At most this many satellite holdings: keeps the portfolio readable. */
export const MAX_SATELLITE_HOLDINGS = 6;

const tilts = (equityMaxBps: number): TierSpec["tilts"] => ({
  equityFunds: 2,
  equityMaxBps,
  anchorMinShare: 7_000,
  bondFunds: 1,
  bondMaxShare: 4_000,
});

const around = (target: number, spread = 500): Band => ({
  target,
  min: Math.max(0, target - spread),
  max: Math.min(BPS, target + spread),
});

export const TIER_SPECS: Readonly<Record<Tier, TierSpec>> = {
  conservative: {
    tier: "conservative",
    equity: around(3900),
    satellite: { target: 0, min: 0, max: 0 },
    fixedIncome: around(5100),
    realAssets: { target: 500, min: 0, max: 1000 },
    cash: { target: 500, min: 0, max: 1000 },
    horizonYears: { min: 3, max: 5 },
    caps: { stock: null, thematic: null },
    tilts: tilts(400),
  },
  moderate: {
    tier: "moderate",
    equity: around(6000),
    satellite: { target: 500, min: 0, max: 1000 },
    fixedIncome: around(3000),
    realAssets: { target: 700, min: 200, max: 1200 },
    cash: { target: 300, min: 0, max: 800 },
    horizonYears: { min: 5, max: 7 },
    caps: { stock: 250, thematic: 500 },
    tilts: tilts(800),
  },
  aggressive: {
    tier: "aggressive",
    equity: around(7800),
    satellite: { target: 1000, min: 0, max: 1500 },
    fixedIncome: around(1500),
    realAssets: { target: 500, min: 0, max: 1000 },
    cash: { target: 200, min: 0, max: 700 },
    horizonYears: { min: 7, max: 15 },
    caps: { stock: 400, thematic: 500 },
    tilts: tilts(1_200),
  },
};

export type SleeveWeights = Record<Sleeve, number>;

export function emptyWeights(): SleeveWeights {
  return { core_equity: 0, satellite: 0, fixed_income: 0, real_assets: 0, cash: 0 };
}

/**
 * Target weight per sleeve. `baseline` leaves the satellite at 0 (core equity
 * takes the whole equity target); `model` gives the satellite its target.
 */
export function sleeveTargets(spec: TierSpec, mode: "baseline" | "model"): SleeveWeights {
  const satellite = mode === "baseline" ? 0 : spec.satellite.target;
  return {
    core_equity: spec.equity.target - satellite,
    satellite,
    fixed_income: spec.fixedIncome.target,
    real_assets: spec.realAssets.target,
    cash: spec.cash.target,
  };
}

/** What a band is checked against: the equity group or one sleeve. */
export type BandGroup = "equity" | Exclude<Sleeve, "core_equity">;

export interface BandBreak {
  group: BandGroup;
  value: number;
  min: number;
  max: number;
}

/** The bands of a tier, keyed by what they constrain. */
export function bandsOf(spec: TierSpec): Record<BandGroup, Band> {
  return {
    equity: spec.equity,
    satellite: spec.satellite,
    fixed_income: spec.fixedIncome,
    real_assets: spec.realAssets,
    cash: spec.cash,
  };
}

export function groupWeight(weights: SleeveWeights, group: BandGroup): number {
  return group === "equity" ? weights.core_equity + weights.satellite : weights[group];
}

/** Every band the weights break; empty when they all fit. */
export function bandBreaks(spec: TierSpec, weights: SleeveWeights): BandBreak[] {
  const out: BandBreak[] = [];
  for (const [group, band] of Object.entries(bandsOf(spec)) as [BandGroup, Band][]) {
    const value = groupWeight(weights, group);
    if (value < band.min || value > band.max)
      out.push({ group, value, min: band.min, max: band.max });
  }
  return out;
}

export function sumWeights(weights: SleeveWeights): number {
  return SLEEVES.reduce((s, k) => s + weights[k], 0);
}

/** "60/40": equity and everything else, in whole percent. */
export function equityRest(spec: TierSpec): string {
  return `${Math.round(spec.equity.target / 100)}/${Math.round((BPS - spec.equity.target) / 100)}`;
}

// ---------------------------------------------------------------------------
// Profile → tier
// ---------------------------------------------------------------------------

export type TierSource = "preference" | "profile" | "default";
export type TierCap = "horizon" | "age";

export interface TierChoice {
  /** The tier shown as the user's. */
  tier: Tier;
  source: TierSource;
  /** What the questionnaire alone suggests, when there is a profile. */
  suggested: Tier | null;
  /** Why the suggestion is lower than the risk answer alone would give. */
  cappedBy: TierCap | null;
}

type ProfileInput = Pick<InvestorProfile, "riskTolerance" | "horizon" | "ageRange">;

const ORDER: readonly Tier[] = ["conservative", "moderate", "aggressive"];

/** "Selling all or some after a 20% fall" is a cautious answer. */
const BY_RISK: Readonly<Record<InvestorProfile["riskTolerance"], Tier>> = {
  sell_all: "conservative",
  sell_some: "conservative",
  hold: "moderate",
  buy_more: "aggressive",
};

/** The highest tier a horizon allows: each tier has a minimum holding period. */
const HORIZON_CAP: Readonly<Record<InvestorProfile["horizon"], Tier>> = {
  under_1y: "conservative",
  "1_3y": "conservative",
  "3_7y": "moderate",
  "7_15y": "aggressive",
  over_15y: "aggressive",
};

const lower = (a: Tier, b: Tier): Tier => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

/**
 * The tier for a profile: the risk answer picks it, capped by the horizon
 * and, from 65, at moderate. A preferred tier in settings overrides it; no
 * profile and no preference gives moderate as a neutral default.
 */
export function profileToTier(profile: ProfileInput | null, preferred: Tier | null): TierChoice {
  let suggested: Tier | null = null;
  let cappedBy: TierCap | null = null;
  if (profile) {
    const byRisk = BY_RISK[profile.riskTolerance];
    let tier = lower(byRisk, HORIZON_CAP[profile.horizon]);
    if (tier !== byRisk) cappedBy = "horizon";
    if (profile.ageRange === "65_plus" && tier === "aggressive") {
      tier = "moderate";
      cappedBy ??= "age";
    }
    suggested = tier;
  }
  if (preferred) return { tier: preferred, source: "preference", suggested, cappedBy };
  if (suggested) return { tier: suggested, source: "profile", suggested, cappedBy };
  return { tier: "moderate", source: "default", suggested: null, cappedBy: null };
}

/** Under three years, money is better kept in deposits or a money market fund. */
export function horizonTooShort(profile: Pick<InvestorProfile, "horizon"> | null): boolean {
  return profile?.horizon === "under_1y" || profile?.horizon === "1_3y";
}
