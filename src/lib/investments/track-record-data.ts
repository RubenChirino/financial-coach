import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  investAnalyses,
  investListings,
  investRecommendations,
  investTransactions,
} from "@/db/schema";
import type { SeriesPoint } from "./adjust";
import { type Calibration, parseCalibration } from "./analysis/calibration";
import { isRecord, jsonPart, parseJson } from "./analysis/stored-json";
import { localDay } from "./exchanges";
import { loadHomeSeries } from "./series";
import { homeCurrencyOf } from "./settings";
import {
  type HoldingFlow,
  holdingsTwr,
  type PlanPeriod,
  returnSince,
  type ShadowResult,
  shadowPortfolio,
  type TrackPoint,
  thinPoints,
} from "./track-record";
import { type RecStatus, type Sleeve, TIERS, type Tier } from "./types";

/** The track record for the Recommendations tab, per tier. */

export interface TrackSeries {
  startDay: string;
  endDay: string;
  twr: number;
  points: TrackPoint[];
}

export interface TrackLine {
  recommendationId: number;
  symbol: string;
  sleeve: Sleeve;
  /** Day of the analysis that recommended it. */
  day: string;
  status: RecStatus;
  /** Total return in the home currency since that day; null until a bar after it. */
  returnSince: number | null;
}

/** What each step of the analysis added over the same days, in return points and before costs. */
export interface Attribution {
  /** Day of the first run that recorded every step. */
  startDay: string;
  baseline: number;
  /** The optimizer's plan against the rules-based one. */
  optimizer: number;
  /** The plan with the AI's opinions in it against the one without. */
  ai: number;
  /** The plan shown, which changes only when a change pays, against each run's own. */
  patience: number;
}

export interface TierTrack {
  tier: Tier;
  /** Plans made for the tier (new or changed), oldest first. */
  plans: number;
  recommended: TrackSeries | null;
  baseline: TrackSeries | null;
  /** Recommended minus baseline, in return points. */
  excess: number | null;
  /** Your holdings against this tier's baseline over the same days. */
  holdingsExcess: number | null;
  /** Null until a run that recorded its steps has a trading day after it. */
  attribution: Attribution | null;
  lines: TrackLine[];
}

export interface TrackRecordView {
  home: string;
  holdings: TrackSeries | null;
  tiers: TierTrack[];
  /** What the AI's past opinions were worth, as of the last run. */
  calibration: Calibration | null;
}

const MAX_LINES = 12;
const DAY = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type RunTimes = { startedAt: Date | null; finishedAt: Date | null };

/** The day a run's plans were there to follow: one that crosses midnight belongs to the day it ended. */
function planDay({ startedAt, finishedAt }: RunTimes): string | null {
  if (!startedAt) return null;
  return DAY(Math.max(startedAt.getTime(), finishedAt?.getTime() ?? 0));
}

function toSeries(r: ShadowResult | null): TrackSeries | null {
  if (!r) return null;
  return { startDay: r.startDay, endDay: r.endDay, twr: r.twr, points: thinPoints(r.points) };
}

/** Growth of a shadow over the days from `fromDay` to its end. */
function windowReturn(r: ShadowResult, fromDay: string): number | null {
  let start: TrackPoint | null = null;
  for (const p of r.points) {
    if (p.day > fromDay) break;
    start = p;
  }
  const end = r.points.at(-1);
  if (!start || !end || end.day <= start.day) return null;
  return end.value / start.value - 1;
}

interface StoredBaseline {
  lines?: { listingId?: number | null; weightBps?: number }[];
}

function baselinePeriods(
  rows: readonly (RunTimes & { baselineJson: string | null })[],
  tier: Tier,
): PlanPeriod[] {
  const out: PlanPeriod[] = [];
  for (const r of rows) {
    const fromDay = planDay(r);
    if (!fromDay || !r.baselineJson) continue;
    let stored: Record<string, StoredBaseline>;
    try {
      stored = JSON.parse(r.baselineJson) as Record<string, StoredBaseline>;
    } catch {
      continue;
    }
    const lines = stored[tier]?.lines;
    if (!Array.isArray(lines)) continue;
    // Without any instrument it is a plan all in cash, not a missing one.
    const weights = new Map<number, number>();
    for (const l of lines) {
      if (typeof l.listingId === "number" && typeof l.weightBps === "number" && l.weightBps > 0) {
        weights.set(l.listingId, (weights.get(l.listingId) ?? 0) + l.weightBps);
      }
    }
    out.push({ fromDay, weights });
  }
  return out;
}

type Step = "code" | "final";

/** One step's plans as stored with each run, an empty one being all cash; only runs that recorded them. */
function stepPeriods(
  rows: readonly (RunTimes & { plans: Record<Tier, string | null> })[],
  tier: Tier,
  step: Step,
): PlanPeriod[] {
  return rows.flatMap((r): PlanPeriod[] => {
    const plans = parseJson(r.plans[tier]);
    const lines = isRecord(plans) ? plans[step] : null;
    const fromDay = planDay(r);
    if (!fromDay || !Array.isArray(lines)) return [];
    const weights = new Map<number, number>();
    for (const line of lines) {
      const [id, bps] = Array.isArray(line) ? line : [];
      if (Number.isInteger(id) && typeof bps === "number" && bps > 0) weights.set(id, bps);
    }
    return weights.size > 0 || lines.length === 0 ? [{ fromDay, weights }] : [];
  });
}

interface StepShadows {
  baseline: readonly PlanPeriod[];
  code: readonly PlanPeriod[];
  final: readonly PlanPeriod[];
  shown: ShadowResult | null;
}

/** The four plans over the same days, each step against the one before it. */
function attribute(
  steps: StepShadows,
  total: ReadonlyMap<number, readonly SeriesPoint[]>,
  today: string,
): Attribution | null {
  const fromDay = steps.final[0]?.fromDay;
  if (fromDay === undefined) return null;
  const since = (periods: readonly PlanPeriod[]) =>
    shadowPortfolio(
      periods.filter((p) => p.fromDay >= fromDay),
      total,
      today,
    )?.twr;
  const baseline = since(steps.baseline);
  const code = since(steps.code);
  const final = since(steps.final);
  const shown = steps.shown && windowReturn(steps.shown, fromDay);
  if (baseline === undefined || code === undefined || final === undefined || shown === null) {
    return null;
  }
  return {
    startDay: fromDay,
    baseline,
    optimizer: code - baseline,
    ai: final - code,
    patience: shown - final,
  };
}

export async function getTrackRecord(userId: number, now = Date.now()): Promise<TrackRecordView> {
  const home = await homeCurrencyOf(userId);
  const today = DAY(now);
  const analyses = await db
    .select({
      id: investAnalyses.id,
      startedAt: investAnalyses.startedAt,
      finishedAt: investAnalyses.finishedAt,
      baselineJson: investAnalyses.baselineJson,
      plans: {
        conservative: jsonPart(investAnalyses.outputJson, "$.conservative.plans"),
        moderate: jsonPart(investAnalyses.outputJson, "$.moderate.plans"),
        aggressive: jsonPart(investAnalyses.outputJson, "$.aggressive.plans"),
      },
      calibration: jsonPart(investAnalyses.inputsJson, "$.calibration"),
    })
    .from(investAnalyses)
    .where(
      and(
        eq(investAnalyses.userId, userId),
        eq(investAnalyses.kind, "full"),
        inArray(investAnalyses.status, ["ok", "skipped"]),
      ),
    )
    .orderBy(asc(investAnalyses.startedAt));
  const recs = await db
    .select({
      id: investRecommendations.id,
      analysisId: investRecommendations.analysisId,
      tier: investRecommendations.tier,
      listingId: investRecommendations.listingId,
      sleeve: investRecommendations.sleeve,
      weightBps: investRecommendations.weightBps,
      status: investRecommendations.status,
      createdAt: investRecommendations.createdAt,
      symbol: investListings.symbol,
      quoteCurrency: investListings.quoteCurrency,
    })
    .from(investRecommendations)
    .innerJoin(investListings, eq(investRecommendations.listingId, investListings.id))
    .where(eq(investRecommendations.userId, userId))
    .orderBy(asc(investRecommendations.createdAt), asc(investRecommendations.id));
  const txns = await db
    .select({
      type: investTransactions.type,
      listingId: investTransactions.listingId,
      executedAt: investTransactions.executedAt,
      unitsE8: investTransactions.unitsE8,
      grossCents: investTransactions.grossCents,
      tz: investTransactions.tz,
      quoteCurrency: investListings.quoteCurrency,
    })
    .from(investTransactions)
    .innerJoin(investListings, eq(investTransactions.listingId, investListings.id))
    .where(
      and(eq(investTransactions.userId, userId), inArray(investTransactions.type, ["buy", "sell"])),
    )
    .orderBy(asc(investTransactions.executedAt), asc(investTransactions.id));

  // Every listing any of the three portfolios touched.
  const currencies = new Map<number, string>();
  for (const r of recs) currencies.set(r.listingId, r.quoteCurrency);
  for (const t of txns) if (t.listingId !== null) currencies.set(t.listingId, t.quoteCurrency);
  const baselines = new Map<Tier, PlanPeriod[]>();
  const steps = new Map<Tier, Record<Step, PlanPeriod[]>>();
  const unknown = new Set<number>();
  for (const tier of TIERS) {
    const periods = baselinePeriods(analyses, tier);
    baselines.set(tier, periods);
    const own = {
      code: stepPeriods(analyses, tier, "code"),
      final: stepPeriods(analyses, tier, "final"),
    };
    steps.set(tier, own);
    for (const p of [...periods, ...own.code, ...own.final])
      for (const id of p.weights.keys()) if (!currencies.has(id)) unknown.add(id);
  }
  const firstDay = [
    analyses[0]?.startedAt ? DAY(analyses[0].startedAt.getTime()) : null,
    txns[0] ? DAY(txns[0].executedAt.getTime()) : null,
  ]
    .filter((d): d is string => d !== null)
    .sort()[0];
  const calibration = parseCalibration(parseJson(analyses.at(-1)?.calibration));
  if (!firstDay) return { home, holdings: null, tiers: [], calibration };
  if (unknown.size > 0) {
    const rows = await db
      .select({ id: investListings.id, currency: investListings.quoteCurrency })
      .from(investListings)
      .where(inArray(investListings.id, [...unknown]));
    for (const r of rows) currencies.set(r.id, r.currency);
  }
  const years = Math.max(
    1,
    (Date.parse(today) - Date.parse(firstDay)) / (365.25 * 86_400_000) + 0.1,
  );
  const homeSeries = await loadHomeSeries(
    [...currencies].map(([id, currency]) => ({ id, currency })),
    home,
    { years, today },
  );
  const total = new Map([...homeSeries].map(([id, s]) => [id, s.total]));

  // Your holdings.
  const units = new Map<number, number>();
  const flows: HoldingFlow[] = [];
  for (const t of txns) {
    if (t.listingId === null) continue;
    const sign = t.type === "buy" ? 1 : -1;
    const after = (units.get(t.listingId) ?? 0) + sign * t.unitsE8;
    units.set(t.listingId, after);
    flows.push({
      day: localDay(t.executedAt.getTime(), t.tz),
      listingId: t.listingId,
      cents: sign * t.grossCents,
      unitsAfter: after,
    });
  }
  const holdings = holdingsTwr(flows, total, today);

  const days = new Map(analyses.map((a) => [a.id, planDay(a)]));
  const dayOf = (r: { analysisId: number; createdAt: Date | null }) =>
    days.get(r.analysisId) ?? (r.createdAt ? DAY(r.createdAt.getTime()) : today);

  const tiers: TierTrack[] = [];
  for (const tier of TIERS) {
    const tierRecs = recs.filter((r) => r.tier === tier);
    const byAnalysis = new Map<number, { day: string; weights: Map<number, number> }>();
    for (const r of tierRecs) {
      const day = dayOf(r);
      const plan = byAnalysis.get(r.analysisId) ?? { day, weights: new Map<number, number>() };
      plan.weights.set(r.listingId, (plan.weights.get(r.listingId) ?? 0) + r.weightBps);
      byAnalysis.set(r.analysisId, plan);
    }
    const periods = [...byAnalysis.values()].map((p) => ({ fromDay: p.day, weights: p.weights }));
    const recommended = shadowPortfolio(periods, total, today);
    const baseline = shadowPortfolio(baselines.get(tier) ?? [], total, today);
    // Measured over the same days: the recommended plan starts later when the
    // first analyses had no plan rows for this tier.
    const baselineSameDays =
      recommended && baseline ? windowReturn(baseline, recommended.startDay) : null;
    const holdingsBase = holdings && baseline ? windowReturn(baseline, holdings.startDay) : null;

    const latest = new Map<number, (typeof tierRecs)[number]>();
    for (const r of tierRecs) latest.set(r.listingId, r);
    const lines = [...latest.values()]
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .slice(0, MAX_LINES)
      .map((r): TrackLine => {
        const day = dayOf(r);
        const s = total.get(r.listingId);
        return {
          recommendationId: r.id,
          symbol: r.symbol,
          sleeve: r.sleeve,
          day,
          status: r.status,
          returnSince: s ? returnSince(s, day) : null,
        };
      });
    tiers.push({
      tier,
      plans: periods.length,
      recommended: toSeries(recommended),
      baseline: toSeries(baseline),
      excess: recommended && baselineSameDays !== null ? recommended.twr - baselineSameDays : null,
      holdingsExcess: holdings && holdingsBase !== null ? holdings.twr - holdingsBase : null,
      attribution: attribute(
        {
          baseline: baselines.get(tier) ?? [],
          code: steps.get(tier)?.code ?? [],
          final: steps.get(tier)?.final ?? [],
          shown: recommended,
        },
        total,
        today,
      ),
      lines,
    });
  }
  return { home, holdings: toSeries(holdings), tiers, calibration };
}
