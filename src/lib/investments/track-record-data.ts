import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  investAnalyses,
  investListings,
  investRecommendations,
  investTransactions,
} from "@/db/schema";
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
  lines: TrackLine[];
}

export interface TrackRecordView {
  home: string;
  holdings: TrackSeries | null;
  tiers: TierTrack[];
}

const MAX_LINES = 12;
const DAY = (ms: number) => new Date(ms).toISOString().slice(0, 10);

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
  rows: readonly { startedAt: Date | null; baselineJson: string | null }[],
  tier: Tier,
): PlanPeriod[] {
  const out: PlanPeriod[] = [];
  for (const r of rows) {
    if (!r.startedAt || !r.baselineJson) continue;
    let stored: Record<string, StoredBaseline>;
    try {
      stored = JSON.parse(r.baselineJson) as Record<string, StoredBaseline>;
    } catch {
      continue;
    }
    const weights = new Map<number, number>();
    for (const l of stored[tier]?.lines ?? []) {
      if (typeof l.listingId === "number" && typeof l.weightBps === "number" && l.weightBps > 0) {
        weights.set(l.listingId, (weights.get(l.listingId) ?? 0) + l.weightBps);
      }
    }
    if (weights.size > 0) out.push({ fromDay: DAY(r.startedAt.getTime()), weights });
  }
  return out;
}

export async function getTrackRecord(userId: number, now = Date.now()): Promise<TrackRecordView> {
  const home = await homeCurrencyOf(userId);
  const today = DAY(now);
  const analyses = await db
    .select({ startedAt: investAnalyses.startedAt, baselineJson: investAnalyses.baselineJson })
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
  const unknown = new Set<number>();
  for (const tier of TIERS) {
    const periods = baselinePeriods(analyses, tier);
    baselines.set(tier, periods);
    for (const p of periods)
      for (const id of p.weights.keys()) if (!currencies.has(id)) unknown.add(id);
  }
  const firstDay = [
    analyses[0]?.startedAt ? DAY(analyses[0].startedAt.getTime()) : null,
    txns[0] ? DAY(txns[0].executedAt.getTime()) : null,
  ]
    .filter((d): d is string => d !== null)
    .sort()[0];
  if (!firstDay) return { home, holdings: null, tiers: [] };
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

  const tiers: TierTrack[] = [];
  for (const tier of TIERS) {
    const tierRecs = recs.filter((r) => r.tier === tier);
    const byAnalysis = new Map<number, { day: string; weights: Map<number, number> }>();
    for (const r of tierRecs) {
      const day = r.createdAt ? DAY(r.createdAt.getTime()) : today;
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
        const day = r.createdAt ? DAY(r.createdAt.getTime()) : today;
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
      lines,
    });
  }
  return { home, holdings: toSeries(holdings), tiers };
}
