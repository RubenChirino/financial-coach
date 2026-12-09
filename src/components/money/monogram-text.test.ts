import { describe, expect, it } from "vitest";
import { MONOGRAM_TONES, monogramText, monogramTone } from "./monogram-text";

describe("monogramText", () => {
  it("takes initials by code point, so letters outside the BMP stay whole", () => {
    expect(monogramText("𠮷野 家")).toBe("𠮷家");
    expect(monogramText("𠮷野家")).toBe("𠮷野");
  });

  it("uses initials of the first two words", () => {
    expect(monogramText("Banco Santander")).toBe("BS");
    expect(monogramText("mercadona")).toBe("ME");
  });

  it("ignores accents and punctuation", () => {
    expect(monogramText("Ñandú & Co.")).toBe("NC");
    expect(monogramText("  -- ")).toBe("·");
  });

  it("shows a ticker, and metals as chemical symbols", () => {
    expect(monogramText("NVIDIA Corp", "nvda")).toBe("NVDA");
    expect(monogramText("Gold", "XAU")).toBe("Au");
    expect(monogramText("Silver", "XAG")).toBe("Ag");
    expect(monogramText("Fund", "IE00B4L5Y983")).toBe("IE00");
  });
});

describe("monogramTone", () => {
  it("is stable and case-insensitive", () => {
    expect(monogramTone("Netflix")).toBe(monogramTone(" netflix "));
  });

  it("stays within the seven series colours", () => {
    for (const name of ["a", "b", "Mercadona", "Spotify", "Iberdrola", "XAU", "€"]) {
      const tone = monogramTone(name);
      expect(tone).toBeGreaterThanOrEqual(1);
      expect(tone).toBeLessThanOrEqual(MONOGRAM_TONES);
    }
  });

  it("spreads names across colours", () => {
    const names = ["Netflix", "Spotify", "Mercadona", "Amazon", "Uber", "Zara", "Repsol", "Lidl"];
    expect(new Set(names.map(monogramTone)).size).toBeGreaterThanOrEqual(4);
  });
});
