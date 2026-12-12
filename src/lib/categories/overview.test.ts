import { describe, expect, it } from "vitest";
import { budgetOverview, groupByBudget, stableDefault } from "./overview";

const row = (
  name: string,
  budgetMonthlyCents: number | null,
  spentThisMonthCents: number,
  unconverted: string[] = [],
  budgetSet = budgetMonthlyCents ? { cents: budgetMonthlyCents, currency: "EUR" } : null,
) => ({ name, budgetMonthlyCents, budgetSet, spentThisMonthCents, unconverted });
/** A budget in pounds, which have no rate. */
const pounds = (name: string, spentCents: number) =>
  row(name, null, spentCents, [], { cents: 5_000, currency: "GBP" });

describe("budgetOverview", () => {
  it("adds up the budgets and leaves unbudgeted spending out", () => {
    const o = budgetOverview(
      [row("a", 20_000, 5_000), row("b", 10_000, 4_000), row("c", null, 99_000)],
      11,
      30,
    );
    expect(o).toEqual({
      budgetCents: 30_000,
      spentCents: 9_000,
      status: { kind: "under", leftCents: 21_000 },
      paceCents: 11_000,
      perDayCents: 1_050, // 20 days left, today included
      missingBudgets: [],
    });
  });

  it("names the currency of a budget it can't count, and leaves out its spending", () => {
    const o = budgetOverview([row("a", 20_000, 5_000), pounds("b", 4_000)], 11, 30);
    expect(o).toMatchObject({ budgetCents: 20_000, spentCents: 5_000, missingBudgets: ["GBP"] });
    expect(o.status).toEqual({ kind: "under", leftCents: 15_000 });
    // One that converts to nothing isn't missing a rate.
    const tiny = row("c", 0, 0, [], { cents: 1, currency: "JPY" });
    expect(budgetOverview([tiny], 11, 30).missingBudgets).toEqual([]);
    // Only that one: nothing to compare, but not "no budgets" either.
    const only = budgetOverview([pounds("b", 4_000)], 11, 30);
    expect([only.status.kind, only.missingBudgets]).toEqual(["none", ["GBP"]]);
  });

  it("gives what's left to the last day of the month", () => {
    expect(budgetOverview([row("a", 3_000, 1_000)], 30, 30).perDayCents).toBe(2_000);
  });

  it("has nothing to spend a day when over, or when some spending is unknown", () => {
    const over = budgetOverview([row("a", 1_000, 3_000)], 10, 30);
    expect(over.status).toMatchObject({ kind: "over", overCents: 2_000 });
    expect(over.perDayCents).toBeNull();
    const unknown = budgetOverview([row("a", 9_000, 3_000, ["GBP"])], 10, 30);
    expect(unknown.status).toEqual({ kind: "unknown", currencies: ["GBP"] });
    expect(unknown.perDayCents).toBeNull();
    // Unknown spending outside the budgets changes nothing in them.
    const outside = [row("a", 9_000, 3_000), row("b", null, 0, ["GBP"])];
    expect(budgetOverview(outside, 10, 30).status.kind).toBe("under");
  });
});

it("groupByBudget puts the fullest budget and the biggest spending first", () => {
  const g = groupByBudget([
    row("half", 10_000, 5_000),
    row("idle", null, 0),
    row("small", null, 100),
    row("over", 1_000, 2_000),
    row("foreign", null, 0, ["GBP"]),
    row("big", null, 900),
    row("zero", 0, 0),
    pounds("pounds", 99_000),
    pounds("more pounds", 0),
  ]);
  const names = (rows: { name: string }[]) => rows.map((r) => r.name);
  expect(names(g.budgeted)).toEqual(["over", "half", "pounds", "more pounds"]);
  expect(names(g.unbudgeted)).toEqual(["big", "small", "foreign"]);
  expect(names(g.unused)).toEqual(["idle", "zero"]);
});

describe("stableDefault", () => {
  const cat = (id: number, budgetMonthlyCents: number | null, spentThisMonthCents: number) => ({
    id,
    budgetMonthlyCents,
    spentThisMonthCents,
  });

  it("stays on the same category when a budget save reorders the list", () => {
    const a = cat(1, 10_000, 9_000);
    const b = cat(2, 10_000, 8_000);
    expect(stableDefault([a, b])?.id).toBe(1);
    // A's budget raised to 200: B now comes first in the list, A stays open.
    expect(stableDefault([b, { ...a, budgetMonthlyCents: 20_000 }])?.id).toBe(1);
  });

  it("breaks a tie on the lowest id, and has nothing for no rows", () => {
    expect(stableDefault([cat(5, null, 0), cat(3, null, 0)])?.id).toBe(3);
    expect(stableDefault([])).toBeUndefined();
  });
});
