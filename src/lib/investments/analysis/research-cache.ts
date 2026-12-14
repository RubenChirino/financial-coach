import "server-only";

import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import { db } from "@/db/client";
import { investAnalyses } from "@/db/schema";
import { type Consensus, SAMPLES } from "./opinions";
import { sha256 } from "./prompt";
import { instrumentFacts, type ResearchItem, researchLine } from "./stage-prompts";

/**
 * Research a run can reuse: what the same model concluded earlier today from
 * the same facts and headlines. Running the analysis twice in a day then pays
 * only for what changed. It is read back from the user's own stored runs.
 */

export type StoredOpinion = Consensus & { hash: string };

/** Bump when the research question changes, so old answers aren't reused. */
const VERSION = 2;
const RUNS = 4;

/**
 * Headlines count by id and title, not by age. The prompt shows whole days, so
 * some headline crosses into the next one during almost any day, and keying on
 * it would ask most questions again over a difference of a day at most.
 */
export function researchHash(item: ResearchItem): string {
  return sha256(
    JSON.stringify([
      VERSION,
      researchLine(item),
      instrumentFacts(item.versus?.facts ?? []),
      item.headlines.map((h) => [h.id, h.title]),
    ]),
  ).slice(0, 24);
}

function isStored(v: unknown): v is StoredOpinion {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.hash === "string" &&
    ["view", "confidence", "spread"].every((k) => Number.isFinite(o[k])) &&
    typeof o.text === "string" &&
    typeof o.risks === "string" &&
    Array.isArray(o.cites) &&
    // An opinion from fewer answers than usual is asked again.
    o.samples === SAMPLES
  );
}

/** Today's stored opinions by hash, newest run first. */
export async function cachedResearch(
  userId: number,
  model: string,
  now: number,
): Promise<Map<string, StoredOpinion>> {
  const rows = await db
    .select({ outputJson: investAnalyses.outputJson })
    .from(investAnalyses)
    .where(
      and(
        eq(investAnalyses.userId, userId),
        eq(investAnalyses.kind, "full"),
        eq(investAnalyses.model, model),
        isNotNull(investAnalyses.outputJson),
        gte(investAnalyses.startedAt, new Date(new Date(now).setUTCHours(0, 0, 0, 0))),
      ),
    )
    .orderBy(desc(investAnalyses.id))
    .limit(RUNS);
  const out = new Map<string, StoredOpinion>();
  for (const row of rows) {
    let research: unknown;
    try {
      research = (JSON.parse(row.outputJson ?? "{}") as { research?: unknown }).research;
    } catch {
      continue;
    }
    if (typeof research !== "object" || research === null) continue;
    for (const v of Object.values(research)) {
      if (isStored(v) && !out.has(v.hash)) out.set(v.hash, v);
    }
  }
  return out;
}
