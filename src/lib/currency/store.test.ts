import { describe, expect, it } from "vitest";
import { convertAndFormat, convertCents } from "./store";

// 1 EUR = 1.25 USD = 0.8 GBP
const rates = { EUR: 1, USD: 1.25, GBP: 0.8 };

describe("convertCents", () => {
  it("crosses through EUR in both directions", () => {
    expect(convertCents(10_000, "EUR", "USD", rates)).toBe(12_500);
    expect(convertCents(12_500, "USD", "EUR", rates)).toBe(10_000);
    expect(convertCents(12_500, "usd", "GBP", rates)).toBeCloseTo(8_000);
  });

  it("is null without a rate, except for the same currency", () => {
    expect(convertCents(100, "USD", "EUR", {})).toBeNull();
    expect(convertCents(100, "USD", "USD", {})).toBe(100);
  });
});

describe("convertAndFormat", () => {
  it("formats a USD balance in the selected EUR", () => {
    expect(convertAndFormat(12_500, "USD", "en-US", "EUR", rates)).toBe("€100.00");
  });

  it("keeps the amount in its own currency while rates are unknown", () => {
    expect(convertAndFormat(12_500, "USD", "en-US", "EUR", {})).toBe("$125.00");
  });
});
