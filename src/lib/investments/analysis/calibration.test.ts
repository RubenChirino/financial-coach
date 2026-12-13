import { describe, expect, it } from "vitest";
import type { SeriesPoint } from "../adjust";
import { addDays } from "../exchanges";
import {
  type CalibrationInput,
  calibrate,
  factorOf,
  MIN_VIEWS,
  type PastViews,
  parseCalibration,
  parseViews,
  returnBetween,
} from "./calibration";

const START = "2024-01-01";
const DAYS = 1_000;

/** Daily values growing at `drift` a day. */
const line = (drift: number, days = DAYS): SeriesPoint[] =>
  Array.from({ length: days }, (_, i) => ({
    day: addDays(START, i),
    value: 100 * (1 + drift) ** i,
  }));

/** Ten stocks; the higher the id, the more it grows. */
const IDS = Array.from({ length: 10 }, (_, i) => i + 1);
const series = new Map(IDS.map((id) => [id, line(id * 0.0001)]));
const peers = new Map(IDS.map((id) => [id, { group: "stock", securityId: id }]));
const TODAY = addDays(START, DAYS - 1);

/** A run a week that likes these instruments. */
function weekly(liked: readonly number[], weeks = 120, view = 1): PastViews[] {
  return Array.from({ length: weeks }, (_, i) => ({
    day: addDays(START, i * 7),
    views: new Map(liked.map((id) => [id, view])),
  }));
}

const run = (over: Partial<CalibrationInput> = {}) =>
  calibrate({ runs: weekly([8, 9, 10, 7, 6]), series, peers, today: TODAY, ...over });

describe("calibrate", () => {
  it("keeps today's weight until there is enough to judge", () => {
    expect(run({ runs: [] })).toMatchObject({ factor: 1, measured: false });
    // Plenty of opinions, all from the same few weeks.
    const burst = run({ runs: weekly([1, 2, 3, 4, 5], 4) });
    expect(burst).toMatchObject({ factor: 1, measured: false });
    expect(burst.horizons[0]).toMatchObject({ months: 3, views: 5, hits: 0, factor: null });
  });

  it("keeps the weight of a good record and takes it all from a bad one", () => {
    const good = run();
    expect(good.measured).toBe(true);
    expect(good.factor).toBe(1);
    expect(good.horizons[0]!.hits).toBe(good.horizons[0]!.views);
    const bad = run({ runs: weekly([1, 2, 3, 4, 5]) });
    expect(bad).toMatchObject({ measured: true, factor: 0 });
  });

  it("counts an instrument again only after its window closes", () => {
    const [three, six] = run({ runs: weekly([10]) }).horizons;
    // 120 weekly runs over 2.3 years: about 9 separate quarters and 5 half-years.
    expect(three!.views).toBeGreaterThanOrEqual(8);
    expect(three!.views).toBeLessThanOrEqual(10);
    expect(six!.views).toBeLessThanOrEqual(5);
  });

  it("looks only at positive views whose window has closed", () => {
    expect(run({ runs: weekly([1, 2], 120, -1) }).horizons[0]!.views).toBe(0);
    expect(run({ runs: weekly([1, 2], 120, 0) }).horizons[0]!.views).toBe(0);
    const open = run({ runs: [{ day: addDays(TODAY, -60), views: new Map([[9, 1]]) }] });
    expect(open.horizons.map((h) => h.views)).toEqual([0, 0]);
  });

  it("compares with peers only, and needs enough of them", () => {
    const alone = new Map(peers);
    for (const id of [9, 10]) alone.set(id, { group: "thematic", securityId: id });
    expect(run({ runs: weekly([10]), peers: alone }).horizons[0]!.views).toBe(0);
    // The worst of the stocks still beats nothing by being compared with itself.
    expect(run({ runs: weekly([1]) }).horizons[0]!.hits).toBe(0);
  });

  it("counts two listings of one company once", () => {
    const twice = new Map(peers);
    twice.set(11, { group: "stock", securityId: 10 });
    const both = new Map(series).set(11, line(0.001));
    const once = run({ runs: weekly([10]) }).horizons[0]!;
    const r = run({ runs: weekly([10, 11]), peers: twice, series: both }).horizons[0]!;
    expect(r).toMatchObject({ views: once.views, hits: once.hits });
  });
});

describe("factorOf", () => {
  it("falls from 1 at the assumed hit rate to 0 below chance, slowly on little evidence", () => {
    expect(factorOf(0.55 * 200, 200)).toBeCloseTo(1);
    expect(factorOf(200, 200)).toBe(1);
    expect(factorOf(MIN_VIEWS / 2, MIN_VIEWS)).toBeCloseTo(0.5);
    expect(factorOf(500, 1_000)).toBeLessThan(0.05);
    expect(factorOf(10, MIN_VIEWS)).toBe(0);
  });
});

describe("returnBetween", () => {
  it("needs a price close to both ends", () => {
    const s = line(0.01, 100);
    expect(returnBetween(s, START, addDays(START, 2))).toBeCloseTo(1.01 ** 2 - 1);
    expect(returnBetween(s, START, addDays(START, 200))).toBeNull();
    expect(returnBetween(s, addDays(START, -30), addDays(START, 2))).toBeNull();
    expect(returnBetween(undefined, START, TODAY)).toBeNull();
  });
});

describe("stored values", () => {
  it("reads back what was stored", () => {
    const c = run();
    expect(parseCalibration(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });

  it("drops odd values", () => {
    expect(parseCalibration(null)).toBeNull();
    expect(parseCalibration({ factor: "1" })).toBeNull();
    expect(
      parseCalibration({
        factor: 7,
        measured: "yes",
        horizons: [{ months: 4, views: 1, hits: 1 }, { months: 3, views: 1, hits: 2 }, null],
      }),
    ).toEqual({ factor: 1, measured: false, horizons: [] });
    expect(
      parseViews({
        A: { view: 1, confidence: 0.5 },
        B: { view: "1" },
        C: { view: 1, confidence: 0 },
      }),
    ).toEqual(new Map([["A", 1]]));
    expect(parseViews([])).toEqual(new Map());
  });
});
