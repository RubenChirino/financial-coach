"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { recurringSubscriptions } from "@/db/schema";
import { getCurrentSession } from "@/lib/auth/session";
import { detectRecurringSubscriptions } from "./detect";

export interface ActionResult {
  ok: boolean;
  error?: string;
  detected?: number;
}

/**
 * Trigger recurring detection from the UI. Auth-gated. Idempotent.
 *
 * Revalidates the dashboard + subscriptions pages so newly-found subs show up
 * without a manual reload.
 */
export async function runRecurringDetectionAction(
  opts: { rebuild?: readonly string[] } = {},
): Promise<ActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  // After an undo whose refresh failed: the series its deleted charges were
  // part of, as that undo reported them, rebuild their kept averages. Keys
  // only pick which of this user's own series rebuild.
  const rebuild = Array.isArray(opts.rebuild)
    ? new Set(opts.rebuild.filter((k): k is string => typeof k === "string").slice(0, 10_000))
    : undefined;
  const detected = await detectRecurringSubscriptions({ userId: session.userId, rebuild });
  revalidatePath("/subscriptions");
  revalidatePath("/");
  return { ok: true, detected: detected.length };
}

/**
 * Manually toggle a subscription's active state. Useful when the detector
 * misclassifies a one-off as recurring, or when the user cancels a service
 * but the detector hasn't picked up the gap yet. Stored as `user_status`,
 * which detection never overwrites. `notFound` when the row no longer exists.
 */
export async function setSubscriptionActiveAction(
  id: number,
  isActive: boolean,
): Promise<ActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  const updated = await db
    .update(recurringSubscriptions)
    .set({ isActive, userStatus: isActive ? "active" : "inactive" })
    .where(
      and(eq(recurringSubscriptions.id, id), eq(recurringSubscriptions.userId, session.userId)),
    )
    .returning({ id: recurringSubscriptions.id });
  revalidatePath("/subscriptions");
  revalidatePath("/");
  // The row is gone (detection removed it since the page loaded): nothing
  // was saved, and the refreshed page shows the current list.
  if (updated.length === 0) return { ok: false, error: "notFound" };
  return { ok: true };
}
