import { emptyWeights, type SleeveWeights } from "../tiers";
import { BPS, SLEEVES, type Sleeve } from "../types";
import { planWeights, type TierPlan } from "./validate";

/**
 * Whether a new analysis replaces a tier's current recommendations. Pure.
 *
 * Recommendations that change on every run are noise, and noise costs fees
 * and taxes. So the current set is replaced only when there is none yet, one
 * of its instruments can no longer be recommended, a sleeve moves by at least
 * three percentage points, or a model-reviewed plan arrives for a set the
 * rules alone produced. A rules-only plan never replaces a model-reviewed
 * set unless an instrument became invalid: a model that is down for one run
 * must not undo its last review. Otherwise the set is kept and the run is
 * journaled as a reconfirmation.
 */

export const SLEEVE_MOVE_BPS = 300;

export interface CurrentRec {
  listingId: number;
  sleeve: Sleeve;
  weightBps: number;
  origin: "baseline" | "llm";
}

export type ReplaceReason = "first" | "invalid_instrument" | "sleeve_moved" | "model_review";

export type StabilityDecision =
  | { action: "replace"; reason: ReplaceReason; movedBps: number }
  | { action: "keep"; movedBps: number };

/** Sleeve weights of a stored set; what the rows don't cover is cash. */
export function currentWeights(
  recs: readonly Pick<CurrentRec, "sleeve" | "weightBps">[],
): SleeveWeights {
  const w = emptyWeights();
  let total = 0;
  for (const r of recs) {
    w[r.sleeve] += r.weightBps;
    total += r.weightBps;
  }
  w.cash += Math.max(0, BPS - total);
  return w;
}

export function decideStability(
  current: readonly CurrentRec[],
  plan: TierPlan,
  blockedListings: ReadonlySet<number>,
): StabilityDecision {
  const after = planWeights(plan);
  if (current.length === 0) return { action: "replace", reason: "first", movedBps: 0 };
  const before = currentWeights(current);
  const movedBps = Math.max(...SLEEVES.map((s) => Math.abs(after[s] - before[s])));
  if (current.some((r) => blockedListings.has(r.listingId))) {
    return { action: "replace", reason: "invalid_instrument", movedBps };
  }
  if (plan.origin === "baseline" && current.some((r) => r.origin === "llm")) {
    return { action: "keep", movedBps };
  }
  if (movedBps >= SLEEVE_MOVE_BPS) return { action: "replace", reason: "sleeve_moved", movedBps };
  if (plan.origin === "llm" && current.every((r) => r.origin === "baseline")) {
    return { action: "replace", reason: "model_review", movedBps };
  }
  return { action: "keep", movedBps };
}
