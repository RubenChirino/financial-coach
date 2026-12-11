import { describe, expect, it } from "vitest";
import { wholePercent } from "./goal-card";

describe("wholePercent", () => {
  it("works in cents, so 29 of 100 is 29", () => {
    expect([29, 30, 57, 100].map((s) => wholePercent(s, 100))).toEqual([29, 30, 57, 100]);
  });

  it("stays under 100 until the goal is reached", () => {
    expect(wholePercent(999, 1_000)).toBe(99);
    expect(wholePercent(1_200, 1_000)).toBe(100);
    expect(wholePercent(0, 0)).toBe(0);
  });
});
