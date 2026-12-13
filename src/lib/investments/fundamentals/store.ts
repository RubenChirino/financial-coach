import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { investFundamentals } from "@/db/schema";
import { isMissingTable } from "../db-errors";
import type { Fundamentals } from "./types";

export const EDGAR_SOURCE = "sec_edgar";

export async function saveFundamentals(
  securityId: number,
  source: string,
  f: Fundamentals | null,
  now: number,
): Promise<void> {
  const values = {
    securityId,
    source,
    asOf: f?.asOf ?? null,
    // "null" records that the filings had nothing usable, so they aren't fetched again for a week.
    metricsJson: JSON.stringify(f),
    fetchedAt: new Date(now),
  };
  await db
    .insert(investFundamentals)
    .values(values)
    .onConflictDoUpdate({
      target: [investFundamentals.securityId, investFundamentals.source],
      set: { asOf: values.asOf, metricsJson: values.metricsJson, fetchedAt: values.fetchedAt },
    });
}

function parse(text: string): Fundamentals | null {
  try {
    const v = JSON.parse(text) as unknown;
    if (typeof v !== "object" || v === null || typeof (v as Fundamentals).asOf !== "string")
      return null;
    const f = v as Fundamentals;
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    return {
      asOf: f.asOf,
      currency: typeof f.currency === "string" ? f.currency : "USD",
      revenueTtm: num(f.revenueTtm),
      netIncomeTtm: num(f.netIncomeTtm),
      epsTtm: num(f.epsTtm),
      revenueGrowth: num(f.revenueGrowth),
      netMargin: num(f.netMargin),
      roe: num(f.roe),
      debtToEquity: num(f.debtToEquity),
    };
  } catch {
    return null;
  }
}

/** Stored fundamentals per security (one source), and when each was fetched. */
export async function loadFundamentals(
  securityIds: readonly number[],
  source: string = EDGAR_SOURCE,
): Promise<Map<number, { fundamentals: Fundamentals | null; fetchedAt: number }>> {
  const out = new Map<number, { fundamentals: Fundamentals | null; fetchedAt: number }>();
  if (securityIds.length === 0) return out;
  try {
    const rows = await db
      .select()
      .from(investFundamentals)
      .where(
        and(
          eq(investFundamentals.source, source),
          inArray(investFundamentals.securityId, [...securityIds]),
        ),
      );
    for (const r of rows) {
      out.set(r.securityId, {
        fundamentals: parse(r.metricsJson),
        fetchedAt: r.fetchedAt.getTime(),
      });
    }
    return out;
  } catch (err) {
    if (isMissingTable(err)) return out;
    throw err;
  }
}
