"use server";

import { and, eq, isNull, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { getCurrentSession } from "@/lib/auth/session";
import { consentCovers, resolveProvider } from "@/lib/llm/provider";
import { deleteConversation as dbDeleteConversation } from "./conversations";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export async function deleteConversationAction(conversationId: number): Promise<ActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  await dbDeleteConversation(session.userId, conversationId);
  revalidatePath("/advisor");
  return { ok: true };
}

/** The provider and model a consent dialog named. */
export interface ShownModel {
  provider: string;
  model: string;
}

/**
 * Record the user's consent to send (redacted) financial summaries to the
 * cloud model they use now. Stored as a timestamp with that provider and
 * model; the gateway (`resolveModelForUser`) refuses every cloud call whose
 * target is not exactly the consented one, so choosing another model in
 * Settings asks again.
 *
 * `shown` is the provider and model the dialog named. The grant applies only
 * while that is still this person's model: a dialog left open while they
 * chose another one in Settings (or while someone else signed in, which the
 * session lookup already refuses) must not consent to a provider nobody saw.
 *
 * Idempotent: re-calling for the consented target does not move the timestamp
 * forward.
 */
export async function grantCloudLlmConsentAction(shown: ShownModel): Promise<ActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const existing = await db.query.users.findFirst({ where: eq(users.id, session.userId) });
  if (!existing) return { ok: false, error: "userNotFound" };
  const current = resolveProvider({ provider: existing.llmProvider, model: existing.llmModel });
  if (current.provider !== shown?.provider || current.model !== shown?.model) {
    return { ok: false, error: "providerChanged" };
  }
  if (consentCovers(existing, current)) {
    return { ok: true };
  }
  // Records the target it checked, so the gateway can hold every later call
  // to it. Only while the stored choice is still the one just compared: a
  // Settings save in another tab between the check and this write changes no
  // row.
  const granted = await db
    .update(users)
    .set({
      cloudLlmConsentAt: new Date(),
      cloudLlmConsentProvider: current.provider,
      cloudLlmConsentModel: current.model,
    })
    .where(
      and(
        eq(users.id, session.userId),
        sameOrNull(users.llmProvider, existing.llmProvider),
        sameOrNull(users.llmModel, existing.llmModel),
      ),
    )
    .returning({ id: users.id });
  if (granted.length === 0) return { ok: false, error: "providerChanged" };
  revalidatePath("/advisor");
  return { ok: true };
}

/** `column = value`, where a null value matches only a null column. */
function sameOrNull(column: SQLiteColumn, value: string | null): SQL {
  return value === null ? isNull(column) : eq(column, value);
}

/**
 * Take back the user's cloud consent. With `shown` (the model a Settings page
 * named), only a consent for exactly that model: one given since for another
 * model, in another tab, stays, and the page is told to look again
 * ("providerChanged"). Already revoked counts as done.
 */
export async function revokeCloudLlmConsentAction(shown?: ShownModel): Promise<ActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  const revoked = await db
    .update(users)
    .set({ cloudLlmConsentAt: null, cloudLlmConsentProvider: null, cloudLlmConsentModel: null })
    .where(
      shown
        ? and(
            eq(users.id, session.userId),
            eq(users.cloudLlmConsentProvider, shown.provider),
            eq(users.cloudLlmConsentModel, shown.model),
          )
        : eq(users.id, session.userId),
    )
    .returning({ id: users.id });
  if (revoked.length === 0) {
    const [current] = await db
      .select({ at: users.cloudLlmConsentAt })
      .from(users)
      .where(eq(users.id, session.userId));
    if (current?.at != null) return { ok: false, error: "providerChanged" };
  }
  revalidatePath("/advisor");
  return { ok: true };
}

export interface ProviderState {
  provider: "ollama" | "anthropic" | "openai" | "google";
  model: string;
  isLocal: boolean;
  consentNeeded: boolean;
}

export async function getAdvisorProviderStateAction(): Promise<ProviderState> {
  const session = await getCurrentSession();
  let u: typeof users.$inferSelect | undefined;
  if (session) {
    u = await db.query.users.findFirst({ where: eq(users.id, session.userId) });
  }
  const prefs = u ? { provider: u.llmProvider, model: u.llmModel } : undefined;
  const info = resolveProvider(prefs);
  const consentNeeded = !info.isLocal && !!session && !(u && consentCovers(u, info));
  return {
    provider: info.provider,
    model: info.model,
    isLocal: info.isLocal,
    consentNeeded,
  };
}
