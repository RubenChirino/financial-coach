import { mean, median, stdDev } from "@/lib/stats";
import type { SeriesPoint } from "./adjust";
import {
  BIG_MOVE_Z,
  type ExitTrigger,
  SMA_ABOVE_BEFORE,
  SMA_CONFIRM,
  type Trigger,
  VOL_SPIKE_RATIO,
} from "./review/triggers";
import { dailyReturns } from "./stats";

/**
 * Base rates: what followed the earlier times a trigger fired on the same
 * series. Pure and client-safe.
 *
 * Past events are found by replaying the trigger over the whole history
 * (five years of daily bars), then the total return 3, 6 and 12 months
 * (63, 126 and 252 sessions) after each one is measured. Events closer than
 * a month to the previous one are the same episode and count once. A trigger
 * that has no history to replay (headlines) has no base rate.
 *
 * The samples are small, so the count always travels with the medians: four
 * events say much less than forty, and the UI and the prompt show both.
 */

export const HORIZONS = { m3: 63, m6: 126, m12: 252 } as const;
/** Events closer than this many sessions to the previous one belong to the same episode. */
const MIN_GAP_SESSIONS = 21;
/** A fall re-arms once the series recovers to within half of the threshold. */
const REARM_SHARE = 0.5;
/** A volatility spike re-arms below this ratio. */
const VOL_REARM = 1.5;

export interface BaseRate {
  trigger: ExitTrigger;
  /** Past events with at least the 3-month window after them. */
  events: number;
  /** Median total return after each horizon; null when no event has that window. */
  m3: number | null;
  m6: number | null;
  m12: number | null;
  /** Events with a full 12-month window, and how many of them ended higher. */
  events12: number;
  up12: number;
}

function rollingMeans(values: readonly number[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i] as number;
    if (i >= n) sum -= values[i - n] as number;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Keeps the first event of each episode. */
function spaced(indices: readonly number[]): number[] {
  const out: number[] = [];
  for (const i of indices) {
    const prev = out[out.length - 1];
    if (prev === undefined || i - prev >= MIN_GAP_SESSIONS) out.push(i);
  }
  return out;
}

/** Days a fall from the running peak first reached `threshold` (0.15 = 15%). */
export function fallEvents(total: readonly SeriesPoint[], threshold: number): number[] {
  const out: number[] = [];
  let peak = 0;
  let armed = true;
  for (let i = 0; i < total.length; i++) {
    const v = (total[i] as SeriesPoint).value;
    if (v > peak) peak = v;
    if (peak <= 0) continue;
    const dd = v / peak - 1;
    if (armed && dd <= -threshold) {
      out.push(i);
      armed = false;
    } else if (!armed && dd > -threshold * REARM_SHARE) {
      armed = true;
    }
  }
  return out;
}

/** Days a break below the 200-day average was confirmed. */
export function smaBreakEvents(price: readonly SeriesPoint[]): number[] {
  const values = price.map((p) => p.value);
  const sma = rollingMeans(values, 200);
  const out: number[] = [];
  let above = 0;
  let below = 0;
  for (let i = 0; i < values.length; i++) {
    const s = sma[i];
    if (s === null || s === undefined) continue;
    if ((values[i] as number) >= s) {
      if (below > 0) above = 0;
      below = 0;
      above += 1;
      continue;
    }
    below += 1;
    if (below === SMA_CONFIRM && above >= SMA_ABOVE_BEFORE) out.push(i);
    if (below >= SMA_CONFIRM) above = 0;
  }
  return out;
}

/** Days a death cross (50-day under 200-day average) was confirmed. */
export function crossEvents(price: readonly SeriesPoint[]): number[] {
  const values = price.map((p) => p.value);
  const fast = rollingMeans(values, 50);
  const slow = rollingMeans(values, 200);
  const out: number[] = [];
  let under = 0;
  let wasOver = false;
  for (let i = 0; i < values.length; i++) {
    const f = fast[i];
    const s = slow[i];
    if (f === null || s === null || f === undefined || s === undefined) continue;
    if (f >= s) {
      wasOver = true;
      under = 0;
      continue;
    }
    under += 1;
    if (under === SMA_CONFIRM && wasOver) {
      out.push(i);
      wasOver = false;
    }
  }
  return out;
}

/** Days the 21-day volatility first reached 1.8× the 252-day level. */
export function volEvents(total: readonly SeriesPoint[]): number[] {
  const r = dailyReturns(total);
  const out: number[] = [];
  let armed = true;
  for (let i = 252; i < r.length; i++) {
    const v21 = stdDev(r.slice(i - 20, i + 1));
    const v252 = stdDev(r.slice(i - 251, i + 1));
    if (!(v252 > 0)) continue;
    const ratio = v21 / v252;
    if (armed && ratio >= VOL_SPIKE_RATIO) {
      // r[i] is the move into total[i + 1].
      out.push(i + 1);
      armed = false;
    } else if (!armed && ratio < VOL_REARM) {
      armed = true;
    }
  }
  return out;
}

/** Days with a one-day fall of at least 3σ of the year before it. */
export function bigMoveEvents(price: readonly SeriesPoint[]): number[] {
  const r = dailyReturns(price);
  const out: number[] = [];
  for (let i = 60; i < r.length; i++) {
    const prior = r.slice(Math.max(0, i - 252), i);
    const sd = stdDev(prior);
    if (!(sd > 0)) continue;
    if (((r[i] as number) - mean(prior)) / sd <= -BIG_MOVE_Z) out.push(i + 1);
  }
  return out;
}

/** Indices (into `series`) of past events of `trigger`, earliest first. */
export function pastEvents(
  trigger: Pick<Trigger, "code" | "threshold">,
  price: readonly SeriesPoint[],
  total: readonly SeriesPoint[],
): { series: readonly SeriesPoint[]; indices: number[] } | null {
  switch (trigger.code) {
    case "dd_entry":
    case "dd_peak":
      // A fall from entry has no history of its own: past falls of the same size stand in.
      return { series: total, indices: spaced(fallEvents(total, Math.abs(trigger.threshold))) };
    case "sma200_break":
      return { series: price, indices: spaced(smaBreakEvents(price)) };
    case "death_cross":
      return { series: price, indices: spaced(crossEvents(price)) };
    case "vol_spike":
      return { series: total, indices: spaced(volEvents(total)) };
    case "big_move":
      return { series: price, indices: spaced(bigMoveEvents(price)) };
    default:
      return null;
  }
}

/**
 * The base rate of `trigger` on this holding's history, or null when the
 * trigger has no history to replay. Events from the current episode (on or
 * after `trigger.since`, or too recent to have a 3-month window) are left out.
 */
export function baseRate(
  trigger: Trigger,
  price: readonly SeriesPoint[],
  total: readonly SeriesPoint[],
): BaseRate | null {
  if (trigger.code === "news_risk" || trigger.code === "take_profit") return null;
  if (trigger.code === "stale" || trigger.code === "split_suspect") return null;
  const found = pastEvents(trigger, price, total);
  if (!found) return null;
  const totalIndex = new Map(total.map((p, i) => [p.day, i]));
  const forward = { m3: [] as number[], m6: [] as number[], m12: [] as number[] };
  let up12 = 0;
  for (const i of found.indices) {
    const day = (found.series[i] as SeriesPoint).day;
    if (trigger.since && day >= trigger.since) continue;
    const t = totalIndex.get(day);
    if (t === undefined) continue;
    const start = (total[t] as SeriesPoint).value;
    if (!(start > 0)) continue;
    for (const [key, h] of Object.entries(HORIZONS) as [keyof typeof HORIZONS, number][]) {
      const end = total[t + h];
      if (end) forward[key].push(end.value / start - 1);
    }
    const end12 = total[t + HORIZONS.m12];
    if (end12 && end12.value > start) up12 += 1;
  }
  const med = (xs: number[]) => (xs.length > 0 ? median(xs) : null);
  return {
    trigger: trigger.code as ExitTrigger,
    events: forward.m3.length,
    m3: med(forward.m3),
    m6: med(forward.m6),
    m12: med(forward.m12),
    events12: forward.m12.length,
    up12,
  };
}
