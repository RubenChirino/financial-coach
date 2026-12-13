import {
  type Baseline,
  type BaselineOptions,
  type CoreSleeve,
  compareForBaseline,
  eligible,
  TILT_EXPOSURES,
  type UniverseItem,
} from "../baseline";
import type { FundamentalsView } from "../fundamentals/types";
import type { SeriesStats } from "../stats";
import { TIER_SPECS } from "../tiers";
import type { Sleeve, Tier } from "../types";
import {
  DISABLED_FACTORS,
  type Factor,
  type FactorScores,
  MIN_FACTOR_OBSERVATIONS,
  scoreFactors,
} from "./factors";

/**
 * What the model may choose from, per tier. Pure.
 *
 *  - Each core sleeve: the baseline's fund plus up to two alternatives with
 *    the same exposure, ranked like the baseline (a swap must not change
 *    what the sleeve holds, only which fund holds it).
 *  - Core equity and fixed income: the best fund of each tilt exposure
 *    (`TILT_EXPOSURES`), ranked the same way, that the sleeve may add next
 *    to its anchor within `TierSpec.tilts`.
 *  - The satellite, where the tier has one: satellites the user holds, then
 *    the rest ranked by their composite factor score (`factors.ts`).
 *
 * Instruments without a current price are left out unless the user holds
 * them: their statistics describe another market.
 *
 * The satellite ranking uses market data and curation only, never holdings,
 * so the company news fetched for its top names reveals nothing about a
 * portfolio.
 */

/** core: a sleeve's anchor (one per sleeve); tilt: a bounded addition to it. */
export type CandidateKind = "core" | "tilt" | "stock" | "thematic";

export interface CandidateSource extends UniverseItem {
  stats: SeriesStats | null;
  /** Against the tier's equity benchmark; null without enough common days. */
  beta: number | null;
  /**
   * Has a price from the last few days (`freshness.ts`). False leaves it out
   * of the candidates unless the user holds it; unset counts as current.
   */
  fresh?: boolean;
  /** Stocks with public filings: trailing fundamentals and the price's earnings yield. */
  fundamentals?: FundamentalsView | null;
  /** How it compares with its peers (`scoreFactors`); null or unset without a year of data. */
  factors?: FactorScores | null;
}

/** May be offered: current data, or something the user holds. */
const usable = (i: Pick<CandidateSource, "fresh" | "held">) => i.fresh !== false || i.held;

export interface Candidate extends CandidateSource {
  /** The sleeve it fills in this tier. */
  sleeve: Sleeve;
  kind: CandidateKind;
  /** The baseline's fund for its sleeve. */
  baseline: boolean;
  /** For core candidates the exposure the sleeve keeps; for tilts, the one they add. */
  exposure: string | null;
}

export const MAX_CANDIDATES = 32;
export const CORE_ALTERNATIVES = 2;
export function satelliteKind(item: Pick<UniverseItem, "vehicle">): "stock" | "thematic" {
  return item.vehicle === "stock" ? "stock" : "thematic";
}

/** The year's total return over its volatility: the tie-break between equal scores. Null without a year of data. */
export function momentumScore(stats: SeriesStats | null): number | null {
  if (!stats || stats.observations < MIN_FACTOR_OBSERVATIONS) return null;
  const r = stats.returns.y1;
  const v = stats.vol252;
  if (r === null || v === null || v <= 0) return null;
  return r / v;
}

/**
 * Recommendable satellites with a year of data, best composite score first
 * (all equal when there are too few peers to compare). Never looks at holdings,
 * nor at momentum when that factor is off.
 */
export function rankSatellites<T extends Omit<CandidateSource, "held" | "beta">>(
  items: readonly T[],
  disabled: ReadonlySet<Factor> = DISABLED_FACTORS,
): T[] {
  const satellites = items.filter((i) => i.blocked === null && i.sleeve === "satellite");
  const scores = scoreFactors(satellites, disabled);
  const tieBreak = disabled.has("momentum") ? () => 0 : momentumScore;
  return satellites
    .flatMap((item) => {
      const score = scores.get(item.listingId)?.composite;
      const momentum = tieBreak(item.stats);
      return score === undefined || momentum === null ? [] : [{ item, score, momentum }];
    })
    .sort(
      (a, b) =>
        b.score - a.score || b.momentum - a.momentum || a.item.symbol.localeCompare(b.item.symbol),
    )
    .map((x) => x.item);
}

/** What a candidate adds to its source (`sleeve` overrides the source's). */
type CandidateFields = Omit<Candidate, keyof CandidateSource | "sleeve"> & { sleeve: Sleeve };

/** The best usable fund of each tilt exposure the baseline's anchors leave free. */
function tiltCandidates(
  items: readonly CandidateSource[],
  baseline: Baseline,
  opts: BaselineOptions,
): { item: CandidateSource; fields: CandidateFields }[] {
  const out: { item: CandidateSource; fields: CandidateFields }[] = [];
  for (const line of baseline.lines) {
    if (!line.pick || (line.sleeve !== "core_equity" && line.sleeve !== "fixed_income")) continue;
    const sleeve = line.sleeve;
    for (const exposure of TILT_EXPOSURES[sleeve]) {
      if (exposure === line.pick.exposure) continue;
      const best = items
        .filter((i) => usable(i) && eligible(i, sleeve, exposure))
        .sort((a, b) => compareForBaseline(a, b, opts))[0];
      if (best)
        out.push({ item: best, fields: { sleeve, kind: "tilt", baseline: false, exposure } });
    }
  }
  return out;
}

export function selectCandidates(
  tier: Tier,
  items: readonly CandidateSource[],
  baseline: Baseline,
  opts: BaselineOptions,
  max = MAX_CANDIDATES,
  disabled: ReadonlySet<Factor> = DISABLED_FACTORS,
): Candidate[] {
  const spec = TIER_SPECS[tier];
  const out: Candidate[] = [];
  const seen = new Set<number>();
  const add = (item: CandidateSource, fields: CandidateFields) => {
    if (seen.has(item.listingId) || out.length >= max) return;
    seen.add(item.listingId);
    out.push({ ...item, ...fields });
  };

  for (const line of baseline.lines) {
    const pick = line.pick;
    if (!pick) continue;
    const sleeve = line.sleeve as CoreSleeve;
    const own = items.find((i) => i.listingId === pick.item.listingId) ?? {
      ...pick.item,
      stats: null,
      beta: null,
    };
    add(own, { sleeve, kind: "core", baseline: true, exposure: pick.exposure });
    const alternatives = items
      .filter(
        (i) => i.listingId !== own.listingId && usable(i) && eligible(i, sleeve, pick.exposure),
      )
      .sort((a, b) => compareForBaseline(a, b, opts))
      .slice(0, CORE_ALTERNATIVES);
    for (const alt of alternatives) {
      add(alt, { sleeve, kind: "core", baseline: false, exposure: pick.exposure });
    }
  }

  for (const tilt of tiltCandidates(items, baseline, opts)) add(tilt.item, tilt.fields);

  if (spec.satellite.max > 0) {
    const allowed = (i: CandidateSource) =>
      satelliteKind(i) === "stock" ? spec.caps.stock !== null : spec.caps.thematic !== null;
    const pool = items.filter(
      (i) => i.sleeve === "satellite" && i.blocked === null && usable(i) && allowed(i),
    );
    const fields = (i: CandidateSource) => ({
      sleeve: "satellite" as const,
      kind: satelliteKind(i),
      baseline: false,
      exposure: i.exposureKey,
    });
    for (const held of pool.filter((i) => i.held)) add(held, fields(held));
    for (const ranked of rankSatellites(pool, disabled)) add(ranked, fields(ranked));
  }
  return out;
}
