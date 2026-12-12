import { describe, expect, it } from "vitest";
import { deltaDirection, formatSignedPct } from "./percent";

describe("deltaDirection", () => {
  it("points up, down or flat", () => {
    expect(deltaDirection(0.089)).toBe("up");
    expect(deltaDirection(-0.024)).toBe("down");
    expect(deltaDirection(0)).toBe("flat");
  });

  it("reads a change that rounds to zero as flat", () => {
    expect(deltaDirection(0.0004)).toBe("flat");
    expect(deltaDirection(0.0004, 2)).toBe("up");
  });

  it("is flat for missing or non-finite values", () => {
    expect(deltaDirection(null)).toBe("flat");
    expect(deltaDirection(undefined)).toBe("flat");
    expect(deltaDirection(Number.NaN)).toBe("flat");
    expect(deltaDirection(Number.POSITIVE_INFINITY)).toBe("flat");
  });
});

describe("formatSignedPct", () => {
  it("signs changes and follows the locale", () => {
    expect(formatSignedPct(0.089, "en-GB")).toBe("+8.9%");
    expect(formatSignedPct(-0.024, "en-GB")).toBe("-2.4%");
    expect(formatSignedPct(0.089, "es-ES")).toBe("+8,9 %");
  });

  it("drops the sign when asked, and never signs zero", () => {
    expect(formatSignedPct(-0.024, "en-GB", { unsigned: true })).toBe("2.4%");
    expect(formatSignedPct(0, "en-GB")).toBe("0.0%");
  });

  it("takes a precision", () => {
    expect(formatSignedPct(0.12345, "en-GB", { digits: 2 })).toBe("+12.35%");
  });
});
