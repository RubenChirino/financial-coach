import { describe, expect, it } from "vitest";
import { sleeveDrift } from "./drift";

const plan = { core_equity: 6_000, satellite: 1_000, fixed_income: 3_000, real_assets: 0, cash: 0 };

describe("sleeveDrift", () => {
  it("compares each sleeve's share with the plan's", () => {
    const out = sleeveDrift(
      [
        { sleeve: "core_equity", valueCents: 7_000 },
        { sleeve: "fixed_income", valueCents: 2_000 },
        { sleeve: null, valueCents: 1_000 },
        { sleeve: "satellite", valueCents: null },
      ],
      plan,
    );
    expect(out).toEqual([
      { sleeve: "core_equity", current: 0.7, target: 0.6 },
      { sleeve: "satellite", current: 0, target: 0.1 },
      { sleeve: "fixed_income", current: 0.2, target: 0.3 },
      { sleeve: "outside", current: 0.1, target: 0 },
    ]);
  });

  it("is empty with nothing priced", () => {
    expect(sleeveDrift([{ sleeve: "cash", valueCents: null }], plan)).toEqual([]);
  });
});
