import "server-only";

import { and, asc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/db/client";
import { investAnalyses } from "@/db/schema";
import type { ProviderInfo } from "@/lib/llm/provider";
import type { SeriesPoint } from "../adjust";
import { type Calibration, calibrate, type PastViews, parseViews } from "./calibration";
import { peerGroup } from "./factors";
import type { UniverseListing } from "./inputs";
import { jsonPart, parseJson } from "./stored-json";

/**
 * A model's past views, from the user's own stored runs, against what prices
 * did since. Each model has its own record: another one's says nothing about it.
 */

type ModelId = Pick<ProviderInfo, "provider" | "model">;

const YEARS = 3;
const DAY_MS = 86_400_000;
/** One run in this many days: an instrument counts once per window, so more add nothing. */
const EVERY_DAYS = 7;
const BATCH = 50;

/** The runs to read: the first of each week that asked for research. */
async function sampledRuns(
  userId: number,
  { provider, model }: ModelId,
  now: number,
): Promise<{ id: number; day: string }[]> {
  const rows = await db
    .select({ id: investAnalyses.id, startedAt: investAnalyses.startedAt })
    .from(investAnalyses)
    .where(
      and(
        eq(investAnalyses.userId, userId),
        eq(investAnalyses.kind, "full"),
        eq(investAnalyses.status, "ok"),
        eq(investAnalyses.provider, provider),
        eq(investAnalyses.model, model),
        gte(investAnalyses.startedAt, new Date(now - YEARS * 365.25 * DAY_MS)),
        isNotNull(jsonPart(investAnalyses.outputJson, "$.research")),
      ),
    )
    .orderBy(asc(investAnalyses.startedAt));
  const out: { id: number; day: string }[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (const r of rows) {
    const at = r.startedAt?.getTime();
    if (at === undefined || at - last < EVERY_DAYS * DAY_MS) continue;
    last = at;
    out.push({ id: r.id, day: new Date(at).toISOString().slice(0, 10) });
  }
  return out;
}

export async function loadCalibration(
  userId: number,
  model: ModelId,
  market: {
    universe: readonly Pick<
      UniverseListing,
      "listingId" | "securityId" | "symbol" | "vehicle" | "sleeve"
    >[];
    series: ReadonlyMap<number, readonly SeriesPoint[]>;
    today: string;
  },
  now: number,
): Promise<Calibration> {
  const bySymbol = new Map(market.universe.map((u) => [u.symbol, u.listingId]));
  const peers = new Map(
    market.universe.flatMap((u) => {
      const group = peerGroup(u);
      return group ? [[u.listingId, { group, securityId: u.securityId }] as const] : [];
    }),
  );
  const sampled = await sampledRuns(userId, model, now);
  const runs: PastViews[] = [];
  for (let i = 0; i < sampled.length; i += BATCH) {
    const batch = sampled.slice(i, i + BATCH);
    const rows = await db
      .select({
        id: investAnalyses.id,
        research: jsonPart(investAnalyses.outputJson, "$.research"),
      })
      .from(investAnalyses)
      .where(
        inArray(
          investAnalyses.id,
          batch.map((b) => b.id),
        ),
      );
    const research = new Map(rows.map((r) => [r.id, r.research]));
    for (const { id, day } of batch) {
      const views = new Map<number, number>();
      for (const [symbol, view] of parseViews(parseJson(research.get(id)))) {
        const listingId = bySymbol.get(symbol);
        if (listingId !== undefined) views.set(listingId, view);
      }
      runs.push({ day, views });
    }
  }
  return calibrate({ runs, series: market.series, peers, today: market.today });
}
