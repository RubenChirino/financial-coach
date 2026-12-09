import { describe, expect, it } from "vitest";
import { moneyParts } from "./money-parts";

const NBSP = " ";

function joined(p: ReturnType<typeof moneyParts>) {
  return p.sign + p.lead + p.major + p.minor + p.trail;
}

describe("moneyParts", () => {
  it("splits a Spanish euro amount with the sign after the number", () => {
    const p = moneyParts(104_430, "EUR", "es-ES");
    expect(p).toEqual({ sign: "", lead: "", major: "1044", minor: ",30", trail: `${NBSP}€` });
  });

  it("groups thousands in es-ES from five digits", () => {
    expect(moneyParts(1_204_430, "EUR", "es-ES").major).toBe("12.044");
  });

  it("puts a leading currency sign in `lead` (en-GB, USD)", () => {
    const p = moneyParts(-104_430, "USD", "en-GB");
    expect(p.sign).toBe("-");
    expect(p.lead).toBe("US$");
    expect(p.major).toBe("1,044");
    expect(p.minor).toBe(".30");
    expect(p.trail).toBe("");
  });

  it("shows a plus sign for gains when asked", () => {
    expect(moneyParts(11_230, "EUR", "en-GB", { signDisplay: "exceptZero" }).sign).toBe("+");
    expect(moneyParts(0, "EUR", "en-GB", { signDisplay: "exceptZero" }).sign).toBe("");
  });

  it("follows the currency's own fraction digits, or the ones given", () => {
    expect(moneyParts(150_000, "JPY", "en-GB").minor).toBe("");
    expect(moneyParts(104_430, "EUR", "en-GB", { fractionDigits: 0 }).minor).toBe("");
  });

  it("joins back to exactly what Intl formats", () => {
    for (const [cents, ccy, locale] of [
      [104_430, "EUR", "es-ES"],
      [-99, "USD", "en-GB"],
      [123_456_789, "GBP", "en-GB"],
      [-5, "EUR", "es-ES"],
    ] as const) {
      const expected = new Intl.NumberFormat(locale, { style: "currency", currency: ccy }).format(
        cents / 100,
      );
      expect(joined(moneyParts(cents, ccy, locale))).toBe(expected);
    }
  });
});
