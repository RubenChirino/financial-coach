import { mean, stdDev } from "@/lib/stats";
import type { SeriesPoint } from "./adjust";
import { addDays } from "./exchanges";

/**
 * Indicators over daily series. Pure.
 *
 * Callers pass home-currency series built from raw closes: a price-return
 * series (split-adjusted) for trend and chart-like numbers, and a
 * total-return series (splits and dividends) for returns, volatility, falls
 * and beta. The two are never mixed in one number. Comparisons between two
 * series use only the days both have (an inner join): prices are never
 * carried forward over a missing day.
 */

const TRADING_DAYS = 252;

export interface WindowReturns {
  m1: number | null;
  m3: number | null;
  m6: number | null;
  y1: number | null;
  ytd: number | null;
  /** Annualized. */
  y3: number | null;
  /** Annualized. */
  y5: number | null;
}

export interface SeriesStats {
  asOf: string;
  observations: number;
  /** Total return over each window. */
  returns: WindowReturns;
  /** Annualized volatility of daily total returns over 21, 63 and 252 sessions. */
  vol21: number | null;
  vol63: number | null;
  vol252: number | null;
  /** vol21 / vol252: above ~1.8 is a volatility spike. */
  volRatio: number | null;
  /** Largest peak-to-trough fall of the total-return series (−0.25 = −25%). */
  maxDrawdown: number | null;
  /** Price now vs the highest close of the last 52 weeks (≤ 0). */
  drawdown52w: number | null;
  sma50: number | null;
  sma200: number | null;
  /** Price vs its 200-session average (0.05 = 5% above). */
  sma200Gap: number | null;
  /** The last daily move in standard deviations of the year before it. */
  zLast: number | null;
}

/** Index of the last point on or before `day`, or -1. */
function indexOnOrBefore(series: readonly SeriesPoint[], day: string): number {
  let lo = 0;
  let hi = series.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((series[mid] as SeriesPoint).day <= day) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** The same calendar day `n` months earlier (clamped to the month's end). */
export function monthsBefore(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 - n, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Growth since `fromDay`, or null when the series doesn't reach back that far. */
function growthSince(series: readonly SeriesPoint[], fromDay: string): number | null {
  const first = series[0];
  const last = series[series.length - 1];
  if (!first || !last || first.day > fromDay) return null;
  const i = indexOnOrBefore(series, fromDay);
  const base = i >= 0 ? (series[i] as SeriesPoint).value : null;
  return base && base > 0 ? last.value / base : null;
}

export function windowReturns(series: readonly SeriesPoint[]): WindowReturns {
  const last = series[series.length - 1];
  const none = { m1: null, m3: null, m6: null, y1: null, ytd: null, y3: null, y5: null };
  if (!last) return none;
  const simple = (months: number) => {
    const g = growthSince(series, monthsBefore(last.day, months));
    return g === null ? null : g - 1;
  };
  const annualized = (years: number) => {
    const g = growthSince(series, monthsBefore(last.day, years * 12));
    return g === null ? null : g ** (1 / years) - 1;
  };
  const yearEnd = `${Number(last.day.slice(0, 4)) - 1}-12-31`;
  const ytdGrowth = growthSince(series, yearEnd);
  return {
    m1: simple(1),
    m3: simple(3),
    m6: simple(6),
    y1: simple(12),
    ytd: ytdGrowth === null ? null : ytdGrowth - 1,
    y3: annualized(3),
    y5: annualized(5),
  };
}

export function dailyReturns(series: readonly SeriesPoint[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < series.length; i++) {
    const prev = (series[i - 1] as SeriesPoint).value;
    if (prev > 0) out.push((series[i] as SeriesPoint).value / prev - 1);
  }
  return out;
}

/** Annualized volatility of the last `n` returns; null with fewer than 80% of them. */
export function volatility(returns: readonly number[], n: number): number | null {
  if (returns.length < Math.ceil(n * 0.8)) return null;
  return stdDev(returns.slice(-n)) * Math.sqrt(TRADING_DAYS);
}

export function maxDrawdown(series: readonly SeriesPoint[]): number | null {
  if (series.length < 2) return null;
  let peak = 0;
  let worst = 0;
  for (const p of series) {
    if (p.value > peak) peak = p.value;
    if (peak > 0) worst = Math.min(worst, p.value / peak - 1);
  }
  return worst;
}

function sma(series: readonly SeriesPoint[], n: number): number | null {
  if (series.length < n) return null;
  return mean(series.slice(-n).map((p) => p.value));
}

/** The last daily move against the `lookback` moves before it. */
export function zScoreOfLast(returns: readonly number[], lookback = TRADING_DAYS): number | null {
  if (returns.length < 60) return null;
  const last = returns[returns.length - 1] as number;
  const prior = returns.slice(Math.max(0, returns.length - 1 - lookback), -1);
  const sd = stdDev(prior);
  return sd > 0 ? (last - mean(prior)) / sd : null;
}

/** Closes needed in the last year before the fall from its high is reported. */
const MIN_HIGH_OBSERVATIONS = 21;

export function seriesStats(
  total: readonly SeriesPoint[],
  price: readonly SeriesPoint[],
): SeriesStats | null {
  const last = price[price.length - 1];
  if (!last || total.length === 0) return null;
  const totalReturns = dailyReturns(total);
  const priceReturns = dailyReturns(price);
  const vol21 = volatility(totalReturns, 21);
  const vol252 = volatility(totalReturns, TRADING_DAYS);
  const yearAgo = addDays(last.day, -365);
  let high = 0;
  let inYear = 0;
  for (let i = price.length - 1; i >= 0 && (price[i] as SeriesPoint).day >= yearAgo; i--) {
    high = Math.max(high, (price[i] as SeriesPoint).value);
    inYear += 1;
  }
  const sma200 = sma(price, 200);
  return {
    asOf: last.day,
    observations: price.length,
    returns: windowReturns(total),
    vol21,
    vol63: volatility(totalReturns, 63),
    vol252,
    volRatio: vol21 !== null && vol252 !== null && vol252 > 0 ? vol21 / vol252 : null,
    maxDrawdown: maxDrawdown(total),
    // A "1-year high" over a few typed prices would read as no fall at all.
    drawdown52w: high > 0 && inYear >= MIN_HIGH_OBSERVATIONS ? last.value / high - 1 : null,
    sma50: sma(price, 50),
    sma200,
    sma200Gap: sma200 !== null && sma200 > 0 ? last.value / sma200 - 1 : null,
    zLast: zScoreOfLast(priceReturns),
  };
}

/**
 * Daily returns of two series over the days both have, oldest first. A day
 * missing from either is skipped, so each return spans two common days.
 */
export function alignedReturns(
  a: readonly SeriesPoint[],
  b: readonly SeriesPoint[],
): { a: number[]; b: number[] } {
  const bByDay = new Map(b.map((p) => [p.day, p.value]));
  const pairs: [number, number][] = [];
  for (const p of a) {
    const other = bByDay.get(p.day);
    if (other !== undefined) pairs.push([p.value, other]);
  }
  const ra: number[] = [];
  const rb: number[] = [];
  for (let i = 1; i < pairs.length; i++) {
    const [pa, pb] = pairs[i - 1] as [number, number];
    const [ca, cb] = pairs[i] as [number, number];
    if (pa > 0 && pb > 0) {
      ra.push(ca / pa - 1);
      rb.push(cb / pb - 1);
    }
  }
  return { a: ra, b: rb };
}

/** Beta and correlation of `a` against `b`, over at most the last `maxObs` common returns. */
export function betaAndCorrelation(
  a: readonly SeriesPoint[],
  b: readonly SeriesPoint[],
  maxObs = 3 * TRADING_DAYS,
): { beta: number | null; correlation: number | null; observations: number } {
  const aligned = alignedReturns(a, b);
  const ra = aligned.a.slice(-maxObs);
  const rb = aligned.b.slice(-maxObs);
  const n = ra.length;
  if (n < 60) return { beta: null, correlation: null, observations: n };
  const ma = mean(ra);
  const mb = mean(rb);
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    const da = (ra[i] as number) - ma;
    const db = (rb[i] as number) - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  return {
    beta: vb > 0 ? cov / vb : null,
    correlation: va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null,
    observations: n,
  };
}
