import { describe, expect, it } from "vitest";
import { parseCents } from "./parse-cents";

describe("parseCents", () => {
  it("reads whole and decimal amounts, with a point or a comma", () => {
    expect(["12", "12.5", "12,50", " 0.07 ", ".5", "0", "1.01"].map(parseCents)).toEqual([
      1_200, 1_250, 1_250, 7, 50, 0, 101,
    ]);
  });

  it("refuses what it would have to guess or round", () => {
    const bad = ["", ".", "1.005", "-3", "1e3", "abc", "1.2.3", "9".repeat(20)];
    expect(bad.map(parseCents)).toEqual(bad.map(() => null));
  });
});
