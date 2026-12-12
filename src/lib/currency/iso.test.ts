import { describe, expect, it } from "vitest";
import { ACCOUNT_CURRENCIES } from "./codes";
import { isCurrencyCode, TRANSACTION_CURRENCIES } from "./iso";

describe("currency codes", () => {
  it("knows current codes, also recent ones, in any case", () => {
    expect(["EUR", "usd", "Jpy", "ZWG", "XCG", "VED", "SLE"].every(isCurrencyCode)).toBe(true);
  });

  it("refuses what isn't one", () => {
    expect(["", "EU", "EURO", "XXX", "ABC", "€"].some(isCurrencyCode)).toBe(false);
  });

  it("offers the convertible ones first, each code once", () => {
    expect(TRANSACTION_CURRENCIES.slice(0, ACCOUNT_CURRENCIES.length)).toEqual([
      ...ACCOUNT_CURRENCIES,
    ]);
    expect(new Set(TRANSACTION_CURRENCIES).size).toBe(TRANSACTION_CURRENCIES.length);
  });
});
