import { describe, expect, it } from "vitest";
import { areaPath, bandPath, linePath, monotonePath, type Point } from "./path";

/** Every y the cubic segments pass through, sampled. */
function sampleY(d: string): number[] {
  const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const ys: number[] = [];
  let [px, py] = [nums[0] as number, nums[1] as number];
  for (let i = 2; i + 5 < nums.length + 1; i += 6) {
    const [, y1, , y2, x3, y3] = nums.slice(i, i + 6) as number[];
    for (let t = 0; t <= 1; t += 0.05) {
      const u = 1 - t;
      ys.push(
        u * u * u * py +
          3 * u * u * t * (y1 as number) +
          3 * u * t * t * (y2 as number) +
          t * t * t * (y3 as number),
      );
    }
    [px, py] = [x3 as number, y3 as number];
  }
  void px;
  return ys;
}

describe("linePath", () => {
  it("joins points with straight segments, rounded", () => {
    expect(
      linePath([
        [0, 0],
        [10.123, 5],
        [20, 2],
      ]),
    ).toBe("M0,0L10.12,5L20,2");
  });
});

describe("monotonePath", () => {
  it("passes through every point", () => {
    const pts: Point[] = [
      [0, 10],
      [10, 30],
      [20, 20],
      [30, 50],
    ];
    const d = monotonePath(pts);
    expect(d.startsWith("M0,10")).toBe(true);
    for (const [x, y] of pts.slice(1)) expect(d).toContain(`${x},${y}`);
  });

  it("never overshoots the data's low or high", () => {
    const pts: Point[] = [
      [0, 50],
      [10, 0],
      [20, 0],
      [30, 100],
      [40, 95],
      [50, 100],
    ];
    const ys = sampleY(monotonePath(pts));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1e-6);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100 + 1e-6);
  });

  it("falls back to a line with fewer than three points", () => {
    expect(
      monotonePath([
        [0, 0],
        [10, 10],
      ]),
    ).toBe("M0,0L10,10");
    expect(
      monotonePath(
        [
          [0, 0],
          [10, 10],
        ],
        { continued: true },
      ),
    ).toBe("L0,0L10,10");
  });
});

describe("areaPath and bandPath", () => {
  it("closes an area down to the baseline", () => {
    expect(
      areaPath(
        [
          [0, 5],
          [10, 2],
        ],
        20,
      ),
    ).toBe("M0,5L10,2L10,20L0,20Z");
    expect(areaPath([], 20)).toBe("");
  });

  it("walks the upper curve forward and the lower one back", () => {
    const d = bandPath(
      [
        [0, 1],
        [10, 2],
      ],
      [
        [0, 5],
        [10, 6],
      ],
    );
    expect(d).toBe("M0,1L10,2L10,6L0,5Z");
  });

  it("draws bands straight, so ordered edges can never cross between samples", () => {
    // In SVG y grows downward: p90 (upper) has the smaller y. Both edges meet
    // at x=10; a curve through p90's jump would swing below p10 before it.
    const p90: [number, number][] = [
      [0, 100],
      [10, 99],
      [20, 0],
    ];
    const p10: [number, number][] = [
      [0, 100],
      [10, 99],
      [20, 99],
    ];
    const d = bandPath(p90, p10);
    expect(d).not.toContain("C");
    expect(d).toBe("M0,100L10,99L20,0L20,99L10,99L0,100Z");
  });
});
