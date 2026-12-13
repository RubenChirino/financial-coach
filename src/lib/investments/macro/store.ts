import "server-only";

import { and, gte, max, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { investMacroPoints } from "@/db/schema";
import { isMissingTable } from "../db-errors";
import type { MacroPoint } from "./fetch";

const UPSERT_CHUNK = 300;

/** All or nothing: a partly stored series would count as fresh and keep its gap. */
export async function upsertMacro(
  series: string,
  points: readonly MacroPoint[],
  now: number,
): Promise<number> {
  const fetchedAt = new Date(now);
  const upsert = (chunk: readonly MacroPoint[]) =>
    db
      .insert(investMacroPoints)
      .values(chunk.map((p) => ({ series, day: p.day, value: p.value, fetchedAt })))
      .onConflictDoUpdate({
        target: [investMacroPoints.series, investMacroPoints.day],
        set: { value: sql`excluded.value`, fetchedAt: sql`excluded.fetched_at` },
      });
  const statements: ReturnType<typeof upsert>[] = [];
  for (let i = 0; i < points.length; i += UPSERT_CHUNK) {
    statements.push(upsert(points.slice(i, i + UPSERT_CHUNK)));
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  return points.length;
}

/** Per series: the latest stored day and when the series was last fetched. */
export async function macroState(): Promise<Map<string, { lastDay: string; fetchedAt: number }>> {
  try {
    const rows = await db
      .select({
        series: investMacroPoints.series,
        lastDay: max(investMacroPoints.day),
        fetchedAt: max(investMacroPoints.fetchedAt),
      })
      .from(investMacroPoints)
      .groupBy(investMacroPoints.series);
    const out = new Map<string, { lastDay: string; fetchedAt: number }>();
    for (const r of rows) {
      if (r.lastDay && r.fetchedAt)
        out.set(r.series, { lastDay: r.lastDay, fetchedAt: r.fetchedAt.getTime() });
    }
    return out;
  } catch (err) {
    if (isMissingTable(err)) return new Map();
    throw err;
  }
}

/** Every stored point from `sinceDay` on, per series, oldest first. Empty before migration 0042. */
export async function loadMacro(sinceDay: string): Promise<Map<string, MacroPoint[]>> {
  try {
    const rows = await db
      .select({
        series: investMacroPoints.series,
        day: investMacroPoints.day,
        value: investMacroPoints.value,
      })
      .from(investMacroPoints)
      .where(and(gte(investMacroPoints.day, sinceDay)))
      .orderBy(investMacroPoints.series, investMacroPoints.day);
    const out = new Map<string, MacroPoint[]>();
    for (const r of rows) {
      const list = out.get(r.series) ?? [];
      list.push({ day: r.day, value: r.value });
      out.set(r.series, list);
    }
    return out;
  } catch (err) {
    if (isMissingTable(err)) return new Map();
    throw err;
  }
}
