import { createClient } from "@libsql/client";
import { describe, expect, it } from "vitest";
import { asciiLower, searchPattern, textMatches } from "./search-match";

describe("search matching", () => {
  it("folds only A–Z, like SQLite", () => {
    expect(asciiLower("CAFÉ Ñu")).toBe("cafÉ Ñu");
  });

  it("finds accented text in any mix of cases", () => {
    expect(textMatches("CAFÉ CENTRAL", searchPattern("café"))).toBe(true);
    expect(textMatches("Café Central", searchPattern("CAFÉ"))).toBe(true);
    expect(textMatches("Café Central", searchPattern("central"))).toBe(true);
    expect(textMatches("Éléphant", searchPattern("éléphant"))).toBe(true);
    expect(textMatches("ÉLÉPHANT", searchPattern("Éléphant"))).toBe(true);
    expect(textMatches("Bakery", searchPattern("café"))).toBe(false);
    expect(textMatches("Cafe", searchPattern("café"))).toBe(false);
  });

  it("finds the sharp s in either case", () => {
    expect(textMatches("STRAẞE 5", searchPattern("Straße"))).toBe(true);
    expect(textMatches("Straße 5", searchPattern("STRAẞE"))).toBe(true);
  });

  it("takes wildcards as the characters they are", () => {
    expect(textMatches("50% off", searchPattern("50%"))).toBe(true);
    expect(textMatches("a*b?[c]", searchPattern("*b?[c"))).toBe(true);
    expect(textMatches("axb", searchPattern("a?b"))).toBe(false);
    expect(textMatches("a.b", searchPattern("a.b"))).toBe(true);
    expect(textMatches("axb", searchPattern("a.b"))).toBe(false);
  });

  it("takes hyphens, slashes and brackets literally without throwing", () => {
    expect(textMatches("Co-op market", searchPattern("co-op"))).toBe(true);
    expect(textMatches("coop", searchPattern("co-op"))).toBe(false);
    expect(textMatches("a - b", searchPattern("-"))).toBe(true);
    expect(textMatches("[a-b]", searchPattern("[a-b]"))).toBe(true);
    expect(textMatches("a/b", searchPattern("a/b"))).toBe(true);
    expect(textMatches("x^y\\z", searchPattern("^y\\"))).toBe(true);
  });

  it("matches everything without a term, and nothing without text", () => {
    expect(textMatches(null, searchPattern("  "))).toBe(true);
    expect(textMatches(null, searchPattern("x"))).toBe(false);
  });

  it("finds in SQLite exactly what it finds here", async () => {
    const db = createClient({ url: ":memory:" });
    const texts = ["Éléphant", "ÉLÉPHANT", "éléphant", "CAFÉ", "Café", "Cafe", "a*b?[c]", "axb"];
    for (const term of ["éléphant", "café", "CAFÉ", "*b?[c", "a?b", "ÉLÉ"]) {
      const p = searchPattern(term);
      if (!p) throw new Error("no pattern");
      const sql = await db.execute({
        sql: `select value from json_each(?) where lower(value) glob ? order by key`,
        args: [JSON.stringify(texts), p.glob],
      });
      const here = texts.filter((t) => textMatches(t, p));
      expect(
        sql.rows.map((r) => r.value),
        term,
      ).toEqual(here);
    }
  });
});
