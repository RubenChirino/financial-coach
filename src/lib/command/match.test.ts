import { describe, expect, it } from "vitest";
import { fold, rankMatches, scoreMatch } from "./match";

describe("scoreMatch", () => {
  it("ignores case and accents", () => {
    expect(fold("  Cafés ")).toBe("cafes");
    expect(scoreMatch("cafe", ["Cafés"])).not.toBeNull();
    expect(scoreMatch("CATEGORÍAS", ["categorias"])).toBe(100);
  });

  it("ranks the start of the text above the start of a word above the middle", () => {
    const prefix = scoreMatch("sub", ["Subscriptions"]) ?? 0;
    const word = scoreMatch("sub", ["My subs"]) ?? 0;
    const inside = scoreMatch("sub", ["Clubsub"]) ?? 0;
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
  });

  it("finds a word start in a later occurrence", () => {
    // The first "market" is inside "Supermarket"; the second starts a word.
    expect(scoreMatch("market", ["Supermarket market"])).toBe(scoreMatch("market", ["My market"]));
    expect(scoreMatch("market", ["Supermarket"])).toBeLessThan(
      scoreMatch("market", ["My market"]) as number,
    );
  });

  it("needs every word of the query, in any of the texts", () => {
    expect(scoreMatch("dark theme", ["Dark theme"])).not.toBeNull();
    expect(scoreMatch("tema oscuro", ["Dark theme", "tema", "oscuro"])).not.toBeNull();
    expect(scoreMatch("dark mode", ["Dark theme"])).toBeNull();
    expect(scoreMatch("   ", ["anything"])).toBeNull();
  });
});

describe("rankMatches", () => {
  it("puts the best match first and keeps the order of ties", () => {
    const items = ["Goals", "Budgets", "Goal tracker", "Other goals"];
    expect(rankMatches("goal", items, (i) => [i])).toEqual([
      "Goals",
      "Goal tracker",
      "Other goals",
    ]);
  });
});
