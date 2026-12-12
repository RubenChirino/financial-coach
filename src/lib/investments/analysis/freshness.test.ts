import { describe, expect, it } from "vitest";
import { completeness, completenessLine, dataAgeDays, isFresh } from "./freshness";

describe("dataAgeDays", () => {
  it("counts calendar days and is null without a price", () => {
    expect(dataAgeDays("2026-12-11", "2026-12-12")).toBe(1);
    expect(dataAgeDays("2026-12-12", "2026-12-12")).toBe(0);
    expect(dataAgeDays("2026-11-30", "2026-12-02")).toBe(2);
    expect(dataAgeDays(null, "2026-12-12")).toBeNull();
  });
});

describe("isFresh", () => {
  it("allows a long weekend plus a holiday, not a week", () => {
    // Friday's close read on the next Wednesday.
    expect(isFresh("2026-12-04", "2026-12-09")).toBe(true);
    expect(isFresh("2026-12-04", "2026-12-11")).toBe(false);
    expect(isFresh(null, "2026-12-11")).toBe(false);
  });
});

describe("completeness", () => {
  it("counts recommendable instruments only and lists the stale ones", () => {
    const c = completeness(
      [
        { symbol: "B.XETRA", blocked: null, priceDay: "2026-11-20" },
        { symbol: "A.XETRA", blocked: null, priceDay: "2026-12-11" },
        { symbol: "C.XETRA", blocked: null, priceDay: null },
        { symbol: "VIX.INDX", blocked: "not_investable", priceDay: null },
      ],
      "2026-12-12",
    );
    expect(c).toEqual({ total: 3, fresh: 1, stale: ["B.XETRA", "C.XETRA"] });
    expect(completenessLine(c)).toContain("1 of 3");
    expect(completenessLine(c)).toContain("the 2 without one are left out");
    expect(completenessLine({ total: 0, fresh: 0, stale: [] })).toBeNull();
  });
});
