import { describe, expect, it } from "vitest";
import { BPS } from "../types";
import { type CurrentRec, currentWeights, decideStability, SLEEVE_MOVE_BPS } from "./stability";
import type { PlanHolding, TierPlan } from "./validate";

const rec = (
  listingId: number,
  sleeve: CurrentRec["sleeve"],
  weightBps: number,
  origin: CurrentRec["origin"] = "llm",
): CurrentRec => ({ listingId, sleeve, weightBps, origin });

const holding = (listingId: number, sleeve: PlanHolding["sleeve"], weightBps: number) => ({
  listingId,
  securityId: listingId,
  symbol: `S${listingId}`,
  sleeve,
  weightBps,
  replacesListingId: null,
  reason: null,
  stats: [],
  sources: [],
});

function plan(
  origin: TierPlan["origin"],
  rows: [number, PlanHolding["sleeve"], number][],
): TierPlan {
  const holdings = rows.map(([id, sleeve, w]) => holding(id, sleeve, w));
  return {
    tier: "moderate",
    origin,
    holdings,
    cashBps: BPS - holdings.reduce((s, x) => s + x.weightBps, 0),
    summary: null,
    continuity: null,
  };
}

const CURRENT = [
  rec(1, "core_equity", 6_000),
  rec(2, "fixed_income", 3_000),
  rec(3, "real_assets", 700),
];
const NONE = new Set<number>();

describe("decideStability", () => {
  it("writes the first plan for a tier", () => {
    expect(decideStability([], plan("baseline", [[1, "core_equity", 6_000]]), NONE)).toEqual({
      action: "replace",
      reason: "first",
      movedBps: 0,
    });
  });

  it("keeps a plan whose sleeves moved less than three points, and journals it as reconfirmed", () => {
    const next = plan("llm", [
      [1, "core_equity", 6_100],
      [2, "fixed_income", 2_900],
      [3, "real_assets", 700],
    ]);
    expect(decideStability(CURRENT, next, NONE)).toEqual({ action: "keep", movedBps: 100 });
  });

  it("replaces the plan when a sleeve moves three points or more", () => {
    const next = plan("llm", [
      [1, "core_equity", 6_000 + SLEEVE_MOVE_BPS],
      [2, "fixed_income", 3_000 - SLEEVE_MOVE_BPS],
      [3, "real_assets", 700],
    ]);
    expect(decideStability(CURRENT, next, NONE)).toMatchObject({
      action: "replace",
      reason: "sleeve_moved",
      movedBps: SLEEVE_MOVE_BPS,
    });
  });

  it("replaces a plan holding an instrument that can't be recommended any more", () => {
    const next = plan("baseline", [
      [9, "core_equity", 6_000],
      [2, "fixed_income", 3_000],
      [3, "real_assets", 700],
    ]);
    expect(decideStability(CURRENT, next, new Set([1]))).toMatchObject({
      action: "replace",
      reason: "invalid_instrument",
    });
  });

  it("never lets a rules-only run undo a model-reviewed plan", () => {
    // Even a large move: the model may just be down for this run.
    const next = plan("baseline", [
      [1, "core_equity", 5_000],
      [2, "fixed_income", 4_000],
      [3, "real_assets", 700],
    ]);
    expect(decideStability(CURRENT, next, NONE)).toEqual({ action: "keep", movedBps: 1_000 });
  });

  it("lets a model review replace a rules-only plan, however small the change", () => {
    const rulesOnly = CURRENT.map((r) => ({ ...r, origin: "baseline" as const }));
    const next = plan("llm", [
      [1, "core_equity", 6_000],
      [2, "fixed_income", 3_000],
      [3, "real_assets", 700],
    ]);
    expect(decideStability(rulesOnly, next, NONE)).toEqual({
      action: "replace",
      reason: "model_review",
      movedBps: 0,
    });
  });
});

describe("currentWeights", () => {
  it("adds the weights by sleeve; what the rows leave is cash", () => {
    expect(currentWeights(CURRENT)).toEqual({
      core_equity: 6_000,
      satellite: 0,
      fixed_income: 3_000,
      real_assets: 700,
      cash: 300,
    });
  });
});

describe("tilts", () => {
  it("replaces the set when a tilt fund moves by the threshold inside its sleeve", () => {
    const current = [
      rec(1, "core_equity", 5_500),
      rec(2, "fixed_income", 3_000),
      rec(3, "real_assets", 700),
    ];
    // Same sleeve weights: 3 points move from the anchor to a new tilt fund.
    const next = plan("llm", [
      [1, "core_equity", 5_500 - SLEEVE_MOVE_BPS],
      [9, "core_equity", SLEEVE_MOVE_BPS],
      [2, "fixed_income", 3_000],
      [3, "real_assets", 700],
    ]);
    expect(decideStability(current, next, new Set())).toEqual({
      action: "replace",
      reason: "tilt_moved",
      movedBps: SLEEVE_MOVE_BPS,
    });
  });

  it("ignores a swap between anchors and small tilt changes", () => {
    const current = [
      rec(1, "core_equity", 5_000),
      rec(9, "core_equity", 500),
      rec(2, "fixed_income", 3_000),
    ];
    const next = plan("llm", [
      [4, "core_equity", 4_900],
      [9, "core_equity", 600],
      [2, "fixed_income", 3_000],
    ]);
    expect(decideStability(current, next, new Set()).action).toBe("keep");
  });
});
