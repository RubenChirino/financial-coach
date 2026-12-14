import { describe, expect, it } from "vitest";
import { source, universe } from "@/test/invest-fixtures";
import type { SeriesPoint } from "../adjust";
import { addDays, isWeekday } from "../exchanges";
import { seededRandom } from "../projection";
import {
  type BacktestInput,
  type BacktestSeries,
  Book,
  CAVEATS,
  type FactorResult,
  forwardReturn,
  MIN_BACKTEST_MONTHS,
  monthEnds,
  publishedBy,
  rankCorrelation,
  replay,
  runBacktest,
  snapshotAt,
  TESTABLE_FACTORS,
  upTo,
  verdictOf,
  weeklyReturns,
} from "./backtest";
import { backtestReport } from "./backtest-report";

const OPTS = { home: "EUR", jurisdiction: "ES" } as const;

const DAYS = (() => {
  const out: string[] = [];
  for (let d = "2022-01-03"; d < "2026-02-10"; d = addDays(d, 1)) if (isWeekday(d)) out.push(d);
  return out;
})();

/**
 * Four years of made-up prices. `persistent` stocks keep their own drift, so
 * past winners go on winning; otherwise every stock's drift is zero and only
 * luck separates them.
 */
function market(persistent: boolean): BacktestInput {
  const { wrld, bond, gold } = universe().items;
  const stocks = Array.from({ length: 10 }, (_, i) =>
    source({
      symbol: `STK${i}.AS`,
      vehicle: "stock",
      sleeve: "satellite",
      exposureKey: "single_stock",
      distribution: null,
      terBps: null,
    }),
  );
  const items = [wrld, bond, gold, ...stocks];
  const next = seededRandom(11);
  const draw = () => next() + next() + next() - 1.5;
  const world = DAYS.map(() => 0.0003 + draw() * 0.016);
  const series = new Map<number, BacktestSeries>();
  items.forEach((item) => {
    const k = stocks.indexOf(item as (typeof stocks)[number]);
    const drift = k >= 0 && persistent ? (k - 4.5) * 0.0003 : 0;
    const [beta, own] =
      item === bond
        ? [0.05, 0.004]
        : item === gold
          ? [0.1, 0.012]
          : item === wrld
            ? [1, 0]
            : [1, 0.012];
    let value = 100;
    const points = DAYS.map((day, t): SeriesPoint => {
      value *= 1 + beta * (world[t] as number) + drift + draw() * own;
      return { day, value };
    });
    series.set(item.listingId, { price: points, total: points });
  });
  return { items, series, macro: new Map(), opts: OPTS, feeRate: 0.0025 };
}

const trending = market(true);
const result = runBacktest(trending, ["moderate", "aggressive"]);

describe("what was known on a day", () => {
  it("cuts a series at the day, included", () => {
    const points = [{ day: "2026-01-01" }, { day: "2026-01-03" }, { day: "2026-01-05" }];
    expect(upTo(points, "2026-01-03")).toHaveLength(2);
    expect(upTo(points, "2026-01-04")).toHaveLength(2);
    expect(upTo(points, "2025-12-31")).toHaveLength(0);
    expect(upTo(points, "2026-02-01")).toHaveLength(3);
  });

  it("leaves out a rate that wasn't published yet, across a holiday too", () => {
    const rates = ["2024-03-26", "2024-03-27", "2024-03-28", "2024-04-02"].map((day) => ({
      day,
      value: 3.9,
    }));
    const last = (day: string) => publishedBy(rates, day).at(-1)?.day;
    expect(last("2024-03-28")).toBe("2024-03-27");
    // Good Friday: Thursday's value comes out after Easter Monday.
    expect(last("2024-03-29")).toBe("2024-03-27");
    expect(last("2024-04-01")).toBe("2024-03-27");
    expect(last("2024-04-02")).toBe("2024-03-28");
  });

  it("keeps month ends that have a trading day after them", () => {
    expect(monthEnds(["2026-01-29", "2026-01-30", "2026-02-02", "2026-02-27"])).toEqual([
      "2026-01-30",
    ]);
  });

  it("leaves out today's filings and instruments without a current price", () => {
    const [first, ...rest] = trending.items;
    const gone = new Map(trending.series);
    const own = gone.get(first!.listingId)!;
    gone.set(first!.listingId, {
      price: own.price.slice(0, 300),
      total: own.total.slice(0, 300),
    });
    const snap = snapshotAt(
      {
        ...trending,
        series: gone,
        items: [first!, ...rest.map((i) => ({ ...i, fundamentals: { roe: 0.5 } }))],
      },
      "2025-06-30",
    );
    expect(snap.sources.map((s) => s.symbol)).not.toContain(first!.symbol);
    expect(snap.sources).toHaveLength(rest.length);
    expect(snap.sources.every((s) => s.fundamentals === null)).toBe(true);
    expect(snap.sources.every((s) => s.stats!.asOf <= "2025-06-30")).toBe(true);
  });
});

describe("a replay's orders", () => {
  const { wrld, bond, gold } = universe().items;
  const items = [wrld, bond, gold];
  const days = DAYS.slice(0, 120);
  type Prices = Partial<Record<string, (i: number) => number | null>>;

  /** The rules-based plan over prices that stay at 100 but for what `change` says. */
  function run(change: Prices, signals: readonly string[]) {
    const series = new Map(
      items.map((item) => {
        const points = days.flatMap((day, i): SeriesPoint[] => {
          const of = change[item.symbol];
          const value = of ? of(i) : 100;
          return value === null ? [] : [{ day, value }];
        });
        return [item.listingId, { price: points, total: points }];
      }),
    );
    const input = { items, series, macro: new Map(), opts: OPTS, feeRate: 0.01 };
    const returns = new Map(
      [...series].map(([id, s]) => [
        id,
        new Map(
          s.total.slice(1).map((p, i) => [p.day, p.value / (s.total[i] as SeriesPoint).value - 1]),
        ),
      ]),
    );
    const snaps = signals.map((d) => snapshotAt(input, d));
    return replay(input, "moderate", { kind: "baseline" }, snaps, days, returns)!;
  }
  const at = (i: number) => days[i] as string;

  it("wait for a close of every instrument, and never earn the move before it", () => {
    // The world fund has no close on the day after the signal and opens 10% higher.
    const late = run({ "WRLD.XETRA": (i) => (i === 11 ? null : i > 11 ? 110 : 100) }, [at(10)]);
    expect(late.points[0]).toEqual({ day: addDays(at(11), -1), value: expect.closeTo(1, 3) });
    expect(Math.max(...late.points.map((p) => p.value))).toBeLessThan(1.001);
  });

  it("never trade an instrument that has closed for good, nor wait for it", () => {
    const all = run({}, [at(10)]);
    // Never bought: its share stays in cash and pays no fee.
    const gone = run({ "WRLD.XETRA": (i) => (i > 10 ? null : 100) }, [at(10)]);
    expect(gone.costs).toBeGreaterThan(0);
    expect(gone.costs).toBeLessThan(all.costs / 2);
    // Held when it closes, and dropped from the next plan: it stays, unsold.
    const stuck = run({ "WRLD.XETRA": (i) => (i > 30 ? null : 100) }, [at(10), at(60)]);
    expect(stuck.turnover).toBeLessThan(0.01);
  });

  it("aren't sent again while the plan stays and its bands hold", () => {
    const signals = [at(10), at(30), at(50)];
    const mild = run({ "WRLD.XETRA": (i) => 100 + i / 20 }, signals);
    expect(mild.turnover).toBe(0);
    // A rise that takes equity past its band is brought back.
    const wild = run({ "WRLD.XETRA": (i) => (i > 20 ? 200 : 100) }, signals);
    expect(wild.turnover).toBeGreaterThan(0);
  });
});

describe("returns", () => {
  it("count the first purchase's fee in the first week, whatever day it falls on", () => {
    // Filled on a Tuesday: the value before the fee is Monday's, in the same week.
    const points = [
      { day: "2024-01-08", value: 1 },
      { day: "2024-01-09", value: 0.99 },
      { day: "2024-01-12", value: 0.99 },
      { day: "2024-01-19", value: 0.99 },
    ];
    expect(weeklyReturns(points)).toEqual([expect.closeTo(-0.01, 10), 0]);
  });

  it("of a factor's month start and end at closes an order could have had", () => {
    const series = [
      { day: "2024-01-31", value: 100 },
      { day: "2024-02-02", value: 120 },
      { day: "2024-02-29", value: 126 },
      { day: "2024-03-04", value: 132 },
    ];
    // No close on 1 February or 1 March: the next one, never the one before.
    expect(forwardReturn(series, "2024-02-01", "2024-03-01")).toBeCloseTo(0.1, 10);
    expect(forwardReturn(series, "2024-02-02", "2024-02-29")).toBeCloseTo(0.05, 10);
    expect(forwardReturn(series, "2024-02-01", "2024-04-01")).toBeNull();
  });
});

describe("Book", () => {
  it("earns what it holds and pays for what it trades", () => {
    const returns = new Map([[1, new Map([["d1", 0.1]])]]);
    const book = new Book(returns, 0.01);
    book.rebalance(new Map([[1, 0.5]]));
    // Half the portfolio was bought at 1%.
    expect(book.value).toBeCloseTo(0.995, 10);
    expect(book.turnover).toBe(0);
    book.step("d1", 1);
    expect(book.value).toBeCloseTo(0.995 * 1.05, 10);
    book.rebalance(new Map());
    expect(book.value).toBeCloseTo(0.995 * 1.05 - 0.995 * 0.55 * 0.01, 10);
    expect(book.turnover).toBeCloseTo(0.55 / 1.05 / 2, 10);
    expect(book.weights().size).toBe(0);
  });

  it("leaves a closed instrument as it is and takes the fees from the rest", () => {
    const book = new Book(new Map(), 0.01);
    book.rebalance(new Map([[1, 0.6]]));
    const value = () => (book.weights().get(1) ?? 0) * book.value;
    const held = value();
    const total = book.value;
    // The plan sells it and puts everything in another: only the cash can move.
    book.rebalance(new Map([[2, 1]]), new Set([1]));
    expect(value()).toBeCloseTo(held, 12);
    expect(book.value).toBeCloseTo(total - (total - held) * 0.01, 12);
    expect((book.weights().get(1) ?? 0) + (book.weights().get(2) ?? 0)).toBeCloseTo(1, 12);
    // Nor is it bought.
    const empty = new Book(new Map(), 0.01);
    empty.rebalance(new Map([[1, 0.6]]), new Set([1]));
    expect(empty.weights().size).toBe(0);
    expect(empty.value).toBe(1);
  });

  it("lets cash earn its rate", () => {
    const book = new Book(new Map(), 0);
    book.step("d1", 1.02);
    expect(book.value).toBeCloseTo(1.02, 10);
  });
});

describe("rankCorrelation", () => {
  it("is 1, -1 or nothing, and shares ranks between ties", () => {
    expect(rankCorrelation([1, 2, 3], [10, 20, 90])).toBeCloseTo(1);
    expect(rankCorrelation([1, 2, 3], [9, 5, 1])).toBeCloseTo(-1);
    expect(rankCorrelation([1, 1, 1], [1, 2, 3])).toBeNull();
    expect(rankCorrelation([1, 1, 2, 2], [1, 1, 2, 2])).toBeCloseTo(1);
  });
});

describe("verdictOf", () => {
  const ic = (mean: number, months = 40) => ({ mean, t: 1, months });

  it("keeps a factor only when the ranking and the portfolio agree", () => {
    expect(verdictOf("momentum", ic(0.04), 0.1)).toBe("helps");
    expect(verdictOf("momentum", ic(0.04), -0.1)).toBe("switch_off");
    expect(verdictOf("momentum", ic(-0.04), 0.1)).toBe("switch_off");
    expect(verdictOf("momentum", ic(0.04), 0)).toBe("switch_off");
  });

  it("says nothing on a short history or on filings", () => {
    expect(verdictOf("momentum", ic(0.04, MIN_BACKTEST_MONTHS - 1), 0.1)).toBe("too_short");
    expect(verdictOf("momentum", null, 0.1)).toBe("too_short");
    expect(verdictOf("momentum", ic(0.04), null)).toBe("no_comparison");
    expect(verdictOf("quality", ic(0.04), 0.1)).toBe("untestable");
  });
});

describe("runBacktest", () => {
  it("has nothing to replay without a year of common weeks", () => {
    const short = new Map(
      [...trending.series].map(([id, s]) => [
        id,
        { price: s.price.slice(0, 200), total: s.total.slice(0, 200) },
      ]),
    );
    expect(runBacktest({ ...trending, series: short }, ["moderate"])).toBeNull();
  });

  it("starts once the optimizer can run and reports both strategies over the same days", () => {
    const r = result!;
    expect(r.fromDay >= "2022-12-30").toBe(true);
    expect(r.months).toBeGreaterThanOrEqual(MIN_BACKTEST_MONTHS);
    for (const t of r.tiers) {
      expect(t.baseline.points.map((p) => p.day)).toEqual(t.quant.points.map((p) => p.day));
      expect(t.baseline.maxDrawdown).toBeLessThan(0);
      expect(t.baseline.volatility).toBeGreaterThan(0);
      expect(t.quant.turnover).toBeGreaterThan(0);
      expect(t.quant.costs).toBeGreaterThan(0);
    }
  });

  it("finds a trend that was planted, and judges every factor", () => {
    const of = (f: string) => result!.factors.find((x) => x.factor === f)!;
    expect(of("momentum").ic!.mean).toBeGreaterThan(0.1);
    expect(of("momentum").ic!.t!).toBeGreaterThan(2);
    for (const f of TESTABLE_FACTORS) expect(["helps", "switch_off"]).toContain(of(f).verdict);
    for (const f of ["quality", "value", "growth"]) expect(of(f).verdict).toBe("untestable");
    const aggressive = result!.tiers.find((t) => t.tier === "aggressive")!;
    expect(aggressive.quant.cagr).toBeGreaterThan(aggressive.baseline.cagr);
  });

  it("finds far less when only luck separates the stocks", () => {
    const luck = runBacktest(market(false), ["aggressive"])!;
    const ic = luck.factors.find((f) => f.factor === "momentum")!.ic!;
    expect(Math.abs(ic.mean)).toBeLessThan(0.1);
  });

  it("never looks ahead: changing the future changes nothing before it", () => {
    const cut = "2025-03-14";
    const crashed = new Map(
      [...trending.series].map(([id, s], i) => {
        const points = s.total.map((p) =>
          p.day > cut ? { day: p.day, value: p.value * (i % 2 ? 0.4 : 3) } : p,
        );
        return [id, { price: points, total: points }];
      }),
    );
    const before = runBacktest({ ...trending, series: crashed }, ["aggressive"])!.tiers[0]!;
    const original = result!.tiers.find((t) => t.tier === "aggressive")!;
    const until = (points: readonly SeriesPoint[]) => points.filter((p) => p.day <= cut);
    expect(until(before.quant.points)).toEqual(until(original.quant.points));
    expect(until(before.baseline.points)).toEqual(until(original.baseline.points));
    expect(before.quant.points.at(-1)!.value).not.toBeCloseTo(
      original.quant.points.at(-1)!.value,
      3,
    );
  });
});

describe("backtestReport", () => {
  it("prints the comparison, the verdicts and every caveat", () => {
    const text = backtestReport(result!);
    expect(text).toContain("aggressive optimized");
    expect(text).toContain("aggressive rules-based");
    expect(text).toContain("can't be replayed: no verdict");
    for (const c of CAVEATS) expect(text).toContain(c);
    const momentum = result!.factors.find((f) => f.factor === "momentum")!;
    expect(text).toMatch(new RegExp(`momentum +\\w+ +${momentum.ic!.months} `));
  });

  it("only asks for changes to what is in use", () => {
    const one = (enabled: boolean, verdict: FactorResult["verdict"]) =>
      backtestReport({
        ...result!,
        factors: [{ factor: "trend", ic: null, contribution: null, enabled, verdict }],
      });
    expect(one(true, "switch_off")).toMatch(/Add to DISABLED_FACTORS in .*: trend/);
    expect(one(false, "switch_off")).not.toContain("DISABLED_FACTORS");
    expect(one(false, "helps")).toContain("Remove from DISABLED_FACTORS: trend");
    expect(one(true, "helps")).not.toContain("DISABLED_FACTORS");
    expect(one(true, "no_comparison")).not.toContain("DISABLED_FACTORS");
  });

  it("warns when the replay is too short", () => {
    expect(backtestReport({ ...result!, months: 7 })).toContain("WARNING: 7 months");
    expect(backtestReport(result!)).not.toContain("WARNING");
  });
});
