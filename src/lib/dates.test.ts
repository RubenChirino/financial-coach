import { describe, expect, it } from "vitest";
import { monthOffsetOf, monthRange } from "./dates";

describe("monthOffsetOf", () => {
  const now = new Date("2026-03-20T12:00:00Z");

  it("counts whole calendar months back, across a year end", () => {
    expect(monthOffsetOf(new Date("2026-03-01T00:00:00Z"), now)).toBe(0);
    expect(monthOffsetOf(new Date("2026-01-31T23:59:59Z"), now)).toBe(-2);
    expect(monthOffsetOf(new Date("2025-12-15T00:00:00Z"), now)).toBe(-3);
  });

  it("is never positive, and lands on the month monthRange gives", () => {
    expect(monthOffsetOf(new Date("2026-07-01T00:00:00Z"), now)).toBe(0);
    const d = new Date("2025-11-05T00:00:00Z");
    expect(monthRange(monthOffsetOf(d, now), now).label).toBe("2025-11");
  });
});
