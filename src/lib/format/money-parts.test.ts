import { describe, expect, it } from "vitest";
import { moneyParts } from "./money-parts";

const NBSP = " ";

function joined(p: ReturnType<typeof moneyParts>) {
  return p.lead + p.major + p.minor + p.trail;
}

function intl(
  cents: number,
  currency: string,
  locale: string,
  opts: Intl.NumberFormatOptions = {},
) {
  return new Intl.NumberFormat(locale, { style: "currency", currency, ...opts }).format(
    cents / 100,
  );
}

describe("moneyParts", () => {
  it("splits a Spanish euro amount with the sign after the number", () => {
    const p = moneyParts(104_430, "EUR", "es-ES");
    expect(p).toEqual({ lead: "", major: "1044", minor: ",30", trail: `${NBSP}€`, sign: "" });
  });

  it("groups thousands in es-ES from five digits", () => {
    expect(moneyParts(1_204_430, "EUR", "es-ES").major).toBe("12.044");
  });

  it("puts a leading currency sign in `lead` (en-GB, USD)", () => {
    const p = moneyParts(-104_430, "USD", "en-GB");
    expect(p.sign).toBe("-");
    expect(p.lead).toBe("-US$");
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

  it("keeps the sign where the locale puts it", () => {
    const es = moneyParts(-104_430, "EUR", "es-ES");
    expect(es.lead).toBe("-");
    expect(es.trail).toBe(`${NBSP}€`);
    // Dutch writes the currency first, then the sign: "€ -1.044,30".
    const nl = moneyParts(-104_430, "EUR", "nl-NL");
    expect(nl.sign).toBe("-");
    expect(nl.lead.indexOf("€")).toBeLessThan(nl.lead.indexOf("-"));
    expect(joined(nl)).toBe(intl(-104_430, "EUR", "nl-NL"));
  });

  it("keeps a sign the locale writes after the number in `trail`", () => {
    // Western Frisian puts the minus last: "€ 1.044,30-".
    const fy = moneyParts(-104_430, "EUR", "fy");
    expect(fy.sign).toBe("-");
    expect(fy.lead).not.toContain("-");
    expect(fy.trail.endsWith("-")).toBe(true);
    expect(joined(fy)).toBe(intl(-104_430, "EUR", "fy"));
  });

  it("joins back to exactly what Intl formats, sign and direction marks included", () => {
    const cases: [number, string, string][] = [
      [104_430, "EUR", "es-ES"],
      [-104_430, "EUR", "es-ES"],
      [-99, "USD", "en-GB"],
      [123_456_789, "GBP", "en-GB"],
      [-5, "EUR", "es-ES"],
      [-104_430, "EUR", "nl-NL"],
      [-104_430, "EUR", "fy"],
      [-104_430, "EUR", "lo"],
      [-104_430, "CHF", "de-CH"],
      [-104_430, "EUR", "fr-FR"],
      [-104_430, "ILS", "he-IL"],
      [-104_430, "EGP", "ar-EG"],
      [-104_430, "IRR", "fa-IR"],
    ];
    for (const [cents, ccy, locale] of cases) {
      expect(joined(moneyParts(cents, ccy, locale)), locale).toBe(intl(cents, ccy, locale));
      expect(moneyParts(cents, ccy, locale).sign, locale).toBe(cents < 0 ? "-" : "");
    }
    for (const [cents, locale] of [
      [11_230, "nl-NL"],
      [11_230, "he-IL"],
    ] as const) {
      const opts = { signDisplay: "exceptZero" } as const;
      expect(joined(moneyParts(cents, "EUR", locale, opts)), locale).toBe(
        intl(cents, "EUR", locale, opts),
      );
    }
  });
});
