import { describe, expect, it } from "vitest";
import { asciiLower, searchForms, textMatches } from "./search-match";

describe("search matching", () => {
  it("folds only A–Z, like SQLite", () => {
    expect(asciiLower("CAFÉ Ñu")).toBe("cafÉ Ñu");
  });

  it("finds accented text in either case", () => {
    expect(textMatches("CAFÉ CENTRAL", searchForms("café"))).toBe(true);
    expect(textMatches("Café Central", searchForms("CAFÉ"))).toBe(true);
    expect(textMatches("Café Central", searchForms("central"))).toBe(true);
    expect(textMatches("Bakery", searchForms("café"))).toBe(false);
  });

  it("matches everything without a term, and nothing without text", () => {
    expect(textMatches(null, [])).toBe(true);
    expect(textMatches(null, searchForms("x"))).toBe(false);
  });
});
