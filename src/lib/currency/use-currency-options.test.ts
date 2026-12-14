import { describe, expect, it } from "vitest";
import { currencyOptions } from "./use-currency-options";

describe("currencyOptions", () => {
  it("shows codes only without names, so the server render and hydration match", () => {
    expect(currencyOptions(["EUR", "SLE"], "en", false)).toEqual([
      { code: "EUR", label: "EUR" },
      { code: "SLE", label: "SLE" },
    ]);
  });

  it("adds the runtime's name in the UI language", () => {
    expect(currencyOptions(["EUR"], "en", true)).toEqual([{ code: "EUR", label: "EUR — Euro" }]);
    expect(currencyOptions(["EUR"], "es", true)).toEqual([{ code: "EUR", label: "EUR — euro" }]);
  });

  it("keeps the bare code when the runtime has no name for it", () => {
    expect(currencyOptions(["XYZ"], "en", true)).toEqual([{ code: "XYZ", label: "XYZ" }]);
  });

  it("keeps the bare codes when the locale is invalid", () => {
    expect(currencyOptions(["EUR"], "not a locale!", true)).toEqual([
      { code: "EUR", label: "EUR" },
    ]);
  });
});
