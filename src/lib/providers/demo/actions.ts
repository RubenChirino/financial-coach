"use server";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { requisitions } from "@/db/schema";
import { isRemovedPerson } from "@/lib/auth/removed";
import { getCurrentSession } from "@/lib/auth/session";
import { DEMO_BANK_KEYS, type DemoBankKey, seedDemoBank, wipeAllDemoData } from "./seed";

export interface DemoActionOk<T = undefined> {
  ok: true;
  data?: T;
}
export interface DemoActionErr {
  ok: false;
  error: string;
}
export type DemoActionResult<T = undefined> = DemoActionOk<T> | DemoActionErr;

export async function seedDemoBankAction(
  bank: DemoBankKey,
): Promise<DemoActionResult<{ inserted: number; ruleMatched: number }>> {
  try {
    const session = await getCurrentSession();
    if (!session) return { ok: false, error: "unauthenticated" };
    if (session.isGuest) return { ok: false, error: "guestReadOnly" };
    if (!DEMO_BANK_KEYS.includes(bank)) return { ok: false, error: "invalidBank" };

    // Seeded rows arrive through the ingestion pipeline: rows without a
    // seeded category get rules and keywords, then the shared post-ingest steps.
    const { inserted, ruleMatched } = await seedDemoBank(
      session.userId,
      bank,
      session.encryptionKey,
    );

    return { ok: true, data: { inserted, ruleMatched } };
  } catch (err) {
    if (isRemovedPerson(err)) return { ok: false, error: "unauthenticated" };
    console.warn("seedDemoBankAction failed", err);
    return { ok: false, error: err instanceof Error ? err.message : "unknown" };
  }
}

export async function wipeDemoDataAction(): Promise<
  DemoActionResult<{ removedRequisitions: number }>
> {
  try {
    const session = await getCurrentSession();
    if (!session) return { ok: false, error: "unauthenticated" };
    if (session.isGuest) return { ok: false, error: "guestReadOnly" };
    const res = await wipeAllDemoData(session.userId);
    return { ok: true, data: res };
  } catch (err) {
    console.warn("wipeDemoDataAction failed", err);
    return { ok: false, error: err instanceof Error ? err.message : "unknown" };
  }
}

/**
 * Convenience: does the user currently have ANY demo connections?
 * Used by /settings/bank to decide whether to show "remove demo data".
 */
export async function hasDemoConnectionsAction(): Promise<boolean> {
  const session = await getCurrentSession();
  if (!session) return false;
  const rows = await db
    .select({ id: requisitions.id })
    .from(requisitions)
    .where(and(eq(requisitions.userId, session.userId), eq(requisitions.provider, "demo")))
    .limit(1);
  return rows.length > 0;
}
