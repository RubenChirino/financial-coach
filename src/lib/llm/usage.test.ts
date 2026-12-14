import { describe, expect, it } from "vitest";
import { costUsd } from "./usage";

const used = { inputTokens: 100_000, outputTokens: 50_000 };

describe("costUsd", () => {
  it("prices the models it knows, and says when it doesn't know one", () => {
    expect(costUsd({ model: "claude-opus-5-5", isLocal: false }, used)).toBeCloseTo(1.4);
    expect(costUsd({ model: "some-other-model", isLocal: false }, used)).toBeNull();
    expect(costUsd({ model: "qwen3:8b", isLocal: true }, used)).toBe(0);
  });
});
