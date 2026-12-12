import { describe, expect, it } from "vitest";
import { homeSubtotal } from "./subtotal";

describe("homeSubtotal", () => {
  it("adds the accounts with a rate and counts the rest", () => {
    const rates = new Map<number, number | null>([
      [1, 1_000],
      [2, null],
      [3, -250],
    ]);
    expect(homeSubtotal([1, 2, 3], rates)).toEqual({ cents: 750, unconverted: 1 });
    // An account missing from the map has no rate either.
    expect(homeSubtotal([1, 4], rates)).toEqual({ cents: 1_000, unconverted: 1 });
  });

  it("has no total when no account has a rate, and zero when they sum to it", () => {
    expect(homeSubtotal([2], new Map([[2, null]]))).toEqual({ cents: null, unconverted: 1 });
    expect(homeSubtotal([1], new Map([[1, 0]]))).toEqual({ cents: 0, unconverted: 0 });
  });
});
