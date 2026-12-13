import { describe, expect, it } from "vitest";
import { parseKeyStats, parseUsage } from "./recommendations";

describe("parseKeyStats", () => {
  const quant = (value: unknown) =>
    parseKeyStats(JSON.stringify({ stats: [], quant: value })).quant;

  it("reads the optimizer's view of a line, with only known factors", () => {
    expect(quant({ score: 0.8, factors: ["momentum", "magic"], riskShare: 0.12 })).toEqual({
      score: 0.8,
      factors: ["momentum"],
      riskShare: 0.12,
      z: {},
      ai: null,
    });
  });

  it("reads each factor's score and the AI's view, within their range", () => {
    expect(
      quant({ z: { momentum: 1.2, trend: "0", magic: 3 }, ai: { view: 9, confidence: 0.6 } }),
    ).toMatchObject({ z: { momentum: 1.2 }, ai: { view: 2, confidence: 0.6 } });
    expect(quant({ z: [1], ai: { view: 1 } })).toMatchObject({ z: {}, ai: null });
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

describe("parseUsage", () => {
  it("adds up the tokens, and keeps an unknown cost unknown", () => {
    const stored = { calls: 12, inputTokens: 900, outputTokens: 100, costUsd: null };
    expect(parseUsage(JSON.stringify(stored))).toEqual({ calls: 12, tokens: 1_000, costUsd: null });
    expect(parseUsage(JSON.stringify({ ...stored, costUsd: 1.2 }))?.costUsd).toBe(1.2);
  });

  it("is null for runs without a model and for odd values", () => {
    expect(parseUsage(null)).toBeNull();
    expect(parseUsage("{")).toBeNull();
    expect(parseUsage(JSON.stringify({ calls: 0, inputTokens: 0, outputTokens: 0 }))).toBeNull();
  });
});
