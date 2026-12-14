"use server";

import { and, eq, isNull, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { getCurrentSession } from "@/lib/auth/session";
import { resolveProvider } from "@/lib/llm/provider";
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
 * Record the user's one-time consent to send (redacted) financial summaries to
 * a cloud LLM provider. Stored as a timestamp; the chat route gates on this
 * being non-null when `LLM_PROVIDER` is anything other than `ollama`.
 *
 * `shown` is the provider and model the dialog named. The grant applies only
 * while that is still this person's model: a dialog left open while they
 * chose another one in Settings (or while someone else signed in, which the
 * session lookup already refuses) must not consent to a provider nobody saw.
 *
 * Idempotent: re-calling does not move the timestamp forward.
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
  if (existing.cloudLlmConsentAt) {
    return { ok: true };
  }
  // Only while the stored choice is still the one just compared: a Settings
  // save in another tab between the check and this write changes no row.
  const granted = await db
    .update(users)
    .set({ cloudLlmConsentAt: new Date() })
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

export async function revokeCloudLlmConsentAction(): Promise<ActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  await db.update(users).set({ cloudLlmConsentAt: null }).where(eq(users.id, session.userId));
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
  const consentNeeded = !info.isLocal && !!session && !u?.cloudLlmConsentAt;
  return {
    provider: info.provider,
    model: info.model,
    isLocal: info.isLocal,
    consentNeeded,
  };
}
