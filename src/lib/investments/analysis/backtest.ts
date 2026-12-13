import { mean, stdDev } from "@/lib/stats";
import type { SeriesPoint } from "../adjust";
import { type BaselineOptions, buildBaseline, type UniverseItem } from "../baseline";
import { liveReturns, resolveCma } from "../cma";
import { addDays } from "../exchanges";
import type { MacroPoint } from "../macro/fetch";
import { type MacroSnapshot, macroSnapshot } from "../macro/lines";
import { maxDrawdown, seriesStats } from "../stats";
import { bandBreaks, emptyWeights, TIER_SPECS } from "../tiers";
import { BPS, type Tier } from "../types";
import { type CandidateSource, MAX_CANDIDATES, selectCandidates } from "./candidates";
import {
  DISABLED_FACTORS,
  FACTORS,
  type Factor,
  type FactorScores,
  MIN_PEERS,
  scoreFactors,
} from "./factors";
import { isFresh } from "./freshness";
import { buildQuant, switchValue } from "./quant";
import { type WeeklyLevels, weeklyLevels } from "./risk";
import { type CurrentRec, decideStability } from "./stability";
import { baselinePlan, type TierPlan } from "./validate";

/**
 * Walk-forward replay of the quant plan against the rules-based one. Pure.
 *
 * At the end of every month it stands where the app would have stood: the
 * factors, the covariance, the rates and the optimizer see only what was known
 * that day, and the same stability rule decides whether the plan changes. Orders
 * go out only when it does, or when the holdings have drifted out of the tier's
 * bands, which is when the app suggests sales. They fill together at the next
 * close that all of them have and pay a fee; from then on the portfolio earns
 * what its instruments earned. Nothing is fitted to the result, so every month
 * is out of sample for rules fixed beforehand.
 *
 * What it can't undo is listed in `CAVEATS`, and belongs next to any number
 * from here.
 */

export interface BacktestSeries {
  price: readonly SeriesPoint[];
  total: readonly SeriesPoint[];
}

export interface BacktestInput {
  /** Recommendable instruments, with today's metadata. */
  items: readonly UniverseItem[];
  /** Home-currency series per listing, oldest first. */
  series: ReadonlyMap<number, BacktestSeries>;
  macro: ReadonlyMap<string, readonly MacroPoint[]>;
  opts: BaselineOptions;
  /** One order, as a share of the amount moved. */
  feeRate: number;
}

/** Monthly plans a result needs before it says anything about a factor. */
export const MIN_BACKTEST_MONTHS = 24;
/** Peers with a score and a return before their ranking is compared. */
const MIN_RANKED = MIN_PEERS + 1;
const WEEKS_PER_YEAR = 52;
const DAYS_PER_YEAR = 365.25;
/** A close this many days after the one wanted no longer stands for it. */
const MAX_WAIT_DAYS = 7;

/** Price signals can be replayed; filings are stored only as they are today. */
export const TESTABLE_FACTORS: readonly Factor[] = ["momentum", "trend", "lowVol", "recovery"];

// ---------------------------------------------------------------------------
// What was known on a day
// ---------------------------------------------------------------------------

/** The points up to and including `day`. */
export function upTo<T extends { day: string }>(points: readonly T[], day: string): T[] {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((points[mid] as T).day <= day) lo = mid + 1;
    else hi = mid;
  }
  return points.slice(0, lo);
}

/**
 * The rates that were out by `day`. The ECB and the Fed publish a day's value
 * on their next working day, which is the day the next value is dated. So the
 * latest one on or before `day` wasn't out yet, whatever holidays came between.
 */
export const publishedBy = (points: readonly MacroPoint[], day: string): MacroPoint[] =>
  upTo(points, day).slice(0, -1);

export interface Snapshot {
  day: string;
  /** Instruments with a current price that day. */
  sources: CandidateSource[];
  weekly: Map<number, WeeklyLevels>;
  macro: MacroSnapshot;
}

/** Only what the app could have read at the end of `day`. */
export function snapshotAt(input: BacktestInput, day: string): Snapshot {
  const sources: CandidateSource[] = [];
  const weekly = new Map<number, WeeklyLevels>();
  for (const item of input.items) {
    const own = input.series.get(item.listingId);
    if (!own) continue;
    const price = upTo(own.price, day);
    const total = upTo(own.total, day);
    if (!isFresh(price.at(-1)?.day ?? null, day)) continue;
    sources.push({
      ...item,
      held: false,
      stats: seriesStats(total, price),
      beta: null,
      fresh: true,
      // The stored filings are the latest ones: in a replay they would be the future.
      fundamentals: null,
    });
    weekly.set(item.listingId, weeklyLevels(total));
  }
  const points = new Map([...input.macro].map(([id, p]) => [id, publishedBy(p, day)]));
  return { day, sources, weekly, macro: macroSnapshot(points, day) };
}

/** Every day any instrument traded. */
function tradingDays(series: ReadonlyMap<number, BacktestSeries>): string[] {
  const days = new Set<string>();
  for (const s of series.values()) for (const p of s.total) days.add(p.day);
  return [...days].sort();
}

/** The last trading day of each month that has a trading day after it. */
export function monthEnds(days: readonly string[]): string[] {
  return days.filter((d, i) => {
    const next = days[i + 1];
    return next !== undefined && next.slice(0, 7) !== d.slice(0, 7);
  });
}

// ---------------------------------------------------------------------------
// A portfolio that pays for what it trades
// ---------------------------------------------------------------------------

type DayReturns = ReadonlyMap<number, ReadonlyMap<string, number>>;

/** Each bar's return since the instrument's previous bar; other days it stands still. */
function returnsByDay(series: ReadonlyMap<number, BacktestSeries>): DayReturns {
  const out = new Map<number, Map<string, number>>();
  for (const [id, s] of series) {
    const own = new Map<string, number>();
    for (let i = 1; i < s.total.length; i++) {
      const before = (s.total[i - 1] as SeriesPoint).value;
      const now = s.total[i] as SeriesPoint;
      if (before > 0 && now.value > 0) own.set(now.day, now.value / before - 1);
    }
    out.set(id, own);
  }
  return out;
}

export class Book {
  private readonly held = new Map<number, number>();
  private cash = 1;
  private built = false;
  /** One way, as a share of the portfolio, after the first purchase. */
  turnover = 0;
  /** Fees paid, as a share of the portfolio on the day. */
  costs = 0;

  constructor(
    private readonly returns: DayReturns,
    private readonly feeRate: number,
  ) {}

  get value(): number {
    let v = this.cash;
    for (const x of this.held.values()) v += x;
    return v;
  }

  weights(): Map<number, number> {
    const total = this.value;
    return new Map([...this.held].map(([id, v]) => [id, v / total]));
  }

  step(day: string, cashGrowth: number): void {
    this.cash *= cashGrowth;
    for (const [id, v] of this.held) {
      const r = this.returns.get(id)?.get(day);
      if (r !== undefined) this.held.set(id, v * (1 + r));
    }
  }

  /**
   * Trades to `target` (shares of the portfolio; the rest is cash) and pays the
   * fees. What is held of a `closed` instrument stays as it is: no order, no
   * fee out of it, and less for the others when it was meant to be sold.
   */
  rebalance(target: ReadonlyMap<number, number>, closed: ReadonlySet<number> = new Set()): void {
    const total = this.value;
    const open = [...target].filter(([id, w]) => w > 0 && !closed.has(id));
    const before = new Map([...this.held].filter(([id]) => !closed.has(id)));
    let free = this.cash;
    for (const v of before.values()) free += v;
    const wanted = open.reduce((s, [, w]) => s + w * total, 0);
    const scale = wanted > free ? free / wanted : 1;
    const after = new Map(open.map(([id, w]) => [id, w * total * scale]));
    let traded = 0;
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      traded += Math.abs((after.get(id) ?? 0) - (before.get(id) ?? 0));
    }
    const fee = traded * this.feeRate;
    const paid = free > 0 ? (free - fee) / free : 1;
    for (const id of before.keys()) this.held.delete(id);
    this.cash = free * paid;
    for (const [id, v] of after) {
      this.held.set(id, v * paid);
      this.cash -= v * paid;
    }
    this.costs += fee / total;
    if (this.built) this.turnover += traded / total / 2;
    this.built = true;
  }
}

// ---------------------------------------------------------------------------
// The two ways of choosing a plan
// ---------------------------------------------------------------------------

export type Strategy = { kind: "baseline" } | { kind: "quant"; disabled: ReadonlySet<Factor> };

interface Choice {
  plan: TierPlan;
  /** The optimizer had enough history to make it. */
  optimized: boolean;
}

function choose(
  input: BacktestInput,
  snap: Snapshot,
  tier: Tier,
  strategy: Strategy,
  holdings: ReadonlyMap<number, number>,
  current: TierPlan | null,
): Choice {
  const securityOf = new Map(input.items.map((i) => [i.listingId, i.securityId]));
  const owned = new Map<number, number>();
  for (const [id, w] of holdings) {
    const security = securityOf.get(id);
    if (security !== undefined) owned.set(security, (owned.get(security) ?? 0) + w);
  }
  const scores =
    strategy.kind === "quant"
      ? scoreFactors(snap.sources, strategy.disabled)
      : new Map<number, FactorScores>();
  const sources = snap.sources.map((s) => ({
    ...s,
    held: owned.has(s.securityId),
    factors: scores.get(s.listingId) ?? null,
  }));
  const baseline = buildBaseline(tier, sources, input.opts);
  const rules = baselinePlan(baseline, new Map(sources.map((s) => [s.listingId, s])));
  if (strategy.kind === "baseline") return { plan: rules, optimized: false };

  const { disabled } = strategy;
  const rows = current?.holdings ?? [];
  const quant = buildQuant({
    tier,
    baseline,
    candidates: selectCandidates(tier, sources, baseline, input.opts, MAX_CANDIDATES, disabled),
    current: rows.map((h) => h.listingId),
    weekly: snap.weekly,
    cma: resolveCma(null, null, liveReturns(snap.macro, input.opts.home)),
    macro: snap.macro,
    costOf: (i) => ({
      weight: owned.get(i.securityId) ?? 0,
      feeRate: input.feeRate,
      taxRate: 0,
    }),
    allowSells: true,
    dismissed: new Set(),
  });
  const plan = quant?.plan ?? rules;
  const optimized = quant?.plan != null;
  if (!current || !quant) return { plan: current ?? plan, optimized };
  // The rule that decides in the app: a change has to be large, and worth its cost.
  const tradable = new Set(sources.map((s) => s.listingId));
  const recs = rows.map(
    (h): CurrentRec => ({
      listingId: h.listingId,
      sleeve: h.sleeve,
      weightBps: h.weightBps,
      origin: current.origin,
      rationale: null,
    }),
  );
  const decision = decideStability(
    recs,
    plan,
    new Set(rows.map((h) => h.listingId).filter((id) => !tradable.has(id))),
    switchValue(rows, plan.holdings, quant.model, () => ({
      buyRate: input.feeRate,
      sellRate: input.feeRate,
    })),
  );
  return { plan: decision.action === "replace" ? plan : current, optimized };
}

const weightsOf = (plan: TierPlan) =>
  new Map(plan.holdings.map((h) => [h.listingId, h.weightBps / BPS]));

function sameWeights(a: TierPlan, b: TierPlan): boolean {
  const before = weightsOf(a);
  const after = weightsOf(b);
  return before.size === after.size && [...after].every(([id, w]) => before.get(id) === w);
}

/** Whether prices alone have taken a plan's holdings out of the tier's bands. */
function drifted(tier: Tier, plan: TierPlan, owned: ReadonlyMap<number, number>): boolean {
  const weights = emptyWeights();
  let invested = 0;
  for (const h of plan.holdings) {
    const bps = Math.round((owned.get(h.listingId) ?? 0) * BPS);
    weights[h.sleeve] += bps;
    invested += bps;
  }
  weights.cash += BPS - invested;
  return bandBreaks(TIER_SPECS[tier], weights).length > 0;
}

/**
 * Fills the orders that take the book to `target`, or says it has to wait for
 * a close of an instrument they touch. One that never trades again holds
 * nothing up and isn't traded: what is held of it stays, and what was to be
 * bought stays in cash.
 */
function fill(
  book: Book,
  target: ReadonlyMap<number, number>,
  day: string,
  returns: DayReturns,
): boolean {
  const closed = new Set<number>();
  for (const id of new Set([...book.weights().keys(), ...target.keys()])) {
    const own = returns.get(id);
    if (own?.has(day)) continue;
    if (own && [...own.keys()].some((d) => d > day)) return false;
    closed.add(id);
  }
  book.rebalance(target, closed);
  return true;
}

// ---------------------------------------------------------------------------
// The replay
// ---------------------------------------------------------------------------

export interface Performance {
  /** Growth per year, net of fees. */
  cagr: number;
  /** Of weekly returns, per year. */
  volatility: number;
  /** Return over cash for each unit of volatility; null without any. */
  sharpe: number | null;
  /** Largest fall from a peak (−0.2 = −20%). */
  maxDrawdown: number;
  /** Share of the portfolio replaced per year, after the first purchase. */
  turnover: number;
  /** Fees per year, as a share of the portfolio. */
  costs: number;
}

export interface ReplayResult extends Performance {
  points: SeriesPoint[];
}

/** One tier, one way of choosing, from the first signal day to the last bar. */
export function replay(
  input: BacktestInput,
  tier: Tier,
  strategy: Strategy,
  snaps: readonly Snapshot[],
  days: readonly string[],
  returns: DayReturns,
): ReplayResult | null {
  const first = snaps[0];
  if (!first) return null;
  const byDay = new Map(snaps.map((s) => [s.day, s]));
  const book = new Book(returns, input.feeRate);
  let plan: TierPlan | null = null;
  let pending: TierPlan | null = null;
  let cashRate = 0;
  let cash = 1;
  let last = first.day;
  const points: SeriesPoint[] = [];
  const cashPoints: SeriesPoint[] = [];
  for (const day of days) {
    if (day < first.day) continue;
    const years = (Date.parse(day) - Date.parse(last)) / 86_400_000 / DAYS_PER_YEAR;
    const growth = (1 + cashRate) ** years;
    last = day;
    book.step(day, growth);
    cash *= growth;
    if (pending && points.length === 0) {
      // Every strategy counts from the first day it could have bought, and from before the fee.
      points.push({ day: addDays(day, -1), value: book.value });
      cashPoints.push({ day: addDays(day, -1), value: cash });
    }
    if (pending && fill(book, weightsOf(pending), day, returns)) pending = null;
    if (points.length > 0) {
      points.push({ day, value: book.value });
      cashPoints.push({ day, value: cash });
    }
    const snap = byDay.get(day);
    if (!snap) continue;
    const cma = resolveCma(null, null, liveReturns(snap.macro, input.opts.home));
    cashRate = cma.sleeves.cash.returnBps / BPS;
    const owned = book.weights();
    const next: TierPlan = choose(input, snap, tier, strategy, owned, plan).plan;
    // A plan that stays sends no orders; one still waiting to fill goes on waiting.
    const moved = !plan || !sameWeights(plan, next);
    if (moved || (!pending && drifted(tier, next, owned))) pending = next;
    plan = next;
  }
  if (points.length < 2) return null;
  return { points, ...performance(points, cashPoints, book) };
}

/** Weekly returns from the first point on: the value before the first fee opens the first week. */
export const weeklyReturns = (points: readonly SeriesPoint[]): number[] => {
  const [first, ...rest] = points;
  if (!first) return [];
  const weeks = [...weeklyLevels(rest)].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  return weeks.map((v, i) => v / (weeks[i - 1] ?? first.value) - 1);
};

function performance(
  points: readonly SeriesPoint[],
  cash: readonly SeriesPoint[],
  book: Pick<Book, "turnover" | "costs">,
): Performance {
  const first = points[0] as SeriesPoint;
  const end = points.at(-1) as SeriesPoint;
  const years = Math.max(
    1 / DAYS_PER_YEAR,
    (Date.parse(end.day) - Date.parse(first.day)) / 86_400_000 / DAYS_PER_YEAR,
  );
  const returns = weeklyReturns(points);
  const free = weeklyReturns(cash);
  const excess = returns.map((r, i) => r - (free[i] ?? 0));
  const sd = stdDev(excess);
  return {
    cagr: (end.value / first.value) ** (1 / years) - 1,
    volatility: stdDev(returns) * Math.sqrt(WEEKS_PER_YEAR),
    sharpe: sd > 1e-9 ? (mean(excess) / sd) * Math.sqrt(WEEKS_PER_YEAR) : null,
    maxDrawdown: maxDrawdown(points) ?? 0,
    turnover: book.turnover / years,
    costs: book.costs / years,
  };
}

/** How many standard errors the average weekly difference is from zero; null without any. */
export function differenceT(a: readonly SeriesPoint[], b: readonly SeriesPoint[]): number | null {
  const ra = weeklyReturns(a);
  const rb = weeklyReturns(b);
  return tStat(ra.map((r, i) => r - (rb[i] ?? 0)));
}

function tStat(values: readonly number[]): number | null {
  const sd = stdDev([...values]);
  return values.length > 1 && sd > 1e-12
    ? (mean([...values]) / sd) * Math.sqrt(values.length)
    : null;
}

// ---------------------------------------------------------------------------
// Factors
// ---------------------------------------------------------------------------

/** Average ranks, so ties count alike. */
function ranks(values: readonly number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length).fill(0);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]?.v === order[i]?.v) j += 1;
    for (let k = i; k <= j; k++) out[(order[k] as { i: number }).i] = (i + j) / 2;
    i = j + 1;
  }
  return out;
}

/** Rank correlation (Spearman); null without spread on both sides. */
export function rankCorrelation(a: readonly number[], b: readonly number[]): number | null {
  if (a.length !== b.length || a.length < 2) return null;
  const ra = ranks(a);
  const rb = ranks(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  ra.forEach((x, i) => {
    const y = (rb[i] as number) - mb;
    ab += (x - ma) * y;
    aa += (x - ma) ** 2;
    bb += y ** 2;
  });
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : null;
}

/** The first close from `day` on, the earliest an order could fill at; null when it comes too late. */
function closeFrom(series: readonly SeriesPoint[], day: string): SeriesPoint | null {
  const p = series[upTo(series, addDays(day, -1)).length];
  return p && p.value > 0 && p.day <= addDays(day, MAX_WAIT_DAYS) ? p : null;
}

/**
 * Return from the first close after one signal to the first after the next.
 * A close from before either would count a move nobody could have had.
 */
export function forwardReturn(
  series: readonly SeriesPoint[],
  fromDay: string,
  toDay: string,
): number | null {
  const start = closeFrom(series, fromDay);
  const end = closeFrom(series, toDay);
  return start && end && end.day > start.day ? end.value / start.value - 1 : null;
}

/**
 * A month's rank correlation between a factor's score and what its peers did
 * next, averaged over the peer groups by their size.
 */
function monthlyIc(
  scored: readonly { scores: FactorScores; next: number }[],
  factor: Factor,
): number | null {
  const groups = new Map<string, { z: number; next: number }[]>();
  for (const { scores, next } of scored) {
    const z = scores.z[factor];
    if (z === null) continue;
    groups.set(scores.group, [...(groups.get(scores.group) ?? []), { z, next }]);
  }
  let sum = 0;
  let n = 0;
  for (const rows of groups.values()) {
    if (rows.length < MIN_RANKED) continue;
    const ic = rankCorrelation(
      rows.map((r) => r.z),
      rows.map((r) => r.next),
    );
    if (ic === null) continue;
    sum += ic * rows.length;
    n += rows.length;
  }
  return n > 0 ? sum / n : null;
}

export interface InformationCoefficient {
  mean: number;
  t: number | null;
  months: number;
}

export function factorIcs(
  input: BacktestInput,
  snaps: readonly Snapshot[],
  days: readonly string[],
): Map<Factor, InformationCoefficient | null> {
  const after = (day: string) => days.find((d) => d > day);
  const monthly = new Map<Factor, number[]>(TESTABLE_FACTORS.map((f) => [f, []]));
  snaps.slice(0, -1).forEach((snap, i) => {
    const from = after(snap.day);
    const to = after((snaps[i + 1] as Snapshot).day);
    if (!from || !to) return;
    const scores = scoreFactors(snap.sources, new Set());
    const seen = new Set<number>();
    const scored = snap.sources.flatMap((s) => {
      const own = scores.get(s.listingId);
      const total = input.series.get(s.listingId)?.total;
      if (!own || !total || seen.has(s.securityId)) return [];
      seen.add(s.securityId);
      const next = forwardReturn(total, from, to);
      return next === null ? [] : [{ scores: own, next }];
    });
    for (const f of TESTABLE_FACTORS) {
      const ic = monthlyIc(scored, f);
      if (ic !== null) monthly.get(f)?.push(ic);
    }
  });
  return new Map(
    [...monthly].map(([f, ics]) => [
      f,
      ics.length > 0 ? { mean: mean(ics), t: tStat(ics), months: ics.length } : null,
    ]),
  );
}

export type Verdict = "helps" | "switch_off" | "too_short" | "no_comparison" | "untestable";

export interface FactorResult {
  factor: Factor;
  ic: InformationCoefficient | null;
  /** Sharpe with it minus Sharpe without it, averaged over the tiers. */
  contribution: number | null;
  /** In use today (`DISABLED_FACTORS`). */
  enabled: boolean;
  verdict: Verdict;
}

/** Both have to point the right way: the ranking it gives, and the portfolio it leads to. */
export function verdictOf(
  factor: Factor,
  ic: InformationCoefficient | null,
  contribution: number | null,
): Verdict {
  if (!TESTABLE_FACTORS.includes(factor)) return "untestable";
  if (!ic || ic.months < MIN_BACKTEST_MONTHS) return "too_short";
  if (contribution === null) return "no_comparison";
  return ic.mean > 0 && contribution > 0 ? "helps" : "switch_off";
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

export interface TierResult {
  tier: Tier;
  baseline: ReplayResult;
  quant: ReplayResult;
  /** Standard errors of the weekly difference, quant minus baseline. */
  t: number | null;
}

export interface BacktestResult {
  fromDay: string;
  toDay: string;
  /** Plans made, one a month. */
  months: number;
  /** Instruments with a price on the first and on the last signal day. */
  instruments: { first: number; last: number };
  tiers: TierResult[];
  factors: FactorResult[];
}

/** A property of the method, true of every result. */
export const CAVEATS: readonly string[] = [
  "Survivorship bias: the universe is today's hand-picked list. Funds that closed and companies that fell out of favour aren't in it, so both columns look better than they would have, and the satellites most of all.",
  "Short history: a few years hold one or two kinds of market. Within about 2 standard errors (t between -2 and 2), a difference can't be told from luck.",
  "The factor verdicts use the same months as the table above them. Switching factors off because of it makes the next table look better than the future will be.",
  "Quality, value and growth are left out: only the latest filings are stored, and using them in the past would be looking ahead. Nothing here says whether they help.",
  "Instrument data (costs, categories) is today's. Without stored rates for a month, the default long-term assumptions are used.",
  "Orders fill together at the next close all their instruments have, at a flat fee. Spreads and taxes aren't counted.",
];

/**
 * The whole test; null without a month in which the optimizer could run for
 * every tier asked. Both strategies start on the same day.
 */
export function runBacktest(
  input: BacktestInput,
  tiers: readonly Tier[],
  onProgress: (done: number, total: number) => void = () => {},
): BacktestResult | null {
  const days = tradingDays(input.series);
  const all = monthEnds(days).map((day) => snapshotAt(input, day));
  const quant = (disabled: ReadonlySet<Factor>): Strategy => ({ kind: "quant", disabled });
  const start = all.findIndex((snap) =>
    tiers.every(
      (tier) => choose(input, snap, tier, quant(DISABLED_FACTORS), new Map(), null).optimized,
    ),
  );
  if (start < 0) return null;
  const snaps = all.slice(start);
  const returns = returnsByDay(input.series);
  const tested = TESTABLE_FACTORS;
  const total = tiers.length * (2 + tested.length);
  let done = 0;
  const run = (tier: Tier, strategy: Strategy) => {
    const result = replay(input, tier, strategy, snaps, days, returns);
    done += 1;
    onProgress(done, total);
    return result;
  };

  const results: TierResult[] = [];
  const contributions = new Map<Factor, number[]>(tested.map((f) => [f, []]));
  for (const tier of tiers) {
    const baseline = run(tier, { kind: "baseline" });
    const base = run(tier, quant(DISABLED_FACTORS));
    if (!baseline || !base) return null;
    results.push({ tier, baseline, quant: base, t: differenceT(base.points, baseline.points) });
    for (const f of tested) {
      // What it adds to the others, whether or not it is in use today.
      const flipped = new Set(DISABLED_FACTORS);
      const wasOff = flipped.delete(f);
      if (!wasOff) flipped.add(f);
      const other = run(tier, quant(flipped));
      if (other?.sharpe == null || base.sharpe === null) continue;
      const gain = base.sharpe - other.sharpe;
      contributions.get(f)?.push(wasOff ? -gain : gain);
    }
  }
  const ics = factorIcs(input, snaps, days);
  const first = snaps[0] as Snapshot;
  return {
    fromDay: first.day,
    toDay: days.at(-1) as string,
    months: snaps.length,
    instruments: { first: first.sources.length, last: snaps.at(-1)?.sources.length ?? 0 },
    tiers: results,
    factors: FACTORS.map((factor) => {
      const ic = ics.get(factor) ?? null;
      const gains = contributions.get(factor) ?? [];
      const contribution = gains.length > 0 ? mean(gains) : null;
      return {
        factor,
        ic,
        contribution,
        enabled: !DISABLED_FACTORS.has(factor),
        verdict: verdictOf(factor, ic, contribution),
      };
    }),
  };
}
