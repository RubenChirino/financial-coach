import { describe, expect, it } from "vitest";
import { type DayLot, holdingDayChange, portfolioDayChange } from "./day-change";

const START = Date.parse("2026-12-10T00:00:00Z");
const lot = (over: Partial<DayLot>): DayLot => ({
  openedAt: 0,
  valueCents: 11_000,
  costCents: 9_000,
  dayChangePct: 0.1,
  session: { startMs: START, quotedMs: START + 15 * 3_600_000 },
  ...over,
});

describe("holdingDayChange", () => {
  it("is the move since the previous close", () => {
    // Worth 110 now after +10%: it was worth 100 at the close.
    expect(holdingDayChange([lot({})])).toBe(1_000);
  });

  it("uses each lot's own listing's change", () => {
    // The same security on two exchanges: +10% on one, −10% on the other.
    expect(
      holdingDayChange([
        lot({ valueCents: 11_000, dayChangePct: 0.1 }),
        lot({ valueCents: 9_000, dayChangePct: -0.1 }),
      ]),
    ).toBe(0);
  });

  it("counts a lot bought in the quote's session from what it cost", () => {
    const bought = lot({ openedAt: START + 3_600_000, valueCents: 5_100, costCents: 5_000 });
    expect(holdingDayChange([lot({}), bought])).toBe(1_100);
    // A position opened in the session needs no previous close.
    expect(holdingDayChange([{ ...bought, dayChangePct: null }])).toBe(100);
  });

  it("is null for a lot bought after the quote was taken", () => {
    // The quote is from 15:00 and the buy from 16:00: it says nothing about it.
    const later = lot({ openedAt: START + 16 * 3_600_000, dayChangePct: null });
    expect(holdingDayChange([later])).toBe(null);
    expect(holdingDayChange([lot({}), later])).toBe(null);
  });

  it("is null when the price is not a live quote", () => {
    const bought = lot({ openedAt: START + 3_600_000, dayChangePct: null });
    expect(holdingDayChange([{ ...bought, session: null }])).toBe(null);
  });

  it("is null without a previous close or a value", () => {
    expect(holdingDayChange([lot({ dayChangePct: null })])).toBe(null);
    expect(holdingDayChange([lot({ valueCents: null })])).toBe(null);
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
