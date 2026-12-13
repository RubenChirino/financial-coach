import { describe, expect, it } from "vitest";
import { repairPrompt, roundMoney } from "./prompt";

describe("roundMoney", () => {
  it("keeps two significant figures of whole units", () => {
    expect(roundMoney(1_234_567)).toBe(12_000);
    expect(roundMoney(987_654_321)).toBe(9_900_000);
    expect(roundMoney(4_567)).toBe(46);
    expect(roundMoney(150)).toBe(2);
  });

  it("is zero below one unit and for negative amounts", () => {
    expect(roundMoney(99)).toBe(0);
    expect(roundMoney(-50_000)).toBe(0);
  });
});

describe("repairPrompt", () => {
  it("echoes a capped copy of the rejected answer and lists what to fix", () => {
    const repaired = repairPrompt("BASE", { holdings: "x".repeat(5_000) }, [
      { code: "weights_sum", detail: "Weights sum to 50%, not 100%." },
    ]);
    expect(repaired.startsWith("BASE\n")).toBe(true);
    expect(repaired).toContain("- Weights sum to 50%, not 100%.");
    expect(repaired.length).toBeLessThan(4_300);
  });

  it("says when the answer wasn't valid JSON", () => {
    expect(repairPrompt("BASE", null, [])).toContain("(not valid JSON for the schema)");
  });
});
