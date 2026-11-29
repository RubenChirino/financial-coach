import { describe, expect, it } from "vitest";
import type { SeriesPoint } from "./adjust";
import { baseRate, bigMoveEvents, fallEvents, HORIZONS, pastEvents } from "./base-rates";
import type { Trigger } from "./review/triggers";

const DAY = 86_400_000;
const START = Date.UTC(2020, 0, 1);

function series(values: readonly number[]): SeriesPoint[] {
  return values.map((value, i) => ({
    day: new Date(START + i * DAY).toISOString().slice(0, 10),
    value,
  }));
}

/** `n` sessions moving linearly from `from` to `to` (excluding `from`). */
function leg(from: number, to: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);
}

/**
 * Two 20% falls, each followed by a recovery: the first stays lower a year
 * later, the second ends higher. Then a third, current fall.
 */
function history(): number[] {
  return [
    100,
    ...leg(100, 80, 20), // event 1 (−15% crossed on the way down)
    ...leg(80, 75, 260), // still lower a year later
    ...leg(75, 100, 60), // back to the peak: re-armed
    ...leg(100, 80, 20), // event 2
    ...leg(80, 110, 300), // higher a year later
    ...leg(110, 85, 20), // the current episode
  ];
}

const ddPeak = (since: string | null): Trigger => ({
  code: "dd_peak",
  value: -0.2,
  threshold: -0.15,
  since,
});

describe("fallEvents", () => {
  it("counts each fall once, re-arming only after a recovery", () => {
    const s = series(history());
    const events = fallEvents(s, 0.15);
    expect(events).toHaveLength(3);
    // A deeper fall in the same episode is not a second event.
    expect(fallEvents(series([100, 84, 80, 70, 60]), 0.15)).toEqual([1]);
    // Recovering to within half the threshold re-arms it.
    expect(fallEvents(series([100, 84, 95, 84]), 0.15)).toEqual([1, 3]);
  });
});

describe("baseRate", () => {
  it("measures forward returns after earlier events, leaving the current episode out", () => {
    const s = series(history());
    const events = fallEvents(s, 0.15);
    const currentDay = s[events[2] as number]!.day;
    const rate = baseRate(ddPeak(currentDay), s, s);
    expect(rate).not.toBeNull();
    expect(rate?.trigger).toBe("dd_peak");
    expect(rate?.events).toBe(2);
    expect(rate?.events12).toBe(2);
    // One ended higher a year later, one lower.
    expect(rate?.up12).toBe(1);
    const at = (i: number) => s[i]!.value;
    const [e1, e2] = events as [number, number];
    const m12 = [at(e1 + HORIZONS.m12) / at(e1) - 1, at(e2 + HORIZONS.m12) / at(e2) - 1];
    expect(rate?.m12).toBeCloseTo((m12[0]! + m12[1]!) / 2, 6);
  });

  it("needs a 3-month window after an event to count it", () => {
    const s = series([...history().slice(0, 40)]);
    const rate = baseRate(ddPeak(null), s, s);
    expect(rate).toMatchObject({ events: 0, m3: null, m12: null, events12: 0, up12: 0 });
  });

  it("has nothing to replay for headlines, profits or data problems", () => {
    const s = series(history());
    for (const code of ["news_risk", "take_profit", "stale", "split_suspect"] as const) {
      expect(baseRate({ code, value: 2, threshold: 2, since: null }, s, s)).toBeNull();
    }
  });
});

describe("pastEvents", () => {
  it("replays one-day shocks against the year before them", () => {
    const calm = Array.from({ length: 200 }, (_, i) => 100 * (1 + 0.003 * Math.sin(i * 1.7)));
    const shocked = [...calm, (calm[calm.length - 1] as number) * 0.9, ...calm.slice(0, 80)];
    const s = series(shocked);
    expect(bigMoveEvents(s)).toContain(200);
    const found = pastEvents({ code: "big_move", threshold: -3 }, s, s);
    expect(found?.indices).toContain(200);
  });
});
