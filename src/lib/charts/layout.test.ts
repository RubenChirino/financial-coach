import { describe, expect, it } from "vitest";
import { arcPath, donutAngles } from "./arc";
import { levelOf, quantileThresholds } from "./bins";
import { calendarWeeks } from "./calendar";
import { describeSeries } from "./describe";
import { assignLanes } from "./lanes";
import { indexAtFraction, plotXPercent, toPoints, toSegments } from "./plot";
import { stackRows } from "./stack";
import { OTHER_KEY, topNWithOther } from "./top-n";
import { waterfall } from "./waterfall";

describe("stackRows", () => {
  it("stacks positives up and negatives down from zero", () => {
    const { segments, min, max } = stackRows([
      [100, 50, -30, -20],
      [10, 0, -5, 0],
    ]);
    expect(segments[0]).toEqual([
      [0, 100],
      [100, 150],
      [0, -30],
      [-30, -50],
    ]);
    expect(min).toBe(-50);
    expect(max).toBe(150);
  });
});

describe("waterfall", () => {
  it("floats each change from the last and runs totals from zero", () => {
    const { bars, min, max } = waterfall([
      { key: "income", value: 3000 },
      { key: "rent", value: -1200 },
      { key: "food", value: -400 },
      { key: "saved", value: 0, total: true },
    ]);
    expect(bars).toEqual([
      { key: "income", start: 0, end: 3000, kind: "up" },
      { key: "rent", start: 3000, end: 1800, kind: "down" },
      { key: "food", start: 1800, end: 1400, kind: "down" },
      { key: "saved", start: 0, end: 1400, kind: "total" },
    ]);
    expect([min, max]).toEqual([0, 3000]);
  });

  it("reaches below zero when spending beats income", () => {
    const { bars, min } = waterfall([
      { key: "income", value: 100 },
      { key: "out", value: -300 },
      { key: "net", value: 0, total: true },
    ]);
    expect(bars[2]).toEqual({ key: "net", start: 0, end: -200, kind: "total" });
    expect(min).toBe(-200);
  });
});

describe("topNWithOther", () => {
  const items = ["a", "b", "c", "d", "e", "f", "g"].map((k, i) => ({
    key: k,
    label: k.toUpperCase(),
    value: 70 - i * 10,
  }));

  it("keeps the largest n in colours 1..n and folds the rest into Other", () => {
    const out = topNWithOther(items, 3, "Other");
    expect(out.map((s) => [s.key, s.tone])).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
      [OTHER_KEY, 8],
    ]);
    expect(out[3]).toMatchObject({
      label: "Other",
      value: 40 + 30 + 20 + 10,
      members: ["d", "e", "f", "g"],
    });
  });

  it("shows a would-be Other of one item as itself", () => {
    expect(topNWithOther(items.slice(0, 4), 3, "Other").map((s) => s.key)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("drops empty items and sorts by value", () => {
    const out = topNWithOther(
      [
        { key: "x", label: "X", value: 0 },
        { key: "y", label: "Y", value: 1 },
        { key: "z", label: "Z", value: 5 },
      ],
      5,
      "Other",
    );
    expect(out.map((s) => s.key)).toEqual(["z", "y"]);
  });
});

describe("describeSeries", () => {
  it("finds start, end, low, high and the change", () => {
    expect(describeSeries([100, 80, 140, 120])).toEqual({
      first: 100,
      last: 120,
      min: 80,
      max: 140,
      minIndex: 1,
      maxIndex: 2,
      change: 20,
      changeRatio: 0.2,
      count: 4,
    });
  });

  it("has no ratio from zero, measures from a negative start by size, and is null when empty", () => {
    expect(describeSeries([0, 50])?.changeRatio).toBeNull();
    expect(describeSeries([-100, -50])?.changeRatio).toBeCloseTo(0.5);
    expect(describeSeries([])).toBeNull();
  });
});

describe("heatmap levels", () => {
  it("splits magnitudes into quantiles and keeps the sign", () => {
    const t = quantileThresholds([10, 20, 30, 40, -50, 60, 70, 80, 0], 4);
    expect(t).toEqual([30, 50, 70]);
    expect(levelOf(0, t)).toBe(0);
    expect(levelOf(10, t)).toBe(1);
    expect(levelOf(45, t)).toBe(2);
    expect(levelOf(-80, t)).toBe(-4);
  });

  it("gives every non-zero day level 1 when all are equal", () => {
    const t = quantileThresholds([5, 5, 5], 4);
    expect(t).toEqual([5]);
    expect(levelOf(5, t)).toBe(1);
  });
});

describe("calendarWeeks", () => {
  it("pads the first and last week and starts on Monday", () => {
    // 2026-12-01 is a Tuesday.
    const { weeks, months } = calendarWeeks("2026-12-01", "2026-12-09");
    expect(weeks[0]).toEqual([
      null,
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(weeks[1]?.slice(0, 3)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(weeks[1]?.slice(3)).toEqual([null, null, null, null]);
    expect(months).toEqual([{ month: 11, year: 2026, week: 0 }]);
  });

  it("marks where each month starts and can start on Sunday", () => {
    const { weeks, months } = calendarWeeks("2026-11-28", "2026-12-02", 0);
    expect(weeks[0]?.[0]).toBeNull();
    expect(weeks[0]?.[6]).toBe("2026-11-28");
    expect(months.map((m) => [m.month, m.week])).toEqual([
      [10, 0],
      [11, 1],
    ]);
  });

  it("is empty for a reversed range", () => {
    expect(calendarWeeks("2026-12-09", "2026-12-01").weeks).toEqual([]);
  });
});

describe("assignLanes", () => {
  it("stacks overlapping intervals and reuses free lanes", () => {
    const { lanes, laneCount } = assignLanes([
      { start: "2026-01-01", end: "2026-01-10" },
      { start: "2026-01-05", end: "2026-01-08" },
      { start: "2026-01-11", end: "2026-01-12" },
      { start: "2026-01-10", end: "2026-01-11" },
    ]);
    expect(lanes.map((l) => l.lane)).toEqual([0, 1, 0, 1]);
    expect(laneCount).toBe(2);
  });
});

describe("donut geometry", () => {
  it("splits a turn by value with a gap after each segment", () => {
    const [a, b] = donutAngles([1, 3], 0.1);
    expect(a?.a0).toBe(0);
    expect(a?.a1).toBeCloseTo(Math.PI / 2 - 0.1);
    expect(b?.a0).toBeCloseTo(Math.PI / 2);
    expect(b?.a1).toBeCloseTo(2 * Math.PI - 0.1);
  });

  it("has no gap for a single segment and keeps a sliver for a tiny one", () => {
    expect(donutAngles([5], 0.1)[0]?.a1).toBeCloseTo(2 * Math.PI);
    const [, tiny] = donutAngles([1000, 0.001], 0.1);
    expect((tiny?.a1 ?? 0) - (tiny?.a0 ?? 0)).toBeGreaterThan(0);
  });

  it("draws arcs, a full ring as two halves, and nothing for no sweep", () => {
    expect(arcPath(50, 50, 30, 40, 0, Math.PI / 2)).toBe(
      "M50,10A40,40,0,0,1,90,50L80,50A30,30,0,0,0,50,20Z",
    );
    expect(arcPath(50, 50, 30, 40, 0, 2 * Math.PI).match(/M/g)).toHaveLength(2);
    expect(arcPath(50, 50, 30, 40, 1, 1)).toBe("");
  });
});

describe("plot geometry", () => {
  const frame = { height: 100, domain: [0, 100] as const, padTop: 0, padBottom: 0 };

  it("spreads points across 1000 units and flips y", () => {
    expect(toPoints([0, 50, 100], frame)).toEqual([
      [0, 100],
      [500, 50],
      [1000, 0],
    ]);
    expect(plotXPercent(1, 4)).toBeCloseTo(33.333, 2);
  });

  it("finds the nearest index for a pointer position", () => {
    expect(indexAtFraction(0.49, 3)).toBe(1);
    expect(indexAtFraction(-1, 3)).toBe(0);
    expect(indexAtFraction(2, 3)).toBe(2);
    expect(indexAtFraction(0.5, 1)).toBe(0);
  });

  it("breaks a line with gaps into separate runs", () => {
    expect(toSegments([10, null, 30, 40, null], frame)).toEqual([
      [[0, 90]],
      [
        [500, 70],
        [750, 60],
      ],
    ]);
  });
});
