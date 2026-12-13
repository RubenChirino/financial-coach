import type { SeriesPoint } from "../adjust";
import { addDays } from "../exchanges";
import { maxDrawdown } from "../stats";
import { type Matrix, matVec, zeros } from "./linalg";

/**
 * The risk model: how the candidates move together, and what a mix of them
 * would have been through. Pure.
 *
 * It works on weekly home-currency total returns. Weekly, because exchanges
 * in different time zones close at different hours and daily returns would
 * understate how much they move together. Only complete weeks that every
 * instrument has are used: prices are never carried over a gap.
 *
 * Everything here describes the past. A covariance from three years says
 * little about a kind of crisis those years didn't contain.
 */

const WEEKS_PER_YEAR = 52;
/** Weekly returns the covariance uses at most: three years. */
export const COVARIANCE_WEEKS = 156;
/** Weekly returns the drawdown of a mix uses at most: five years. */
export const DRAWDOWN_WEEKS = 260;
/** Without a year of common weeks there is no risk model. */
export const MIN_WEEKS = 52;
/** An instrument with less than this shortens the window for every other: it is left out. */
export const PREFERRED_WEEKS = 104;

/** The last value of each complete week, keyed by the week's Monday. */
export type WeeklyLevels = ReadonlyMap<string, number>;

/** The Monday of a day's week. */
export function weekOf(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((dow + 6) % 7));
}

/**
 * The last value of every week. The series' final week counts only when it
 * reaches Thursday: an older price would be compared with others' Friday.
 */
export function weeklyLevels(series: readonly SeriesPoint[]): WeeklyLevels {
  const out = new Map<string, number>();
  for (const p of series)
    if (p.value > 0 && Number.isFinite(p.value)) out.set(weekOf(p.day), p.value);
  const last = series[series.length - 1];
  if (last) {
    const monday = weekOf(last.day);
    if (last.day < addDays(monday, 3)) out.delete(monday);
  }
  return out;
}

/** Weeks every series has, oldest first, at most the last `max`. */
function commonWeeks(levels: readonly WeeklyLevels[], max: number): string[] {
  const [first, ...rest] = levels;
  if (!first) return [];
  return [...first.keys()]
    .filter((w) => rest.every((l) => l.has(w)))
    .sort()
    .slice(-max);
}

/** Weekly returns over the common weeks: one row per week, one column per series. */
export function weeklyReturns(levels: readonly WeeklyLevels[], maxWeeks: number): Matrix {
  const weeks = commonWeeks(levels, maxWeeks + 1);
  const rows: Matrix = [];
  for (let t = 1; t < weeks.length; t++) {
    const now = weeks[t] as string;
    const before = weeks[t - 1] as string;
    rows.push(levels.map((l) => (l.get(now) as number) / (l.get(before) as number) - 1));
  }
  return rows;
}

/**
 * The instruments a joint risk model can cover: the required ones, plus every
 * other with enough history not to shorten the window much. Null when the
 * required ones don't share a year of weeks.
 */
export function coverable(
  required: readonly number[],
  optional: readonly number[],
  weekly: ReadonlyMap<number, WeeklyLevels>,
): number[] | null {
  const base = required.map((id) => weekly.get(id));
  if (base.length === 0 || base.some((l) => l === undefined)) return null;
  const own = commonWeeks(base as WeeklyLevels[], COVARIANCE_WEEKS + 1);
  if (own.length - 1 < MIN_WEEKS) return null;
  const needed = Math.min(own.length, PREFERRED_WEEKS + 1);
  // An instrument whose prices stopped weeks ago would cut the latest weeks off for all.
  const recent = own.slice(-2);
  const ids = [...required];
  let weeks = own;
  for (const id of optional) {
    const levels = weekly.get(id);
    if (!levels || ids.includes(id)) continue;
    const common = weeks.filter((w) => levels.has(w));
    // Asked of the joint window: two that each miss a different week would lose both.
    if (!recent.some((w) => common.includes(w))) continue;
    if (common.length < needed || common.length - 1 < MIN_WEEKS) continue;
    weeks = common;
    ids.push(id);
  }
  return ids;
}

/** Below this the estimate is treated as noise-free, which it never is. */
const MIN_SHRINKAGE = 0.02;
/** A floor for a weekly variance (0.1% a year), so a flat series can't divide by zero. */
const MIN_VARIANCE = 0.001 ** 2 / WEEKS_PER_YEAR;

export interface Covariance {
  /** Annualized. */
  matrix: Matrix;
  /** Weight of the structured target, 0–1. */
  shrinkage: number;
  /** Weekly returns used. */
  observations: number;
}

/**
 * Covariance with Ledoit–Wolf shrinkage towards constant correlation
 * ("Honey, I Shrunk the Sample Covariance Matrix", 2003): every pair keeps
 * its volatilities, and its correlation is pulled towards the average one by
 * the amount that minimizes the expected error. With few weeks and many
 * instruments the plain sample covariance is mostly noise, which an optimizer
 * would happily bet on.
 */
export function shrunkCovariance(returns: readonly (readonly number[])[]): Covariance {
  const t = returns.length;
  const n = returns[0]?.length ?? 0;
  const means = new Array<number>(n).fill(0);
  for (const row of returns) for (let i = 0; i < n; i++) means[i]! += (row[i] as number) / t;
  const y = returns.map((row) => row.map((v, i) => v - (means[i] as number)));

  const s = zeros(n, n);
  for (const row of y)
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) s[i]![j]! += ((row[i] as number) * (row[j] as number)) / t;
  for (let i = 0; i < n; i++) s[i]![i] = Math.max(s[i]![i]!, MIN_VARIANCE);
  const sd = s.map((row, i) => Math.sqrt(row[i] as number));

  let rbar = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) if (i !== j) rbar += s[i]![j]! / (sd[i]! * sd[j]!);
  // A negative average would not be a valid constant correlation for many assets.
  rbar = n > 1 ? Math.max(0, rbar / (n * (n - 1))) : 0;
  const target = (i: number, j: number) => (i === j ? s[i]![i]! : rbar * sd[i]! * sd[j]!);

  let pi = 0;
  let rho = 0;
  let gamma = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const sij = s[i]![j]!;
      let pij = 0;
      let thetaI = 0;
      let thetaJ = 0;
      for (const row of y) {
        const a = row[i] as number;
        const b = row[j] as number;
        const dev = a * b - sij;
        pij += dev * dev;
        thetaI += (a * a - s[i]![i]!) * dev;
        thetaJ += (b * b - s[j]![j]!) * dev;
      }
      pi += pij / t;
      gamma += (target(i, j) - sij) ** 2;
      rho +=
        i === j
          ? pij / t
          : (rbar / 2) * ((sd[j]! / sd[i]!) * (thetaI / t) + (sd[i]! / sd[j]!) * (thetaJ / t));
    }
  }
  const raw = gamma > 0 ? (pi - rho) / gamma / t : 1;
  const shrinkage = Math.min(1, Math.max(MIN_SHRINKAGE, Number.isFinite(raw) ? raw : 1));
  const matrix = s.map((row, i) =>
    row.map((v, j) => (shrinkage * target(i, j) + (1 - shrinkage) * v) * WEEKS_PER_YEAR),
  );
  return { matrix, shrinkage, observations: t };
}

// ---------------------------------------------------------------------------
// A mix's risk
// ---------------------------------------------------------------------------

export interface MixRisk {
  /** Expected annual volatility from the covariance. */
  volatility: number;
  /** Average loss of the worst 5% of weeks (positive: 0.04 = −4%). */
  cvar95Week: number;
  /** Largest peak-to-trough fall of the mix over `drawdownWeeks` (positive). */
  maxDrawdown: number;
  /** Weeks behind the fall: five years at most, fewer when an instrument is younger. */
  drawdownWeeks: number;
  lines: { listingId: number; weight: number; riskShare: number }[];
}

/** Each line's share of the mix's variance; they sum to 1 (negative: it offsets the rest). */
export function riskShares(weights: readonly number[], cov: readonly number[][]): number[] {
  const marginal = matVec(cov, weights);
  const variance = weights.reduce((s, w, i) => s + w * (marginal[i] as number), 0);
  if (!(variance > 0)) return weights.map(() => 0);
  return weights.map((w, i) => (w * (marginal[i] as number)) / variance);
}

/** Average of the worst 5% of returns (at least one), as a positive loss; 0 without a loss. */
export function historicalCvar(returns: readonly number[], tail = 0.05): number {
  if (returns.length === 0) return 0;
  const worst = [...returns]
    .sort((a, b) => a - b)
    .slice(0, Math.max(1, Math.round(returns.length * tail)));
  return Math.max(0, -worst.reduce((s, r) => s + r, 0) / worst.length);
}

/**
 * The risk of a mix held at constant weights; whatever the weights leave is
 * cash, which earns nothing here. Null when a line isn't in the risk model.
 */
export function mixRisk(
  lines: readonly { listingId: number; weight: number }[],
  model: { ids: readonly number[]; cov: readonly number[][] },
  weekly: ReadonlyMap<number, WeeklyLevels>,
): MixRisk | null {
  const held = lines.filter((l) => l.weight > 0);
  if (held.length === 0) return null;
  const at = held.map((l) => model.ids.indexOf(l.listingId));
  const levels = held.map((l) => weekly.get(l.listingId));
  if (at.includes(-1) || levels.includes(undefined)) return null;
  const weights = held.map((l) => l.weight);
  const cov = at.map((i) => at.map((j) => (model.cov[i] as number[])[j] as number));
  const variance = matVec(cov, weights).reduce((s, v, i) => s + v * (weights[i] as number), 0);
  const mix = (maxWeeks: number) =>
    weeklyReturns(levels as WeeklyLevels[], maxWeeks).map((row) =>
      row.reduce((s, r, i) => s + r * (weights[i] as number), 0),
    );
  const long = mix(DRAWDOWN_WEEKS);
  let value = 1;
  const path: SeriesPoint[] = [{ day: "", value }];
  for (const r of long) {
    value *= 1 + r;
    path.push({ day: "", value });
  }
  const shares = riskShares(weights, cov);
  return {
    volatility: Math.sqrt(Math.max(0, variance)),
    cvar95Week: historicalCvar(long.slice(-COVARIANCE_WEEKS)),
    maxDrawdown: -(maxDrawdown(path) ?? 0),
    drawdownWeeks: long.length,
    lines: held.map((l, i) => ({ ...l, riskShare: shares[i] as number })),
  };
}
