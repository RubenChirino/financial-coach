"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { transactions } from "@/db/schema";
import { getCurrentSession } from "@/lib/auth/session";
import { detectRecurringSubscriptions, seriesKeyFor } from "@/lib/recurring/detect";
import { detectTransfers } from "./detect";

export interface TransferActionResult {
  ok: boolean;
  error?: string;
  detected?: number;
}

/**
 * Recurring detection leaves transfers out, so a series can appear or vanish
 * when one changes. A failure leaves the next run to do it, rebuild keys
 * included (detection keeps them owed until a run succeeds).
 */
/** `rebuild`: series whose charges changed, so a kept row's average is redone. */
async function refreshRecurring(userId: number, rebuild?: ReadonlySet<string>) {
  await detectRecurringSubscriptions({ userId, rebuild }).catch((err: unknown) =>
    console.warn("recurring detection after a transfer change failed (non-fatal)", err),
  );
}

async function seriesOf(userId: number, ids: readonly number[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const legs = await db
    .select({ merchant: transactions.merchantName, amountCents: transactions.amountCents })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), inArray(transactions.id, [...ids])));
  return new Set(
    legs.flatMap((l) => {
      const key = l.amountCents === 0 ? null : seriesKeyFor(l.merchant ?? "", l.amountCents);
      return key ? [key] : [];
    }),
  );
}

function revalidateMoneyViews() {
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/categories");
  revalidatePath("/predictions");
}

/**
 * Re-run internal transfer detection for the current user. Idempotent; safe to
 * call repeatedly. Used by the "re-scan transfers" affordance.
 */
export async function runTransferDetectionAction(): Promise<TransferActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  const detected = await detectTransfers({ userId: session.userId });
  await refreshRecurring(session.userId);
  revalidateMoneyViews();
  return { ok: true, detected };
}

/** Resolve the leg ids sharing a transaction's transfer group (1 or 2 rows). */
async function legsInGroup(userId: number, txId: number): Promise<number[]> {
  const row = await db
    .select({ groupId: transactions.transferGroupId })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.id, txId)))
    .limit(1);
  const groupId = row[0]?.groupId ?? null;
  if (!groupId) return [txId];
  const legs = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.transferGroupId, groupId)));
  return legs.map((l) => l.id);
}

/**
 * User says "this is NOT a transfer". Clears the link on both legs and marks
 * them manual so the auto-detector won't re-link them on the next pass.
 */
export async function unlinkTransferAction(txId: number): Promise<TransferActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const ids = await legsInGroup(session.userId, txId);
  // Read before the change: a failed lookup then leaves the transfer as it
  // was, and the user can simply try again.
  const rebuild = await seriesOf(session.userId, ids);
  for (const id of ids) {
    await db
      .update(transactions)
      .set({ transferGroupId: null, transferManual: true, updatedAt: new Date() })
      .where(and(eq(transactions.userId, session.userId), eq(transactions.id, id)));
  }
  // The legs are charges again: a stopped series they belong to is rebuilt
  // with them, even when they're older than detection looks.
  await refreshRecurring(session.userId, rebuild);
  revalidateMoneyViews();
  revalidatePath("/subscriptions");
  return { ok: true };
}

/**
 * User confirms an auto-detected pair. Marks both legs manual so the link is
 * locked in and survives re-detection.
 */
export async function confirmTransferAction(txId: number): Promise<TransferActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const ids = await legsInGroup(session.userId, txId);
  for (const id of ids) {
    await db
      .update(transactions)
      .set({ transferManual: true, updatedAt: new Date() })
      .where(and(eq(transactions.userId, session.userId), eq(transactions.id, id)));
  }
  revalidateMoneyViews();
  return { ok: true };
}
