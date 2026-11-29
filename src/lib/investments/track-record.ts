import type { SeriesPoint } from "./adjust";
import { BPS } from "./types";

/**
 * Track record: how the recommendations did after they were made. Pure.
 *
 * Everything here is out of sample: a plan starts earning on the trading day
 * after the analysis that made it, so no plan is judged on the history it
 * was chosen from. Three shadow portfolios share one method:
 *
 * - the baseline (the rules-only plan of each analysis), which is the tier's
 *   benchmark;
 * - the recommended plan (the model's refinement, or the baseline when no
 *   model ran);
 * - your holdings, as recorded in the ledger.
 *
 * Plans are held at their target weights every day (constant mix), cash
 * earns nothing, and returns are time-weighted, so new money doesn't count
 * as performance. Series are home-currency total returns.
 */

export interface PlanPeriod {
  /** Exchange-local day of the analysis; the plan earns from the next bar on. */
  fromDay: string;
  /** Weight per listing in bps; whatever is left is cash. */
  weights: ReadonlyMap<number, number>;
}

export interface TrackPoint {
  day: string;
  /** Growth of 1 since the start. */
  value: number;
}

export interface ShadowResult {
  startDay: string;
  endDay: string;
  /** Time-weighted return since the start, as a fraction. */
  twr: number;
  points: TrackPoint[];
}

type DayValues = ReadonlyMap<string, number>;

function byDay(series: readonly SeriesPoint[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of series) if (Number.isFinite(p.value) && p.value > 0) m.set(p.day, p.value);
  return m;
}

/** Every day any of the series has a value, from `fromDay` (inclusive) to `toDay`. */
function calendar(series: Iterable<DayValues>, fromDay: string, toDay: string): string[] {
  const days = new Set<string>();
  for (const s of series)
    for (const day of s.keys()) if (day >= fromDay && day <= toDay) days.add(day);
  return [...days].sort();
}

/**
 * One day's return per listing, from its last known value before `day` to
 * its value on `day`. A listing without a bar that day returns 0 (its
 * price is carried); one with no earlier value returns 0 too.
 */
class Returns {
  private readonly last = new Map<number, number>();
  constructor(private readonly series: ReadonlyMap<number, DayValues>) {}

  /** Seeds the carried values with the last value on or before `day`. */
  seed(day: string): void {
    for (const [id, s] of this.series) {
      let best: string | null = null;
      for (const d of s.keys()) if (d <= day && (best === null || d > best)) best = d;
      if (best !== null) this.last.set(id, s.get(best) as number);
    }
  }

  step(day: string): Map<number, number> {
    const out = new Map<number, number>();
    for (const [id, s] of this.series) {
      const v = s.get(day);
      if (v === undefined) continue;
      const prev = this.last.get(id);
      if (prev !== undefined) out.set(id, v / prev - 1);
      this.last.set(id, v);
    }
    return out;
  }
}

/**
 * The value of a sequence of plans held at their weights, rebalanced daily.
 * Null when there is no plan or no trading day after the first one.
 */
export function shadowPortfolio(
  periods: readonly PlanPeriod[],
  series: ReadonlyMap<number, readonly SeriesPoint[]>,
  today: string,
): ShadowResult | null {
  const plans = [...periods].sort((a, b) => a.fromDay.localeCompare(b.fromDay));
  const first = plans[0];
  if (!first) return null;
  const used = new Set<number>();
  for (const p of plans) for (const id of p.weights.keys()) used.add(id);
  const values = new Map<number, DayValues>();
  for (const id of used) {
    const s = series.get(id);
    if (s) values.set(id, byDay(s));
  }
  const days = calendar(values.values(), first.fromDay, today).filter((d) => d > first.fromDay);
  if (days.length === 0) return null;
  const returns = new Returns(values);
  returns.seed(first.fromDay);
  let plan = 0;
  let value = 1;
  const points: TrackPoint[] = [{ day: first.fromDay, value: 1 }];
  for (const day of days) {
    // The plan in force today is the latest one made before today.
    while (plan + 1 < plans.length && (plans[plan + 1] as PlanPeriod).fromDay < day) plan += 1;
    const weights = (plans[plan] as PlanPeriod).weights;
    const r = returns.step(day);
    let dayReturn = 0;
    for (const [id, bps] of weights) dayReturn += (bps / BPS) * (r.get(id) ?? 0);
    value *= 1 + dayReturn;
    points.push({ day, value });
  }
  return {
    startDay: first.fromDay,
    endDay: (points.at(-1) as TrackPoint).day,
    twr: value - 1,
    points,
  };
}

/** A buy (positive) or a sell (negative) at its home-currency value. */
export interface HoldingFlow {
  day: string;
  listingId: number;
  /** Home-currency cents put in (buy, transfer in) or taken out (sell, transfer out). */
  cents: number;
  /** Units after this flow; 0 closes the position. */
  unitsAfter: number;
}

/**
 * Time-weighted return of the recorded holdings. Each position's value grows
 * with its total-return series and changes by its flows at the end of the
 * day; the day's return weights each position by its value at the start of
 * the day, so contributions and withdrawals don't count as performance.
 * Dividends are in the total-return series, so dividend transactions are not
 * flows here.
 */
export function holdingsTwr(
  flows: readonly HoldingFlow[],
  series: ReadonlyMap<number, readonly SeriesPoint[]>,
  today: string,
): ShadowResult | null {
  const sorted = [...flows].sort((a, b) => a.day.localeCompare(b.day));
  const first = sorted[0];
  if (!first) return null;
  const values = new Map<number, DayValues>();
  for (const f of sorted) {
    if (values.has(f.listingId)) continue;
    const s = series.get(f.listingId);
    if (s) values.set(f.listingId, byDay(s));
  }
  const flowDays = new Set(sorted.map((f) => f.day));
  const days = [...new Set([...calendar(values.values(), first.day, today), ...flowDays])].sort();
  const returns = new Returns(values);
  const held = new Map<number, number>();
  let growth = 1;
  let next = 0;
  let started = false;
  const points: TrackPoint[] = [];
  for (const day of days) {
    // Growth over the day, on the positions held at its start.
    const r = returns.step(day);
    let start = 0;
    let end = 0;
    for (const [id, v] of held) {
      const after = v * (1 + (r.get(id) ?? 0));
      start += v;
      end += after;
      held.set(id, after);
    }
    if (start > 0) growth *= end / start;
    // Then the day's flows.
    while (next < sorted.length && (sorted[next] as HoldingFlow).day === day) {
      const f = sorted[next] as HoldingFlow;
      next += 1;
      if (f.unitsAfter <= 0) {
        held.delete(f.listingId);
        continue;
      }
      held.set(f.listingId, Math.max(0, (held.get(f.listingId) ?? 0) + f.cents));
    }
    if (!started && held.size > 0) started = true;
    if (started) points.push({ day, value: growth });
  }
  const last = points.at(-1);
  if (!last || points.length < 2) return null;
  return { startDay: (points[0] as TrackPoint).day, endDay: last.day, twr: last.value - 1, points };
}

/** The value of a series on `day`, or on the last day before it. */
export function valueOnOrBefore(series: readonly SeriesPoint[], day: string): number | null {
  let best: SeriesPoint | null = null;
  for (const p of series) {
    if (p.day > day) break;
    best = p;
  }
  return best && best.value > 0 ? best.value : null;
}

/** Total return of a series from `fromDay` to its last point; null without both ends. */
export function returnSince(series: readonly SeriesPoint[], fromDay: string): number | null {
  const start = valueOnOrBefore(series, fromDay);
  const end = series.at(-1);
  if (start === null || !end || end.day <= fromDay) return null;
  return end.value / start - 1;
}

/** Fewer points for a sparkline: every nth point plus the last. */
export function thinPoints(points: readonly TrackPoint[], max = 60): TrackPoint[] {
  if (points.length <= max) return [...points];
  const step = Math.ceil(points.length / max);
  const out = points.filter((_, i) => i % step === 0);
  const last = points.at(-1) as TrackPoint;
  if (out.at(-1) !== last) out.push(last);
  return out;
}
