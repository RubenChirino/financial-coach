import { describe, expect, it } from "vitest";
import { marketReasons, newMoneyGroups } from "./market";

describe("market events", () => {
  it("fires on a VIX above 30 or the benchmark down 10% in a month", () => {
    expect(marketReasons({ vix: 30, benchSymbol: "W", benchM1: -0.099 })).toEqual([]);
    expect(marketReasons({ vix: 30.1, benchSymbol: "W", benchM1: null })).toEqual(["vix_high"]);
    expect(marketReasons({ vix: null, benchSymbol: "W", benchM1: -0.1 })).toEqual(["bench_fall"]);
    expect(marketReasons({ vix: 41, benchSymbol: "W", benchM1: -0.2 })).toEqual([
      "vix_high",
      "bench_fall",
    ]);
  });

  it("sends new money to the groups furthest below target", () => {
    expect(
      newMoneyGroups([
        { group: "equity", currentBps: 5_000, targetBps: 6_000 },
        { group: "fixed_income", currentBps: 3_500, targetBps: 3_000 },
        { group: "real_assets", currentBps: 1_500, targetBps: 1_000 + 1_500 },
      ]),
    ).toEqual(["equity", "real_assets"]);
  });
});
