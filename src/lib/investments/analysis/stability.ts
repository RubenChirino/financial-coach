import { emptyWeights, type SleeveWeights } from "../tiers";
import { BPS, type RecOrigin, SLEEVES, type Sleeve } from "../types";
import type { SwitchValue } from "./quant";
import { planWeights, type TierPlan } from "./validate";

/**
 * Whether a new analysis replaces a tier's current recommendations. Pure.
 *
 * Recommendations that change on every run are noise, and noise costs fees
 * and taxes. So the current set is replaced only when there is none yet, one
 * of its instruments can no longer be recommended, a sleeve moves by at least
 * three percentage points, a tilt fund inside a core sleeve moves by as much,
 * or a plan of a higher kind arrives (the optimizer's for a set the rules
 * alone produced, the model's for either). A plan of a lower kind never
 * replaces a set unless an instrument became invalid: a model that is down
 * for one run must not undo its last review.
 *
 * A move that large must also pay for itself, whoever made the plan: when the
 * risk model can compare the two plans, the new one has to add more expected
 * utility than the change costs in fees and tax (`switchValue`). Otherwise
 * the set is kept and the run is journaled as a reconfirmation. A plan of a
 * higher kind that barely moves anything replaces the set without that check:
 * sales are only suggested when a band breaks, so it brings no trades of its own.
 * The same goes for a model's plan of the same instruments that explains all
 * the saved one did and something it didn't, which is what a model that
 * stopped partway, or a claim that failed its check, leaves behind. A change
 * of instrument never gets in that way.
 */

export const SLEEVE_MOVE_BPS = 300;

export interface CurrentRec {
  listingId: number;
  sleeve: Sleeve;
  weightBps: number;
  origin: RecOrigin;
  /** Why it is in the plan, in words; null without an explanation. */
  rationale: string | null;
}

export const REPLACE_REASONS = [
  "first",
  "invalid_instrument",
  "sleeve_moved",
  "tilt_moved",
  "quant_plan",
  "model_review",
] as const;
export type ReplaceReason = (typeof REPLACE_REASONS)[number];

/** Which plans may replace which: each kind builds on the one before. */
const RANK: Readonly<Record<RecOrigin, number>> = { baseline: 0, quant: 1, llm: 2 };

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
  | {
      action: "keep";
      movedBps: number;
      /** Set when the change was large enough but not worth its cost. */
      notWorthIt?: SwitchValue;
    };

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

/** Whether a model's plan has every word the saved one had, about the same instruments, and more. */
function explainsMore(
  current: readonly CurrentRec[],
  plan: TierPlan,
  summarized: boolean,
): boolean {
  if (plan.origin !== "llm" || current.length !== plan.holdings.length) return false;
  const saved = new Map(current.map((r) => [r.listingId, r]));
  let more = plan.summary !== null && !summarized;
  if (summarized && !plan.summary) return false;
  for (const h of plan.holdings) {
    const r = saved.get(h.listingId);
    if (r?.sleeve !== h.sleeve || (r.rationale && !h.reason)) return false;
    if (h.reason && !r.rationale) more = true;
  }
  return more;
}

export function decideStability(
  current: readonly CurrentRec[],
  plan: TierPlan,
  blockedListings: ReadonlySet<number>,
  value: SwitchValue | null = null,
  /** The saved plan has a summary in words. */
  summarized = false,
): StabilityDecision {
  const after = planWeights(plan);
  if (current.length === 0) return { action: "replace", reason: "first", movedBps: 0 };
  const before = currentWeights(current);
  const movedBps = Math.max(...SLEEVES.map((s) => Math.abs(after[s] - before[s])));
  if (current.some((r) => blockedListings.has(r.listingId))) {
    return { action: "replace", reason: "invalid_instrument", movedBps };
  }
  const currentRank = Math.max(...current.map((r) => RANK[r.origin]));
  const rank = RANK[plan.origin];
  if (rank < currentRank) return { action: "keep", movedBps };
  const tiltBps = tiltMoveBps(current, plan);
  const large = movedBps >= SLEEVE_MOVE_BPS || tiltBps >= SLEEVE_MOVE_BPS;
  if (large && value && value.gainBps <= value.costBps) {
    return { action: "keep", movedBps, notWorthIt: value };
  }
  if (rank > currentRank || explainsMore(current, plan, summarized)) {
    const reason = plan.origin === "llm" ? "model_review" : "quant_plan";
    return {
      action: "replace",
      reason: movedBps >= SLEEVE_MOVE_BPS ? "sleeve_moved" : reason,
      movedBps,
    };
  }
  if (!large) return { action: "keep", movedBps };
  return movedBps >= SLEEVE_MOVE_BPS
    ? { action: "replace", reason: "sleeve_moved", movedBps }
    : { action: "replace", reason: "tilt_moved", movedBps: tiltBps };
}
