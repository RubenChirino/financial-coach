import { mean, stdDev } from "@/lib/stats";
import type { SeriesPoint } from "../adjust";
import { dailyReturns, volatility } from "../stats";
import { BPS, type Sleeve, type Tier, type Vehicle } from "../types";

/**
 * Risk triggers for what the user holds. Pure and client-safe: callers load
 * the series, prices and headlines, and this module only measures.
 *
 * Every trigger is a state that stays on while its condition holds, so an
 * alert can be resolved when nothing fires any more:
 *  - dd_entry, dd_peak, vol_spike: measured on the latest values;
 *  - sma200_break, death_cross: on from a confirmed break until the price
 *    (or the 50-day average) is back above;
 *  - big_move, news_risk: events that stay on for a short window.
 *
 * What fires depends on the holding's sleeve (decision D5). Core holdings
 * (core equity, fixed income, cash) get no exit signals: a fall is reported
 * in context instead, with what the plan says to do. Satellites, real assets
 * and foreign cash keep the exit triggers.
 *
 * Series are in the home currency, as the stats are: the price-return
 * series (splits only) for trend and one-day moves, the total-return series
 * (splits and dividends) for falls and volatility.
 */

export const EXIT_TRIGGERS = [
  "dd_entry",
  "dd_peak",
  "sma200_break",
  "death_cross",
  "vol_spike",
  "big_move",
  "news_risk",
] as const;
export type ExitTrigger = (typeof EXIT_TRIGGERS)[number];

export type TriggerCode = ExitTrigger | "take_profit" | "stale" | "split_suspect";

export interface Trigger {
  code: TriggerCode;
  /** What was measured: −0.14 for a 14% fall, 2.1 for a volatility ratio, 3 headlines. */
  value: number;
  /** The level it crossed, in the same unit. */
  threshold: number;
  /** Exchange day the condition started, when it has one (dedupe and display). */
  since: string | null;
}

/** Fall from the average entry price (value vs cost basis), per tier. */
export const DD_ENTRY: Readonly<Record<Tier, number>> = {
  conservative: 0.08,
  moderate: 0.12,
  aggressive: 0.2,
};

/** Fall from the highest close since the first buy, per tier. */
export const DD_PEAK: Readonly<Record<Tier, number>> = {
  conservative: 0.1,
  moderate: 0.15,
  aggressive: 0.25,
};

/** 21-day volatility at this multiple of the 252-day level. */
export const VOL_SPIKE_RATIO = 1.8;
/** A one-day fall of this many standard deviations of the year before it. */
export const BIG_MOVE_Z = 3;
/** A big move stays on this many sessions after the bar that confirmed it. */
export const BIG_MOVE_SESSIONS = 10;
/** Closes below the 200-day average that confirm a break… */
export const SMA_CONFIRM = 2;
/** …after at least this many sessions above it. */
export const SMA_ABOVE_BEFORE = 20;
/** A death cross older than this is a trend, not a signal. */
export const CROSS_SESSIONS = 60;
/** Risk headlines within 24 hours of each other… */
export const NEWS_RISK_MIN = 2;
const NEWS_PAIR_MS = 24 * 3_600_000;
/** …the latest of them in the last three days. */
const NEWS_FRESH_MS = 72 * 3_600_000;
/** A satellite past this multiple of its cap is worth trimming. */
export const TAKE_PROFIT_CAP_MULTIPLE = 1.5;
/** One-day ratios that look like a split the price feed hasn't recorded. */
const SPLIT_RATIOS = [2, 3, 4, 5, 8, 10, 20, 25, 50];
const SPLIT_TOLERANCE = 0.03;
/** Splits are looked for in this many recent sessions. */
const SPLIT_SESSIONS = 15;
const DAY_MS = 86_400_000;

export type Policy = "exit" | "context";

/** D5: exit signals for satellites, real assets and foreign cash; context for the core. */
export function policyFor(sleeve: Sleeve, vehicle: Vehicle): Policy {
  if (vehicle === "fx_cash") return "exit";
  return sleeve === "satellite" || sleeve === "real_assets" ? "exit" : "context";
}

export interface SignalHeadline {
  id: number;
  title: string;
  publishedAt: number;
}

export interface HoldingSignals {
  securityId: number;
  listingId: number;
  sleeve: Sleeve;
  vehicle: Vehicle;
  tier: Tier;
  /** Value vs cost basis, home currency (−0.12 = 12% down); null while unpriced. */
  unrealizedPct: number | null;
  firstBoughtAt: number;
  /** Share of the invested value, in bps; null while unpriced. */
  weightBps: number | null;
  /** The tier's cap for this holding, in bps; null when it has none. */
  capBps: number | null;
  price: readonly SeriesPoint[];
  total: readonly SeriesPoint[];
  /** Headlines fetched for this security (company feeds only). */
  headlines: readonly SignalHeadline[];
  /** Day of the newest price (quote or close); null with none at all. */
  lastPriceDay: string | null;
}

export type Severity = "none" | "mild" | "severe";

export interface HoldingEvaluation {
  securityId: number;
  listingId: number;
  policy: Policy;
  /** Exit signals (exit policy only). */
  exit: Trigger[];
  /** Falls reported in context (core holdings only). */
  context: Trigger[];
  /** take_profit (info). */
  info: Trigger[];
  /** stale and split_suspect: the numbers above can't be trusted until fixed. */
  data: Trigger[];
  severity: Severity;
  /** Days of one-day spikes the next bar took back: treated as bad ticks, never alerted. */
  badTicks: string[];
}

// ---------------------------------------------------------------------------
// Single measurements
// ---------------------------------------------------------------------------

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

export function ddFromEntry(unrealizedPct: number | null, tier: Tier): Trigger | null {
  if (unrealizedPct === null || unrealizedPct > -DD_ENTRY[tier]) return null;
  return { code: "dd_entry", value: unrealizedPct, threshold: -DD_ENTRY[tier], since: null };
}

/** Fall from the highest total-return close since `fromDay`. */
export function ddFromPeak(
  total: readonly SeriesPoint[],
  fromDay: string,
  tier: Tier,
): Trigger | null {
  let peak = 0;
  let peakDay: string | null = null;
  let points = 0;
  for (const p of total) {
    if (p.day < fromDay) continue;
    points += 1;
    if (p.value > peak) {
      peak = p.value;
      peakDay = p.day;
    }
  }
  const last = total[total.length - 1];
  if (!last || points < 5 || peak <= 0) return null;
  const dd = last.value / peak - 1;
  if (dd > -DD_PEAK[tier]) return null;
  return { code: "dd_peak", value: dd, threshold: -DD_PEAK[tier], since: peakDay };
}

/** On from a confirmed break below the 200-day average until a close back above it. */
export function sma200Break(price: readonly SeriesPoint[]): Trigger | null {
  const values = price.map((p) => p.value);
  const sma = rollingMeans(values, 200);
  const n = values.length;
  let below = 0;
  for (let i = n - 1; i >= 0; i--) {
    const s = sma[i];
    if (s === null || s === undefined || (values[i] as number) >= s) break;
    below += 1;
  }
  if (below < SMA_CONFIRM) return null;
  let above = 0;
  for (let i = n - 1 - below; i >= 0; i--) {
    const s = sma[i];
    if (s === null || s === undefined || (values[i] as number) < s) break;
    above += 1;
  }
  if (above < SMA_ABOVE_BEFORE) return null;
  const lastSma = sma[n - 1] as number;
  return {
    code: "sma200_break",
    value: (values[n - 1] as number) / lastSma - 1,
    threshold: 0,
    since: (price[n - below] as SeriesPoint).day,
  };
}

/** The 50-day average crossed below the 200-day one, held for two sessions, recently. */
export function deathCross(price: readonly SeriesPoint[]): Trigger | null {
  const values = price.map((p) => p.value);
  const fast = rollingMeans(values, 50);
  const slow = rollingMeans(values, 200);
  const n = values.length;
  let under = 0;
  for (let i = n - 1; i >= 0; i--) {
    const f = fast[i];
    const s = slow[i];
    if (f === null || s === null || f === undefined || s === undefined || f >= s) break;
    under += 1;
  }
  if (under < SMA_CONFIRM || under > CROSS_SESSIONS) return null;
  // The session before the run must have had the fast average on or above the slow one.
  const before = n - 1 - under;
  const f0 = fast[before];
  const s0 = slow[before];
  if (f0 === null || s0 === null || f0 === undefined || s0 === undefined) return null;
  const f = fast[n - 1] as number;
  const s = slow[n - 1] as number;
  return {
    code: "death_cross",
    value: f / s - 1,
    threshold: 0,
    since: price[before + 1]?.day ?? null,
  };
}

export function volSpike(total: readonly SeriesPoint[]): Trigger | null {
  const returns = dailyReturns(total);
  const v21 = volatility(returns, 21);
  const v252 = volatility(returns, 252);
  if (v21 === null || v252 === null || v252 <= 0) return null;
  const ratio = v21 / v252;
  if (ratio < VOL_SPIKE_RATIO) return null;
  return { code: "vol_spike", value: ratio, threshold: VOL_SPIKE_RATIO, since: null };
}

/** True when a one-day growth factor looks like an unrecorded split (or reverse split). */
export function splitLike(growth: number): boolean {
  if (!(growth > 0)) return false;
  return SPLIT_RATIOS.some(
    (k) =>
      Math.abs(growth * k - 1) <= SPLIT_TOLERANCE || Math.abs(growth / k - 1) <= SPLIT_TOLERANCE,
  );
}

export interface MoveScan {
  bigMove: Trigger | null;
  splitSuspect: Trigger | null;
  badTicks: string[];
}

/**
 * One-day moves in the last sessions of the price-return series:
 *  - a jump whose size matches a split ratio is an unrecorded split, not a move;
 *  - a fall of at least 3σ counts once the next bar keeps at least half of it.
 *    The history refresh re-fetches the last few days with each new bar, so a
 *    confirming bar also means the fall survived a re-fetch;
 *  - a spike the next bar takes back (80% or more) is a bad tick and ignored.
 */
export function scanMoves(price: readonly SeriesPoint[]): MoveScan {
  const out: MoveScan = { bigMove: null, splitSuspect: null, badTicks: [] };
  const n = price.length;
  if (n < 3) return out;
  const growth = (i: number) => {
    const prev = (price[i - 1] as SeriesPoint).value;
    return prev > 0 ? (price[i] as SeriesPoint).value / prev : 1;
  };
  for (let i = Math.max(1, n - SPLIT_SESSIONS); i < n; i++) {
    const g = growth(i);
    if (splitLike(g)) {
      out.splitSuspect = {
        code: "split_suspect",
        value: g - 1,
        threshold: 0,
        since: (price[i] as SeriesPoint).day,
      };
    }
  }
  if (out.splitSuspect) return out;

  // i = the day of the move; i + 1 = the bar that confirms or takes it back.
  for (let i = n - 2; i >= Math.max(61, n - 1 - BIG_MOVE_SESSIONS); i--) {
    const move = growth(i) - 1;
    const prior: number[] = [];
    for (let j = Math.max(1, i - 252); j < i; j++) prior.push(growth(j) - 1);
    if (prior.length < 60) continue;
    const sd = stdDev(prior);
    if (!(sd > 0)) continue;
    const z = (move - mean(prior)) / sd;
    if (Math.abs(z) < BIG_MOVE_Z) continue;
    const kept = growth(i) * growth(i + 1) - 1;
    const keptShare = move !== 0 ? kept / move : 0;
    if (keptShare <= 0.2) {
      out.badTicks.push((price[i] as SeriesPoint).day);
      continue;
    }
    if (z <= -BIG_MOVE_Z && keptShare >= 0.5 && !out.bigMove) {
      out.bigMove = {
        code: "big_move",
        value: move,
        threshold: -BIG_MOVE_Z,
        since: (price[i] as SeriesPoint).day,
      };
    }
  }
  return out;
}

const RISK_WORDS = [
  // English
  "profit warning",
  "downgrade",
  "downgraded",
  "cuts guidance",
  "cut guidance",
  "lowers guidance",
  "guidance cut",
  "misses",
  "lawsuit",
  "sued",
  "investigation",
  "probe",
  "fraud",
  "recall",
  "bankruptcy",
  "insolvency",
  "default",
  "plunge",
  "plunges",
  "tumble",
  "tumbles",
  "sinks",
  "slump",
  "slumps",
  "crash",
  "sell-off",
  "selloff",
  "fine",
  "fined",
  "sanction",
  "sanctions",
  "scandal",
  "halted",
  // Spanish
  "rebaja",
  "rebajan",
  "recorta previsiones",
  "recorte de previsiones",
  "demanda",
  "investigación",
  "fraude",
  "quiebra",
  "concurso de acreedores",
  "impago",
  "desplome",
  "se desploma",
  "se hunde",
  "hundimiento",
  "caída",
  "multa",
  "multada",
  "sanción",
  "escándalo",
];

function foldText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "");
}

const RISK_PATTERN = new RegExp(
  `(?:^|[^\\p{L}\\p{N}])(?:${RISK_WORDS.map((w) =>
    foldText(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ).join("|")})(?=$|[^\\p{L}\\p{N}])`,
  "u",
);

/** Whether a headline reads as bad news for the company (en and es keywords). */
export function isRiskHeadline(title: string): boolean {
  return RISK_PATTERN.test(foldText(title));
}

/** Two risk headlines within 24 hours, the latest of them in the last three days. */
export function newsRisk(
  headlines: readonly SignalHeadline[],
  now: number,
): { trigger: Trigger | null; ids: number[] } {
  const risky = headlines
    .filter((h) => h.publishedAt <= now && isRiskHeadline(h.title))
    .sort((a, b) => b.publishedAt - a.publishedAt);
  const newest = risky[0];
  if (!newest || now - newest.publishedAt > NEWS_FRESH_MS) return { trigger: null, ids: [] };
  const cluster = risky.filter((h) => newest.publishedAt - h.publishedAt <= NEWS_PAIR_MS);
  if (cluster.length < NEWS_RISK_MIN) return { trigger: null, ids: [] };
  return {
    trigger: {
      code: "news_risk",
      value: cluster.length,
      threshold: NEWS_RISK_MIN,
      since: new Date(cluster[cluster.length - 1]?.publishedAt ?? newest.publishedAt)
        .toISOString()
        .slice(0, 10),
    },
    ids: cluster.map((h) => h.id),
  };
}

export function takeProfit(s: HoldingSignals): Trigger | null {
  if (s.sleeve !== "satellite" || s.capBps === null || s.weightBps === null) return null;
  if ((s.unrealizedPct ?? 0) <= 0) return null;
  const limit = Math.round(s.capBps * TAKE_PROFIT_CAP_MULTIPLE);
  if (s.weightBps <= limit) return null;
  return { code: "take_profit", value: s.weightBps / BPS, threshold: limit / BPS, since: null };
}

export function staleness(
  lastPriceDay: string | null,
  today: string,
  staleAfterDays: number,
): Trigger | null {
  if (lastPriceDay === null) return null;
  const age = Math.floor(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastPriceDay}T00:00:00Z`)) / DAY_MS,
  );
  if (age <= staleAfterDays) return null;
  return { code: "stale", value: age, threshold: staleAfterDays, since: lastPriceDay };
}

// ---------------------------------------------------------------------------
// One holding
// ---------------------------------------------------------------------------

/** Falls and big moves are severe; so are three exit signals at once. */
export function severityOf(exit: readonly Trigger[]): Severity {
  if (exit.length === 0) return "none";
  const severe = exit.some(
    (t) => t.code === "dd_entry" || t.code === "dd_peak" || t.code === "big_move",
  );
  return severe || exit.length >= 3 ? "severe" : "mild";
}

export interface EvaluateOptions {
  now: number;
  /** A price older than this many days is stale. */
  staleAfterDays: number;
}

export function evaluateHolding(s: HoldingSignals, opts: EvaluateOptions): HoldingEvaluation {
  const today = new Date(opts.now).toISOString().slice(0, 10);
  const policy = policyFor(s.sleeve, s.vehicle);
  const out: HoldingEvaluation = {
    securityId: s.securityId,
    listingId: s.listingId,
    policy,
    exit: [],
    context: [],
    info: [],
    data: [],
    severity: "none",
    badTicks: [],
  };
  const stale = staleness(s.lastPriceDay, today, opts.staleAfterDays);
  if (stale) out.data.push(stale);
  const moves = scanMoves(s.price);
  out.badTicks = moves.badTicks;
  if (moves.splitSuspect) {
    // Values are off by the split ratio until the split is stored: say so, and nothing else.
    out.data.push(moves.splitSuspect);
    return out;
  }

  const firstDay = new Date(s.firstBoughtAt).toISOString().slice(0, 10);
  const falls = [
    ddFromEntry(s.unrealizedPct, s.tier),
    ddFromPeak(s.total, firstDay, s.tier),
  ].filter((t): t is Trigger => t !== null);
  if (policy === "context") {
    out.context = falls;
  } else {
    const news = newsRisk(s.headlines, opts.now).trigger;
    out.exit = [
      ...falls,
      sma200Break(s.price),
      deathCross(s.price),
      volSpike(s.total),
      moves.bigMove,
      news,
    ].filter((t): t is Trigger => t !== null);
    out.severity = severityOf(out.exit);
  }
  const tp = takeProfit(s);
  if (tp) out.info.push(tp);
  return out;
}

// ---------------------------------------------------------------------------
// The portfolio: drift from the plan (5/25 rule)
// ---------------------------------------------------------------------------

export const DRIFT_GROUPS = ["equity", "fixed_income", "real_assets"] as const;
export type DriftGroup = (typeof DRIFT_GROUPS)[number];

/** Off when 5 points away in absolute terms, or 25% away relative to the target. */
export const DRIFT_ABS_BPS = 500;
export const DRIFT_REL = 0.25;

export interface DriftLine {
  group: DriftGroup;
  /** Share of the invested value without cash, in bps. */
  currentBps: number;
  targetBps: number;
}

export interface Drift {
  lines: DriftLine[];
  /** The groups past the 5/25 bands. */
  off: DriftLine[];
}

function groupOf(sleeve: Sleeve): DriftGroup | null {
  if (sleeve === "core_equity" || sleeve === "satellite") return "equity";
  if (sleeve === "fixed_income") return "fixed_income";
  if (sleeve === "real_assets") return "real_assets";
  return null;
}

function normalizedGroups(weights: Partial<Record<Sleeve, number>>): Record<DriftGroup, number> {
  const out: Record<DriftGroup, number> = { equity: 0, fixed_income: 0, real_assets: 0 };
  for (const [sleeve, w] of Object.entries(weights) as [Sleeve, number][]) {
    const g = groupOf(sleeve);
    if (g) out[g] += w;
  }
  const sum = out.equity + out.fixed_income + out.real_assets;
  if (sum <= 0) return out;
  for (const g of DRIFT_GROUPS) out[g] = Math.round((out[g] / sum) * BPS);
  return out;
}

/**
 * Drift of the invested portfolio from a plan's sleeve weights. Cash is left
 * out on both sides: the plan's cash is money kept in the bank, which the
 * ledger doesn't hold. Null when nothing is invested.
 */
export function driftFrom(
  plan: Partial<Record<Sleeve, number>>,
  holdingsBySleeve: Partial<Record<Sleeve, number>>,
): Drift | null {
  const current = normalizedGroups(holdingsBySleeve);
  if (current.equity + current.fixed_income + current.real_assets <= 0) return null;
  const target = normalizedGroups(plan);
  const lines = DRIFT_GROUPS.map((group) => ({
    group,
    currentBps: current[group],
    targetBps: target[group],
  }));
  const off = lines.filter((l) => {
    const gap = Math.abs(l.currentBps - l.targetBps);
    return gap >= DRIFT_ABS_BPS || (l.targetBps > 0 && gap / l.targetBps >= DRIFT_REL);
  });
  return { lines, off };
}
