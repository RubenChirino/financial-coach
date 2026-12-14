import { describe, expect, it } from "vitest";
import { BPS } from "../types";
import { type CurrentRec, currentWeights, decideStability, SLEEVE_MOVE_BPS } from "./stability";
import type { PlanHolding, TierPlan } from "./validate";

const rec = (
  listingId: number,
  sleeve: CurrentRec["sleeve"],
  weightBps: number,
  origin: CurrentRec["origin"] = "llm",
): CurrentRec => ({ listingId, sleeve, weightBps, origin, rationale: "Because." });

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
  it("lets a model's plan with reasons replace the same one saved without any", () => {
    const same = plan("llm", [
      [1, "core_equity", 6_000],
      [2, "fixed_income", 3_000],
      [3, "real_assets", 700],
    ]);
    const explained = {
      ...same,
      holdings: same.holdings.map((h) => ({ ...h, reason: "It spreads the risk." })),
    };
    const wordless = CURRENT.map((r) => ({ ...r, rationale: null }));
    expect(decideStability(wordless, explained, NONE)).toMatchObject({ reason: "model_review" });
    expect(decideStability(wordless, same, NONE).action).toBe("keep");
    expect(decideStability(CURRENT, explained, NONE).action).toBe("keep");
  });

  it("takes a fuller explanation of the same plan, never a thinner one or another fund", () => {
    const explained = (id: number, reasons: (string | null)[], summary: string | null = null) => {
      const p = plan("llm", [
        [id, "core_equity", 6_000],
        [2, "fixed_income", 3_000],
        [3, "real_assets", 700],
      ]);
      const holdings = p.holdings.map((h, i) => ({ ...h, reason: reasons[i] ?? null }));
      return { ...p, holdings, summary };
    };
    const saved = (...r: (string | null)[]) =>
      CURRENT.map((c, i) => ({ ...c, rationale: r[i] ?? null }));
    const action = (...a: Parameters<typeof decideStability>) => decideStability(...a).action;
    const all = ["A.", "B.", "C."];
    expect(action(saved("A."), explained(1, all), NONE)).toBe("replace");
    // It would lose a reason the saved plan has.
    expect(action(saved("A."), explained(1, [null, "B.", "C."]), NONE)).toBe("keep");
    // Only the summary was missing.
    expect(action(saved(...all), explained(1, all, "Calm."), NONE, null, false)).toBe("replace");
    expect(action(saved(...all), explained(1, all, "Calm."), NONE, null, true)).toBe("keep");
    // Another anchor is a change of plan, whatever it explains.
    expect(action(saved(), explained(9, all, "Calm."), NONE, null, false)).toBe("keep");
  });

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

describe("plans made by the optimizer", () => {
  const moved = (origin: TierPlan["origin"]) =>
    plan(origin, [
      [1, "core_equity", 6_400],
      [2, "fixed_income", 2_600],
      [3, "real_assets", 700],
    ]);
  const as = (origin: CurrentRec["origin"]) => CURRENT.map((r) => ({ ...r, origin }));

  it("replace a rules-only set but never a model-reviewed one", () => {
    const same = plan(
      "quant",
      CURRENT.map((r) => [r.listingId, r.sleeve, r.weightBps]),
    );
    expect(decideStability(as("baseline"), same, NONE)).toMatchObject({
      action: "replace",
      reason: "quant_plan",
    });
    expect(decideStability(as("llm"), moved("quant"), NONE).action).toBe("keep");
    expect(decideStability(as("quant"), moved("baseline"), NONE).action).toBe("keep");
  });

  it("give way to the model's review", () => {
    expect(
      decideStability(
        as("quant"),
        plan("llm", [
          [1, "core_equity", 6_000],
          [2, "fixed_income", 3_000],
          [3, "real_assets", 700],
        ]),
        NONE,
      ),
    ).toMatchObject({ action: "replace", reason: "model_review" });
  });

  it("need a move to be worth what it costs", () => {
    const decide = (gainBps: number, costBps: number) =>
      decideStability(as("quant"), moved("quant"), NONE, { gainBps, costBps });
    expect(decide(12, 8)).toMatchObject({ action: "replace", reason: "sleeve_moved" });
    expect(decide(8, 12)).toEqual({
      action: "keep",
      movedBps: 400,
      notWorthIt: { gainBps: 8, costBps: 12 },
    });
    // A plan of a higher kind pays its way too, unless it barely moves anything.
    const upgrade = (next: TierPlan) =>
      decideStability(as("quant"), next, NONE, { gainBps: 8, costBps: 12 });
    expect(upgrade(moved("llm"))).toMatchObject({ action: "keep", notWorthIt: { costBps: 12 } });
    expect(
      decideStability(as("quant"), moved("llm"), NONE, { gainBps: 12, costBps: 8 }),
    ).toMatchObject({ action: "replace", reason: "sleeve_moved" });
    const nudged = plan("llm", [
      [1, "core_equity", 6_100],
      [2, "fixed_income", 2_900],
      [3, "real_assets", 700],
    ]);
    expect(upgrade(nudged)).toMatchObject({ action: "replace", reason: "model_review" });
    // An instrument that can't be recommended goes whatever it costs.
    expect(
      decideStability(as("quant"), moved("quant"), new Set([3]), { gainBps: 0, costBps: 99 }),
    ).toMatchObject({ action: "replace", reason: "invalid_instrument" });
  });
});
