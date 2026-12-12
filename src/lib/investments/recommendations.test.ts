import { describe, expect, it } from "vitest";
import { parseKeyStats } from "./recommendations";

describe("parseKeyStats", () => {
  const quant = (value: unknown) =>
    parseKeyStats(JSON.stringify({ stats: [], quant: value })).quant;

  it("reads the optimizer's view of a line, with only known factors", () => {
    expect(quant({ score: 0.8, factors: ["momentum", "magic"], riskShare: 0.12 })).toEqual({
      score: 0.8,
      factors: ["momentum"],
      riskShare: 0.12,
    });
  });

  it("has none for older rows and odd values", () => {
    expect(quant(undefined)).toBeNull();
    expect(quant("0.8")).toBeNull();
    expect(parseKeyStats(null).quant).toBeNull();
    expect(quant({ score: "high", factors: "momentum", riskShare: null })).toMatchObject({
      factors: [],
    });
  });
});
