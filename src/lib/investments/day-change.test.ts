import { describe, expect, it } from "vitest";
import { holdingDayChange, portfolioDayChange } from "./day-change";

const START = Date.parse("2026-12-10T00:00:00Z");

describe("holdingDayChange", () => {
  it("is the move since the previous close", () => {
    // Worth 110 now after +10%: it was worth 100 at the close.
    expect(
      holdingDayChange([{ openedAt: 0, valueCents: 11_000, costCents: 9_000 }], 0.1, START),
    ).toBe(1_000);
  });

  it("counts a lot bought today from what it cost", () => {
    const lots = [
      { openedAt: 0, valueCents: 11_000, costCents: 9_000 },
      { openedAt: START + 3_600_000, valueCents: 5_100, costCents: 5_000 },
    ];
    expect(holdingDayChange(lots, 0.1, START)).toBe(1_100);
    // A position opened today needs no previous close.
    expect(holdingDayChange(lots.slice(1), null, START)).toBe(100);
  });

  it("is null without a previous close or a value", () => {
    expect(holdingDayChange([{ openedAt: 0, valueCents: 1, costCents: 1 }], null, START)).toBe(
      null,
    );
    expect(holdingDayChange([{ openedAt: 0, valueCents: null, costCents: 1 }], 0.1, START)).toBe(
      null,
    );
  });
});

describe("portfolioDayChange", () => {
  it("adds the holdings that have a change and says when some had none", () => {
    expect(
      portfolioDayChange([
        { valueCents: 11_000, dayChangeCents: 1_000 },
        { valueCents: 9_000, dayChangeCents: -1_000 },
        { valueCents: 5_000, dayChangeCents: null },
        { valueCents: null, dayChangeCents: null },
      ]),
    ).toEqual({ cents: 0, pct: 0, complete: false });
    expect(portfolioDayChange([{ valueCents: 11_000, dayChangeCents: 1_000 }])).toEqual({
      cents: 1_000,
      pct: 0.1,
      complete: true,
    });
  });

  it("is null when no holding has a change", () => {
    expect(portfolioDayChange([{ valueCents: 5_000, dayChangeCents: null }])).toBe(null);
  });
});
