import "server-only";

import { and, asc, eq, inArray, max } from "drizzle-orm";
import { db } from "@/db/client";
import {
  investAnalyses,
  investListings,
  investRecommendations,
  investSecurities,
} from "@/db/schema";
import type { Horizon, RecOrigin, RecStatus, Sleeve, Tier, Vehicle } from "../types";
import { jsonPart } from "./stored-json";

/**
 * A tier's current plan: the rows of the latest analysis that wrote
 * recommendations for it, whatever their status. Dismissing or accepting a
 * row keeps it in the plan (as a decision); a later analysis supersedes only
 * the rows that are still active.
 */

export interface CurrentRecRow {
  id: number;
  analysisId: number;
  tier: Tier;
  listingId: number;
  securityId: number;
  symbol: string;
  name: string;
  vehicle: Vehicle;
  isin: string | null;
  quoteCurrency: string;
  origin: RecOrigin;
  replacesListingId: number | null;
  sleeve: Sleeve;
  weightBps: number;
  targetCents: number;
  orderCents: number;
  orderUnitsE8: number;
  currency: string;
  horizon: Horizon | null;
  rationale: string | null;
  keyStatsJson: string | null;
  sourcesJson: string | null;
  priceAtRec: number | null;
  fxAtRec: number | null;
  status: RecStatus;
  statusAt: number | null;
  createdAt: number | null;
}

export async function currentPlanRows(userId: number): Promise<Map<Tier, CurrentRecRow[]>> {
  const latest = await db
    .select({ tier: investRecommendations.tier, analysisId: max(investRecommendations.analysisId) })
    .from(investRecommendations)
    .where(eq(investRecommendations.userId, userId))
    .groupBy(investRecommendations.tier);
  const wanted = new Map<Tier, number>();
  for (const l of latest) if (l.analysisId !== null) wanted.set(l.tier, l.analysisId);
  const out = new Map<Tier, CurrentRecRow[]>();
  if (wanted.size === 0) return out;

  const rows = await db
    .select({
      id: investRecommendations.id,
      analysisId: investRecommendations.analysisId,
      tier: investRecommendations.tier,
      listingId: investRecommendations.listingId,
      securityId: investListings.securityId,
      symbol: investListings.symbol,
      name: investSecurities.name,
      vehicle: investSecurities.vehicle,
      isin: investSecurities.isin,
      quoteCurrency: investListings.quoteCurrency,
      origin: investRecommendations.origin,
      replacesListingId: investRecommendations.replacesListingId,
      sleeve: investRecommendations.sleeve,
      weightBps: investRecommendations.weightBps,
      targetCents: investRecommendations.targetCents,
      orderCents: investRecommendations.orderCents,
      orderUnitsE8: investRecommendations.orderUnitsE8,
      currency: investRecommendations.currency,
      horizon: investRecommendations.horizon,
      rationale: investRecommendations.rationale,
      keyStatsJson: investRecommendations.keyStatsJson,
      sourcesJson: investRecommendations.sourcesJson,
      priceAtRec: investRecommendations.priceAtRec,
      fxAtRec: investRecommendations.fxAtRec,
      status: investRecommendations.status,
      statusAt: investRecommendations.statusAt,
      createdAt: investRecommendations.createdAt,
    })
    .from(investRecommendations)
    .innerJoin(investListings, eq(investRecommendations.listingId, investListings.id))
    .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id))
    .where(
      and(
        eq(investRecommendations.userId, userId),
        inArray(investRecommendations.analysisId, [...new Set(wanted.values())]),
      ),
    )
    .orderBy(asc(investRecommendations.id));
  for (const r of rows) {
    if (wanted.get(r.tier) !== r.analysisId) continue;
    const list = out.get(r.tier) ?? [];
    list.push({
      ...r,
      statusAt: r.statusAt?.getTime() ?? null,
      createdAt: r.createdAt?.getTime() ?? null,
    });
    out.set(r.tier, list);
  }
  return out;
}

/** The tiers whose current plan was saved with a summary: the analysis that wrote it has the words. */
export async function summarizedTiers(
  current: ReadonlyMap<Tier, readonly CurrentRecRow[]>,
): Promise<Set<Tier>> {
  const out = new Set<Tier>();
  for (const [tier, rows] of current) {
    const id = rows[0]?.analysisId;
    if (id === undefined) continue;
    const [saved] = await db
      .select({ summary: jsonPart(investAnalyses.outputJson, `$.${tier}.summary`) })
      .from(investAnalyses)
      .where(eq(investAnalyses.id, id));
    if (saved?.summary) out.add(tier);
  }
  return out;
}
