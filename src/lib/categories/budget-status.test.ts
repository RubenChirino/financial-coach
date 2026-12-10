import { describe, expect, it } from "vitest";
import { budgetStatus } from "./budget-status";

describe("budgetStatus", () => {
  it("gives what is left when every amount was converted", () => {
    expect(
      budgetStatus({ budgetMonthlyCents: 10_000, spentThisMonthCents: 4_000, unconverted: [] }),
    ).toEqual({ kind: "under", leftCents: 6_000 });
  });

  it("doesn't know what is left while some spending has no exchange rate", () => {
    expect(
      budgetStatus({
        budgetMonthlyCents: 10_000,
        spentThisMonthCents: 4_000,
        unconverted: ["GBP"],
      }),
    ).toEqual({ kind: "unknown", currencies: ["GBP"] });
  });

  it("is over budget on the converted part alone, complete or not", () => {
    for (const unconverted of [[], ["GBP"]]) {
      expect(
        budgetStatus({ budgetMonthlyCents: 10_000, spentThisMonthCents: 10_800, unconverted }),
      ).toEqual({ kind: "over", overCents: 800 });
    }
  });

  it("has no status without a budget", () => {
    expect(
      budgetStatus({ budgetMonthlyCents: null, spentThisMonthCents: 4_000, unconverted: ["GBP"] }),
    ).toEqual({ kind: "none" });
  });
});
