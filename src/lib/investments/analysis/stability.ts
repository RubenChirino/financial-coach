import { emptyWeights, type SleeveWeights } from "../tiers";
import { BPS, SLEEVES, type Sleeve } from "../types";
import { planWeights, type TierPlan } from "./validate";

/**
 * Whether a new analysis replaces a tier's current recommendations. Pure.
 *
 * Recommendations that change on every run are noise, and noise costs fees
 * and taxes. So the current set is replaced only when there is none yet, one
 * of its instruments can no longer be recommended, a sleeve moves by at least
 * three percentage points, a tilt fund inside a core sleeve moves by as much,
 * or a model-reviewed plan arrives for a set the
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

export type ReplaceReason =
  | "first"
  | "invalid_instrument"
  | "sleeve_moved"
  | "tilt_moved"
  | "model_review";

const TILTED: readonly Sleeve[] = ["core_equity", "fixed_income"];

/**
 * Weight per listing held next to each tilted sleeve's anchor (its largest
 * line). Anchors are left out: a swap between near-identical anchor funds
 * is not a change of exposure.
 */
export function tiltWeights(
  rows: readonly { listingId: number; sleeve: Sleeve; weightBps: number }[],
): Map<number, number> {
  const out = new Map<number, number>();
  for (const sleeve of TILTED) {
    const lines = rows
      .filter((r) => r.sleeve === sleeve)
      .sort((a, b) => b.weightBps - a.weightBps || a.listingId - b.listingId);
    for (const r of lines.slice(1)) out.set(r.listingId, (out.get(r.listingId) ?? 0) + r.weightBps);
  }
  return out;
}

function tiltMoveBps(current: readonly CurrentRec[], plan: Pick<TierPlan, "holdings">): number {
  const before = tiltWeights(current);
  const after = tiltWeights(plan.holdings);
  let moved = 0;
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    moved = Math.max(moved, Math.abs((after.get(id) ?? 0) - (before.get(id) ?? 0)));
  }
  return moved;
}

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
  const tiltBps = tiltMoveBps(current, plan);
  if (tiltBps >= SLEEVE_MOVE_BPS) {
    return { action: "replace", reason: "tilt_moved", movedBps: tiltBps };
  }
  if (plan.origin === "llm" && current.every((r) => r.origin === "baseline")) {
    return { action: "replace", reason: "model_review", movedBps };
  }
  return { action: "keep", movedBps };
}
