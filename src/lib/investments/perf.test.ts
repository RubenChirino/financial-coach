import { describe, expect, it } from "vitest";
import { flowSpanDays, xirr } from "./perf";

const DAY = 86_400_000;
const t0 = Date.parse("2025-01-01T00:00:00Z");

describe("xirr", () => {
  it("finds a simple annual return", () => {
    expect(
      xirr([
        { at: t0, cents: -100_000 },
        { at: t0 + 365 * DAY, cents: 110_000 },
      ]),
    ).toBeCloseTo(0.1, 4);
  });

  it("handles contributions over time and losses", () => {
    const r = xirr([
      { at: t0, cents: -100_000 },
      { at: t0 + 182 * DAY, cents: -50_000 },
      { at: t0 + 365 * DAY, cents: 140_000 },
    ]);
    expect(r).not.toBeNull();
    expect(r as number).toBeLessThan(0);
    expect(r as number).toBeGreaterThan(-0.15);
  });

  it("is undefined without a sign change or with too little history", () => {
    expect(
      xirr([
        { at: t0, cents: -1 },
        { at: t0 + 400 * DAY, cents: -1 },
      ]),
    ).toBeNull();
    expect(
      xirr([
        { at: t0, cents: -100 },
        { at: t0 + 5 * DAY, cents: 120 },
      ]),
    ).toBeNull();
  });
});

describe("flowSpanDays", () => {
  it("measures from the first to the last non-zero flow", () => {
    expect(
      flowSpanDays([
        { at: t0, cents: -100 },
        { at: t0 + 10 * DAY, cents: 0 },
        { at: t0 + 3 * DAY, cents: 50 },
      ]),
    ).toBe(3);
    expect(flowSpanDays([{ at: t0, cents: -100 }])).toBe(0);
  });
});
