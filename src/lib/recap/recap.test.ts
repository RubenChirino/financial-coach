import { describe, expect, it } from "vitest";
import { biggestDay, netWorthOver, recapMonthOffset, topWithBefore } from "./recap";

describe("recapMonthOffset", () => {
  const months = (...counts: number[]) => counts.map((txCount) => ({ txCount }));

  it("picks the latest finished month with transactions", () => {
    expect(recapMonthOffset(months(5, 8, 3), 0)).toBe(-1); // the last one is still running
    expect(recapMonthOffset(months(5, 0, 3), 0)).toBe(-2);
    expect(recapMonthOffset(months(5, 8, 3), -4)).toBe(-4); // older data, all finished
  });

  it("has none while only this month has data", () => {
    expect(recapMonthOffset(months(0, 0, 3), 0)).toBeNull();
    expect(recapMonthOffset([], 0)).toBeNull();
  });
});

describe("topWithBefore", () => {
  const now = [
    { key: "a", name: "A", spentCents: 100 },
    { key: "b", name: "B", spentCents: 300 },
    { key: "c", name: "C", spentCents: 0 },
  ];

  it("ranks by spending and fills in the month before", () => {
    const top = topWithBefore(now, new Map([["b", 200]]));
    expect(top.map((c) => [c.key, c.beforeCents])).toEqual([
      ["b", 200],
      ["a", 0], // spent nothing on it then
    ]);
  });

  it("compares with nothing when there is no month before", () => {
    expect(topWithBefore(now, null, 1)).toEqual([{ ...now[1], beforeCents: null }]);
  });
});

describe("biggestDay", () => {
  it("finds the day from the running total", () => {
    expect(biggestDay({ cumulative: [10, 10, 60, 70], unconverted: [] })).toEqual({
      day: 3,
      cents: 50,
      daily: [10, 0, 50, 10],
    });
  });

  it("says nothing without spending or with money left out", () => {
    expect(biggestDay({ cumulative: [0, 0], unconverted: [] })).toBeNull();
    expect(biggestDay({ cumulative: [10, 20], unconverted: ["JPY"] })).toBeNull();
  });
});

describe("netWorthOver", () => {
  const points = Array.from({ length: 62 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 9, 31 + i)).toISOString().slice(0, 10),
    netCents: 1_000 + i,
    complete: true,
  }));

  it("goes from the close of the month before to the last day", () => {
    const n = netWorthOver("2026-11", points, "2026-10-01");
    expect([n?.startCents, n?.endCents, n?.values.length]).toEqual([1_000, 1_030, 31]);
  });

  it("needs every day known and converted", () => {
    expect(netWorthOver("2026-11", points, "2026-11-05")).toBeNull();
    expect(netWorthOver("2026-11", points, null)).toBeNull();
    expect(netWorthOver("2026-10", points, "2026-01-01")).toBeNull(); // starts before the points
    const gap = points.map((p, i) => ({ ...p, complete: i !== 10 }));
    expect(netWorthOver("2026-11", gap, "2026-10-01")).toBeNull();
    // November 10 missing, both ends there.
    const hole = points.filter((p) => p.date !== "2026-11-10");
    expect(netWorthOver("2026-11", hole, "2026-10-01")).toBeNull();
  });
});
