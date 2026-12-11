import { describe, expect, it } from "vitest";
import { budgetOverview, groupByBudget } from "./overview";

const row = (
  name: string,
  budgetMonthlyCents: number | null,
  spentThisMonthCents: number,
  unconverted: string[] = [],
) => ({ name, budgetMonthlyCents, spentThisMonthCents, unconverted });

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
    });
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
  ]);
  const names = (rows: { name: string }[]) => rows.map((r) => r.name);
  expect(names(g.budgeted)).toEqual(["over", "half"]);
  expect(names(g.unbudgeted)).toEqual(["big", "small", "foreign"]);
  expect(names(g.unused)).toEqual(["idle", "zero"]);
});
