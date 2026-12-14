import type { SeriesPoint } from "../adjust";
import { monthsBefore } from "../stats";
import { MIN_PEERS } from "./factors";
import { clamp, median } from "./opinions";
import { isRecord } from "./stored-json";

/**
 * How much the model's opinions have been worth so far. Pure.
 *
 * Every run stores what its research concluded about each instrument. Once
 * three and six months have passed, a positive view was right if the
 * instrument beat the median of its peers over them: by chance, half do. The
 * share that did becomes a factor between 0 and 1 on the weight the optimizer
 * gives the model (`AI_CALIBRATION` in `quant.ts`). It can only lower it:
 * a good record keeps today's weight, a record no better than chance takes
 * all of it away.
 *
 * Views on the same instrument a day apart are nearly one view, so an
 * instrument counts again only after its last window has closed. And a few
 * lucky or unlucky months prove nothing, so until there are enough closed
 * views over long enough, the factor stays at 1 (today's weight), and after
 * that the hit rate is pulled towards the one that weight assumes.
 */

export const HORIZON_MONTHS = [3, 6] as const;
export type HorizonMonths = (typeof HORIZON_MONTHS)[number];

/** Closed views a horizon needs before it counts. */
export const MIN_VIEWS = 30;
/** And days between the first and the last of them: one good month isn't a record. */
export const MIN_SPAN_DAYS = 180;
/** The hit rate today's weight assumes; at this or better the model keeps it whole. */
export const EXPECTED_HIT_RATE = 0.55;
/** How many views that assumption counts as. */
const PRIOR_VIEWS = 30;
const CHANCE = 0.5;
/** A price this many days older than the day asked for doesn't stand for it. */
const MAX_GAP_DAYS = 10;
const DAY_MS = 86_400_000;

/** One run's views by listing: −2 to +2 each. */
export interface PastViews {
  /** Day of the run, YYYY-MM-DD. */
  day: string;
  views: ReadonlyMap<number, number>;
}

export interface HorizonRecord {
  months: HorizonMonths;
  /** Positive views whose window has closed. */
  views: number;
  /** Of those, the ones that beat their peers' median. */
  hits: number;
  /** Days of the first and last of them; null without any. */
  fromDay: string | null;
  toDay: string | null;
  /** Null until there is enough to judge. */
  factor: number | null;
}

export interface Calibration {
  /** 0–1: what the model's views keep of their weight. */
  factor: number;
  /** False while the factor is only the starting assumption. */
  measured: boolean;
  horizons: HorizonRecord[];
}

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY_MS;

/** The last point on or before `day`, when it is recent enough to stand for it. */
function pointAt(series: readonly SeriesPoint[], day: string): SeriesPoint | null {
  let lo = 0;
  let hi = series.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((series[mid] as SeriesPoint).day <= day) lo = mid + 1;
    else hi = mid;
  }
  const p = series[lo - 1];
  return p && p.value > 0 && daysBetween(p.day, day) <= MAX_GAP_DAYS ? p : null;
}

/** Total return between two days; null when the series doesn't cover both. */
export function returnBetween(
  series: readonly SeriesPoint[] | undefined,
  fromDay: string,
  toDay: string,
): number | null {
  if (!series) return null;
  const start = pointAt(series, fromDay);
  const end = pointAt(series, toDay);
  return start && end && end.day > start.day ? end.value / start.value - 1 : null;
}

/** The factor a record earns: 0 at chance or worse, 1 at the rate today's weight assumes. */
export function factorOf(hits: number, views: number): number {
  const rate = (hits + EXPECTED_HIT_RATE * PRIOR_VIEWS) / (views + PRIOR_VIEWS);
  return clamp((rate - CHANCE) / (EXPECTED_HIT_RATE - CHANCE), 0, 1);
}

export interface CalibrationInput {
  runs: readonly PastViews[];
  /** Home-currency total returns by listing. */
  series: ReadonlyMap<number, readonly SeriesPoint[]>;
  /** The group each listing is compared with, and the security it is a listing of. */
  peers: ReadonlyMap<number, { group: string; securityId: number }>;
  today: string;
}

/**
 * Return per security over a window: its listings move together and would count twice.
 */
function windowReturns(
  { series, peers }: CalibrationInput,
  fromDay: string,
  toDay: string,
): Map<number, { group: string; value: number }> {
  const out = new Map<number, { group: string; value: number }>();
  for (const [id, p] of peers) {
    if (out.has(p.securityId)) continue;
    const value = returnBetween(series.get(id), fromDay, toDay);
    if (value !== null) out.set(p.securityId, { group: p.group, value });
  }
  return out;
}

/** Whether a security beat its peers' median; null without enough peers to say. */
function beatPeers(
  securityId: number,
  returns: ReadonlyMap<number, { group: string; value: number }>,
): boolean | null {
  const own = returns.get(securityId);
  if (!own) return null;
  const others = [...returns].flatMap(([other, r]) =>
    other !== securityId && r.group === own.group ? [r.value] : [],
  );
  return others.length < MIN_PEERS ? null : own.value > median(others);
}

function measure(months: HorizonMonths, input: CalibrationInput): HorizonRecord {
  /** Per security, the day its last counted window closes. */
  const busyUntil = new Map<number, string>();
  const days: string[] = [];
  let hits = 0;
  for (const run of [...input.runs].sort((a, b) => a.day.localeCompare(b.day))) {
    const end = monthsBefore(run.day, -months);
    if (end > input.today) break;
    const returns = windowReturns(input, run.day, end);
    const liked = new Set(
      [...run.views].flatMap(([id, view]) =>
        view > 0 ? (input.peers.get(id)?.securityId ?? []) : [],
      ),
    );
    for (const id of liked) {
      if (run.day < (busyUntil.get(id) ?? "")) continue;
      const beat = beatPeers(id, returns);
      if (beat === null) continue;
      busyUntil.set(id, end);
      days.push(run.day);
      if (beat) hits += 1;
    }
  }
  const [fromDay, toDay] = [days[0] ?? null, days.at(-1) ?? null];
  const enough =
    days.length >= MIN_VIEWS &&
    fromDay !== null &&
    toDay !== null &&
    daysBetween(fromDay, toDay) >= MIN_SPAN_DAYS;
  const factor = enough ? factorOf(hits, days.length) : null;
  return { months, views: days.length, hits, fromDay, toDay, factor };
}

/** The weight the model's views have earned: the average of the horizons that can be judged. */
export function calibrate(input: CalibrationInput): Calibration {
  const horizons = HORIZON_MONTHS.map((m) => measure(m, input));
  const judged = horizons.flatMap((h) => (h.factor === null ? [] : [h.factor]));
  return {
    factor: judged.length > 0 ? judged.reduce((s, f) => s + f, 0) / judged.length : 1,
    measured: judged.length > 0,
    horizons,
  };
}

const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/** A stored calibration, read defensively; null when there is none. */
export function parseCalibration(raw: unknown): Calibration | null {
  if (!isRecord(raw) || typeof raw.factor !== "number" || !Number.isFinite(raw.factor)) return null;
  const horizons = (Array.isArray(raw.horizons) ? raw.horizons : []).flatMap(
    (h): HorizonRecord[] => {
      if (!isRecord(h)) return [];
      const months = HORIZON_MONTHS.find((m) => m === h.months);
      const views = count(h.views);
      const hits = count(h.hits);
      if (!months || views === null || hits === null || hits > views) return [];
      const factor =
        typeof h.factor === "number" && Number.isFinite(h.factor) ? clamp(h.factor, 0, 1) : null;
      return [{ months, views, hits, fromDay: day(h.fromDay), toDay: day(h.toDay), factor }];
    },
  );
  return { factor: clamp(raw.factor, 0, 1), measured: raw.measured === true, horizons };
}

/** Views by symbol from a run's stored research. */
export function parseViews(raw: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!isRecord(raw)) return out;
  for (const [symbol, o] of Object.entries(raw)) {
    if (!isRecord(o) || typeof o.view !== "number" || !Number.isFinite(o.view)) continue;
    if (typeof o.confidence !== "number" || !(o.confidence > 0)) continue;
    out.set(symbol, o.view);
  }
  return out;
}
