import { describe, expect, it } from "vitest";
import type { SeriesPoint } from "../adjust";
import {
  CROSS_SESSIONS,
  ddFromEntry,
  ddFromPeak,
  deathCross,
  driftFrom,
  evaluateHolding,
  type HoldingSignals,
  isRiskHeadline,
  newsRisk,
  policyFor,
  scanMoves,
  severityOf,
  sma200Break,
  splitLike,
  type Trigger,
  volSpike,
} from "./triggers";

const DAY = 86_400_000;
const START = Date.UTC(2024, 0, 1);

/** Consecutive days from 2024-01-01; the functions only compare day strings. */
function series(values: readonly number[]): SeriesPoint[] {
  return values.map((value, i) => ({
    day: new Date(START + i * DAY).toISOString().slice(0, 10),
    value,
  }));
}

/** A calm series around 100: ±0.3% daily wiggle, no trend. */
function calm(n: number): number[] {
  return Array.from({ length: n }, (_, i) => 100 * (1 + 0.003 * Math.sin(i * 1.7)));
}

function rising(n: number, from = 100, step = 0.1): number[] {
  return Array.from({ length: n }, (_, i) => from + i * step);
}

const trigger = (code: Trigger["code"]): Trigger => ({
  code,
  value: -0.1,
  threshold: 0,
  since: null,
});

describe("falls", () => {
  it("fires dd_entry at the tier's threshold", () => {
    expect(ddFromEntry(-0.1, "conservative")?.code).toBe("dd_entry");
    expect(ddFromEntry(-0.1, "moderate")).toBeNull();
    expect(ddFromEntry(-0.12, "moderate")).toMatchObject({ value: -0.12, threshold: -0.12 });
    expect(ddFromEntry(-0.15, "aggressive")).toBeNull();
    expect(ddFromEntry(null, "conservative")).toBeNull();
  });

  it("measures dd_peak from the highest close since the first buy", () => {
    const up = rising(20, 80, 1); // peaks at 99
    const values = [...up, 90, 85, 80];
    const s = series(values);
    const t = ddFromPeak(s, s[0]!.day, "moderate");
    expect(t?.code).toBe("dd_peak");
    expect(t?.value).toBeCloseTo(80 / 99 - 1, 6);
    expect(t?.since).toBe(s[19]!.day);
    expect(ddFromPeak(s, s[0]!.day, "aggressive")).toBeNull();
    // A peak before the purchase doesn't count.
    expect(ddFromPeak(s, s[20]!.day, "moderate")).toBeNull();
  });
});

describe("trend", () => {
  it("needs two closes below the 200-day average after weeks above it", () => {
    const base = rising(240);
    expect(sma200Break(series([...base, 80]))).toBeNull();
    const t = sma200Break(series([...base, 80, 80]));
    expect(t?.code).toBe("sma200_break");
    expect(t?.value).toBeLessThan(0);
    // Below the average all along: nothing broke.
    expect(sma200Break(series(Array.from({ length: 240 }, (_, i) => 200 - i * 0.1)))).toBeNull();
  });

  it("flags a recent death cross and forgets an old one", () => {
    const up = rising(260, 100, 0.2);
    expect(deathCross(series(up))).toBeNull();
    const values = [...up];
    let fired: Trigger | null = null;
    let k = 0;
    while (!fired && k < 200) {
      values.push((values[values.length - 1] as number) * 0.99);
      fired = deathCross(series(values));
      k += 1;
    }
    expect(fired?.code).toBe("death_cross");
    expect(fired?.value).toBeLessThan(0);
    for (let i = 0; i < CROSS_SESSIONS; i++) {
      values.push((values[values.length - 1] as number) * 0.999);
    }
    expect(deathCross(series(values))).toBeNull();
  });

  it("fires vol_spike when the month is far wilder than the year", () => {
    const quiet = Array.from({ length: 300 }, (_, i) => 100 * (1 + (i % 2 ? 0.002 : -0.002)));
    expect(volSpike(series(quiet))).toBeNull();
    const wild = [
      ...quiet,
      ...Array.from({ length: 21 }, (_, i) => 100 * (1 + (i % 2 ? 0.03 : -0.03))),
    ];
    const t = volSpike(series(wild));
    expect(t?.code).toBe("vol_spike");
    expect(t?.value).toBeGreaterThanOrEqual(1.8);
  });
});

describe("one-day moves", () => {
  it("reads a split-sized jump as missing data, not a fall", () => {
    expect(splitLike(0.5)).toBe(true);
    expect(splitLike(10.1)).toBe(true);
    expect(splitLike(0.88)).toBe(false);
    const values = calm(120);
    values.push((values[values.length - 1] as number) / 2);
    const scan = scanMoves(series(values));
    expect(scan.splitSuspect?.code).toBe("split_suspect");
    expect(scan.bigMove).toBeNull();
  });

  it("ignores a spike the next bar takes back, and keeps a fall the next bar holds", () => {
    const base = calm(120);
    const last = base[base.length - 1] as number;
    const tick = scanMoves(series([...base, last * 0.88, last]));
    expect(tick.bigMove).toBeNull();
    expect(tick.badTicks).toHaveLength(1);

    const fall = scanMoves(series([...base, last * 0.88, last * 0.88]));
    expect(fall.bigMove).toMatchObject({ code: "big_move", threshold: -3 });
    expect(fall.bigMove?.value).toBeCloseTo(-0.12, 6);
    expect(fall.badTicks).toEqual([]);
  });
});

describe("headlines", () => {
  it("spots risk words in English and Spanish, accents or not, as whole words", () => {
    expect(isRiskHeadline("Acme cuts guidance after a weak quarter")).toBe(true);
    expect(isRiskHeadline("La CNMV abre una investigacion a Acme")).toBe(true);
    expect(isRiskHeadline("Acme se desploma en bolsa")).toBe(true);
    expect(isRiskHeadline("Acme refines its outlook")).toBe(false);
    expect(isRiskHeadline("Acme opens a new plant")).toBe(false);
  });

  it("needs two risk headlines within a day, the latest one recent", () => {
    const now = Date.UTC(2026, 5, 10, 12);
    const h = (id: number, hoursAgo: number, title = "Acme sued over recall") => ({
      id,
      title,
      publishedAt: now - hoursAgo * 3_600_000,
    });
    expect(newsRisk([h(1, 2)], now).trigger).toBeNull();
    const both = newsRisk([h(1, 2), h(2, 10), h(3, 5, "Acme opens a plant")], now);
    expect(both.trigger).toMatchObject({ code: "news_risk", value: 2 });
    expect(both.ids.sort()).toEqual([1, 2]);
    expect(newsRisk([h(1, 2), h(2, 40)], now).trigger).toBeNull();
    expect(newsRisk([h(1, 100), h(2, 101)], now).trigger).toBeNull();
  });
});

describe("evaluateHolding", () => {
  const now = START + 400 * DAY;
  const values = [...rising(380, 100, 0.05), ...rising(20, 110, -1.5)];
  const s = series(values);
  const holding = (over: Partial<HoldingSignals>): HoldingSignals => ({
    securityId: 1,
    listingId: 1,
    sleeve: "satellite",
    vehicle: "stock",
    tier: "moderate",
    unrealizedPct: -0.2,
    firstBoughtAt: START + 300 * DAY,
    weightBps: 500,
    capBps: 1_000,
    price: s,
    total: s,
    headlines: [],
    lastPriceDay: s[s.length - 1]!.day,
    ...over,
  });

  it("gives core holdings context, never an exit signal (D5)", () => {
    expect(policyFor("core_equity", "etf")).toBe("context");
    expect(policyFor("fixed_income", "etf")).toBe("context");
    expect(policyFor("satellite", "stock")).toBe("exit");
    expect(policyFor("real_assets", "etc")).toBe("exit");
    const core = evaluateHolding(holding({ sleeve: "core_equity", vehicle: "etf" }), {
      now,
      staleAfterDays: 5,
    });
    expect(core.exit).toEqual([]);
    expect(core.severity).toBe("none");
    expect(core.context.map((t) => t.code)).toContain("dd_entry");
  });

  it("gives satellites exit signals, a fall from entry being severe", () => {
    const sat = evaluateHolding(holding({}), { now, staleAfterDays: 5 });
    expect(sat.policy).toBe("exit");
    expect(sat.exit.map((t) => t.code)).toEqual(expect.arrayContaining(["dd_entry", "dd_peak"]));
    expect(sat.severity).toBe("severe");
  });

  it("reports stale prices and holds back every signal on a suspected split", () => {
    const stale = evaluateHolding(holding({ lastPriceDay: "2025-01-01" }), {
      now,
      staleAfterDays: 5,
    });
    expect(stale.data.map((t) => t.code)).toEqual(["stale"]);
    const split = series([...values, (values[values.length - 1] as number) / 2]);
    const suspect = evaluateHolding(holding({ price: split, total: split }), {
      now,
      staleAfterDays: 5,
    });
    expect(suspect.data.map((t) => t.code)).toContain("split_suspect");
    expect(suspect.exit).toEqual([]);
  });

  it("calls three exit signals at once severe, fewer non-fall ones mild", () => {
    expect(severityOf([])).toBe("none");
    expect(severityOf([trigger("vol_spike")])).toBe("mild");
    expect(severityOf([trigger("vol_spike"), trigger("news_risk"), trigger("death_cross")])).toBe(
      "severe",
    );
    expect(severityOf([trigger("big_move")])).toBe("severe");
  });
});

describe("drift (5/25 bands)", () => {
  const plan = { core_equity: 6_000, fixed_income: 3_000, real_assets: 1_000 };

  it("flags groups 5 points off, or a quarter off their target", () => {
    const d = driftFrom(plan, { core_equity: 8_000, fixed_income: 1_500, real_assets: 500 });
    expect(d?.lines).toEqual([
      { group: "equity", currentBps: 8_000, targetBps: 6_000 },
      { group: "fixed_income", currentBps: 1_500, targetBps: 3_000 },
      { group: "real_assets", currentBps: 500, targetBps: 1_000 },
    ]);
    expect(d?.off.map((l) => l.group)).toEqual(["equity", "fixed_income", "real_assets"]);
    // 2 points off a 10% target is 20% relative: inside the band.
    const small = driftFrom(plan, { core_equity: 6_100, fixed_income: 3_100, real_assets: 800 });
    expect(small?.off).toEqual([]);
  });

  it("counts satellites as equity, leaves cash out, and needs something invested", () => {
    const d = driftFrom(plan, {
      core_equity: 5_000,
      satellite: 1_000,
      fixed_income: 3_000,
      real_assets: 1_000,
      cash: 9_000,
    });
    expect(d?.off).toEqual([]);
    expect(driftFrom(plan, {})).toBeNull();
  });
});
