import "server-only";

import { eq } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { getCurrentSession } from "./session";

/**
 * The user for the current request: strictly the session's own user, never
 * another user's row, and null without a session. (It used to fall back to
 * "the only user" before a session existed; a local install can now hold
 * several people, so the unlock path names the person instead — see
 * `getPersonForUnlock` in `./people.ts`.)
 *
 * Memoized per server render, like `getCurrentSession`: the shell and the page
 * share one row. A request that updates the user (settings) re-reads only on
 * the next request, after its revalidate.
 */
export const getUser = cache(async () => {
  const session = await getCurrentSession();
  if (!session) return null;
  const rows = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  return rows[0] ?? null;
});

/**
 * Whether ANY user has been provisioned — a global check, independent of the
 * session, used to gate first-run onboarding in local mode.
 */
export async function userExists(): Promise<boolean> {
  const rows = await db.select({ id: users.id }).from(users).limit(1);
  return rows.length > 0;
}

export async function updateUserCurrency(userId: number, currency: string): Promise<void> {
  await db.update(users).set({ currency, updatedAt: new Date() }).where(eq(users.id, userId));
}

export async function updateUserLlm(
  userId: number,
  llmProvider: "ollama" | "anthropic" | "openai" | "google",
  llmModel: string,
): Promise<void> {
  await db
    .update(users)
    .set({ llmProvider, llmModel, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

export async function updateUserHomeLocation(
  userId: number,
  homeCity: string | null,
  homeCountry: string,
): Promise<void> {
  await db
    .update(users)
    .set({ homeCity, homeCountry, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

export async function updateUserDigestOptIn(userId: number, optIn: boolean): Promise<void> {
  await db
    .update(users)
    .set({ digestEmailOptIn: optIn, updatedAt: new Date() })
    .where(eq(users.id, userId));
}
