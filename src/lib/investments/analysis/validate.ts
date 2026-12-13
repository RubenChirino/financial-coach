import type { Baseline } from "../baseline";
import { emptyWeights, type SleeveWeights } from "../tiers";
import type { RecOrigin, Sleeve, Tier } from "../types";
import type { CandidateSource } from "./candidates";
import { DEFAULT_STATS, type StatValue, statValues } from "./stat-keys";

/**
 * What a tier's plan is made of, and what code has to say about a model's
 * answer. Pure. The checks themselves are in `claims.ts`.
 */

export const CASH_SYMBOL = "CASH";
export const MAX_REASON_CHARS = 700;
export const MAX_SUMMARY_CHARS = 1_200;
export const MAX_CONTINUITY_CHARS = 800;

export type IssueCode =
  | "invalid_answer"
  | "uncited_number"
  | "missing_reason"
  | "missing_summary"
  /** The critic found it wrong or unsupported. */
  | "rejected_claim";

export interface Issue {
  code: IssueCode;
  /** English, for the repair prompt. */
  detail: string;
}

export interface ResolvedSource {
  id: string;
  title: string;
  url: string;
  publisher: string | null;
  publishedAt: number;
}

export type NoteCode = "dropped_symbol" | "dropped_citation" | "dropped_claim";

export interface ValidationNote {
  code: NoteCode;
  symbol?: string;
}

export interface PlanHolding {
  listingId: number;
  securityId: number;
  symbol: string;
  sleeve: Sleeve;
  weightBps: number;
  /** The fund this replaces in its sleeve; null for plans code makes, which keep the anchor. */
  replacesListingId: number | null;
  reason: string | null;
  stats: StatValue[];
  sources: ResolvedSource[];
}

export interface TierPlan {
  tier: Tier;
  origin: RecOrigin;
  holdings: PlanHolding[];
  /** Money kept uninvested. */
  cashBps: number;
  summary: string | null;
  continuity: string | null;
}

export function planWeights(plan: Pick<TierPlan, "holdings" | "cashBps">): SleeveWeights {
  const w = emptyWeights();
  for (const h of plan.holdings) w[h.sleeve] += h.weightBps;
  w.cash += plan.cashBps;
  return w;
}

/** The baseline as a plan: what is recommended without a model. */
export function baselinePlan(
  baseline: Baseline,
  sources: ReadonlyMap<number, Pick<CandidateSource, "stats" | "beta">>,
): TierPlan {
  const holdings: PlanHolding[] = [];
  let cashBps = 0;
  for (const line of baseline.lines) {
    const pick = line.pick;
    if (!pick) {
      cashBps += line.weightBps;
      continue;
    }
    const data = sources.get(pick.item.listingId);
    const stats = statValues(data?.stats ?? null, {
      terBps: pick.item.terBps,
      beta: data?.beta ?? null,
    }).filter((s) => DEFAULT_STATS.includes(s.key));
    holdings.push({
      listingId: pick.item.listingId,
      securityId: pick.item.securityId,
      symbol: pick.item.symbol,
      sleeve: line.sleeve,
      weightBps: line.weightBps,
      replacesListingId: null,
      reason: null,
      stats,
      sources: [],
    });
  }
  return {
    tier: baseline.tier,
    origin: "baseline",
    holdings,
    cashBps,
    summary: null,
    continuity: null,
  };
}
