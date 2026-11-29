import { describe, expect, it } from "vitest";
import { adjustedCloses, returnsOf, splitFactor } from "./adjust";

const split = { exDate: "2026-03-02", numerator: 10, denominator: 1 };

describe("splitFactor", () => {
  it("counts splits after the trade day, not on it", () => {
    expect(splitFactor([split], "2026-02-27")).toBe(10);
    expect(splitFactor([split], "2026-03-02")).toBe(1);
    expect(splitFactor([split], "2026-02-27", "2026-03-01")).toBe(1);
  });
});

describe("adjustedCloses", () => {
  const bars = [
    { day: "2026-02-26", close: 1000 },
    { day: "2026-02-27", close: 1010 },
    { day: "2026-03-02", close: 101.5 }, // 10:1 split went ex
    { day: "2026-03-03", close: 102 },
  ];

  it("removes the split jump from the price-return series", () => {
    const series = adjustedCloses(bars, [split], null);
    expect(series.at(-1)?.value).toBeCloseTo(102);
    const r = returnsOf(series);
    expect(r[1]).toBeCloseTo((101.5 * 10) / 1010 - 1, 10);
    expect(Math.max(...r.map(Math.abs))).toBeLessThan(0.02);
    expect(series[0]?.value).toBeCloseTo(100);
  });

  it("adds dividends to total return only", () => {
    const flat = [
      { day: "2026-05-04", close: 50 },
      { day: "2026-05-05", close: 49 }, // went ex a 1.00 dividend
      { day: "2026-05-06", close: 49 },
    ];
    const div = [{ exDate: "2026-05-05", amountPerUnit: 1 }];
    const price = returnsOf(adjustedCloses(flat, [], null));
    const total = returnsOf(adjustedCloses(flat, [], div));
    expect(price[0]).toBeCloseTo(-0.02);
    expect(total[0]).toBeCloseTo(0);
    expect(total[1]).toBeCloseTo(0);
  });
});
