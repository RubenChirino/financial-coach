import { describe, expect, it } from "vitest";
import { monthDeltas, savingOf } from "./month";

const last = { incomeCents: 200_000, expenseCents: -100_000, unconverted: [] };

describe("monthDeltas", () => {
  it("compares income and spending with the month before", () => {
    expect(
      monthDeltas({ incomeCents: 210_000, spentCents: 80_000, unconverted: [] }, last),
    ).toEqual({ incomeDeltaPct: 5, spentDeltaPct: -20 });
  });

  it("has nothing to compare with after a month without that money", () => {
    expect(
      monthDeltas(
        { incomeCents: 210_000, spentCents: 80_000, unconverted: [] },
        { incomeCents: 0, expenseCents: 0, unconverted: [] },
      ),
    ).toEqual({ incomeDeltaPct: null, spentDeltaPct: null });
  });

  it("compares nothing while either month is incomplete", () => {
    const now = { incomeCents: 210_000, spentCents: 80_000, unconverted: [] };
    const none = { incomeDeltaPct: null, spentDeltaPct: null };
    expect(monthDeltas({ ...now, unconverted: ["GBP"] }, last)).toEqual(none);
    expect(monthDeltas(now, { ...last, unconverted: ["GBP"] })).toEqual(none);
  });
});

describe("savingOf", () => {
  it("is what is left of the income, and its share", () => {
    expect(savingOf(200_000, 150_000, [])).toEqual({ cents: 50_000, pct: 25 });
  });

  it("is never negative, and has no rate without income", () => {
    expect(savingOf(100_000, 150_000, [])).toEqual({ cents: 0, pct: 0 });
    expect(savingOf(0, 0, [])).toEqual({ cents: 0, pct: 0 });
  });

  it("is unknown while a currency has no exchange rate", () => {
    expect(savingOf(200_000, 150_000, ["GBP"])).toBeNull();
  });
});
