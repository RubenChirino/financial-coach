import { describe, expect, it } from "vitest";
import { extent, linearScale, niceStep, niceTicks, paddedDomain } from "./scale";

describe("linearScale", () => {
  it("maps and inverts, including an upside-down range for SVG y", () => {
    const y = linearScale([0, 100], [200, 0]);
    expect(y(0)).toBe(200);
    expect(y(25)).toBe(150);
    expect(y.invert(150)).toBe(25);
  });

  it("puts a zero-width domain in the middle", () => {
    expect(linearScale([5, 5], [0, 10])(5)).toBe(5);
  });
});

describe("extent", () => {
  it("ignores non-finite values and is null when nothing is left", () => {
    expect(extent([3, Number.NaN, -2, 8])).toEqual([-2, 8]);
    expect(extent([Number.NaN])).toBeNull();
    expect(extent([])).toBeNull();
  });
});

describe("paddedDomain", () => {
  it("pads both ends by a share of the span", () => {
    expect(paddedDomain([0, 100], { pad: 0.1 })).toEqual([-10, 110]);
  });

  it("gives a flat series a band around its value", () => {
    expect(paddedDomain([500, 500])).toEqual([450, 550]);
    expect(paddedDomain([0, 0])).toEqual([-1, 1]);
  });

  it("keeps zero as a hard edge when asked to include it", () => {
    expect(paddedDomain([20, 100], { includeZero: true, pad: 0.1 })).toEqual([0, 110]);
    expect(paddedDomain([-50, -10], { includeZero: true, pad: 0.1 })).toEqual([-55, 0]);
  });
});

describe("niceTicks", () => {
  it("picks 1, 2 or 5 × 10ⁿ steps", () => {
    expect(niceStep(100, 4)).toBe(50);
    expect(niceStep(7, 4)).toBe(2);
    expect(niceStep(0.9, 4)).toBe(0.5);
  });

  it("widens the domain to round ticks", () => {
    expect(niceTicks(3, 97)).toEqual({ min: 0, max: 100, step: 50, ticks: [0, 50, 100] });
    expect(niceTicks(-130, 260, 4).ticks).toEqual([-200, -100, 0, 100, 200, 300]);
  });

  it("has no floating-point noise in decimal ticks", () => {
    expect(niceTicks(0, 0.3, 3).ticks).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it("copes with a flat or reversed range", () => {
    expect(niceTicks(10, 10).ticks.length).toBeGreaterThan(1);
    expect(niceTicks(100, 0).min).toBe(0);
  });
});
