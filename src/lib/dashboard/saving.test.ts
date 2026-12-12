import { describe, expect, it } from "vitest";
import { savedThisMonth, savingsRate } from "./saving";

describe("savedThisMonth", () => {
  it("is the month's net when every amount was converted", () => {
    expect(savedThisMonth({ netCents: 8_400, unconverted: [] })).toBe(8_400);
    expect(savedThisMonth({ netCents: -2_000, unconverted: [] })).toBe(-2_000);
  });

  it("is unknown while a currency has no exchange rate", () => {
    expect(savedThisMonth({ netCents: 100_000, unconverted: ["GBP"] })).toBeNull();
  });
});

describe("savingsRate", () => {
  it("divides the saving by the income, negative when more went out", () => {
    expect(savingsRate({ netCents: 2_500, incomeCents: 10_000, unconverted: [] })).toBe(0.25);
    expect(savingsRate({ netCents: -1_000, incomeCents: 10_000, unconverted: [] })).toBe(-0.1);
  });

  it("is unknown with no income or a missing rate", () => {
    expect(savingsRate({ netCents: -500, incomeCents: 0, unconverted: [] })).toBeNull();
    expect(savingsRate({ netCents: 500, incomeCents: 10_000, unconverted: ["GBP"] })).toBeNull();
  });
});
