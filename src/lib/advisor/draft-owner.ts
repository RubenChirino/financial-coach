import "server-only";

import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { getUser } from "@/lib/auth/user";
import { env } from "@/lib/env";

/**
 * Whose unsent Coach questions a browser tab keeps (see
 * `src/app/(app)/advisor/draft.ts`). Not the bare user id: restoring an older
 * database hands an id out again, and a newly added person must never find
 * the question of someone who had that id before. The id together with the
 * moment the person was created names one person only; the HMAC keeps both
 * out of the page.
 */
export function draftOwner(person: { id: number; createdAt: Date }): string {
  return createHmac("sha256", env().APP_SECRET)
    .update(`advisor-draft-owner:${person.id}:${person.createdAt.getTime()}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * The draft owner of the page's person. Unsent questions are kept per person
 * on a local install only: none for a guest or in OAuth mode.
 */
export async function draftOwnerFor(session: { isGuest?: boolean }): Promise<string | null> {
  if (env().AUTH_MODE === "oauth" || session.isGuest) return null;
  const user = await getUser();
  return user ? draftOwner(user) : null;
}

/**
 * The owners of every person on this install. A tab drops the drafts of
 * anyone else (`DraftJanitor`): someone removed, or wiped with the install,
 * leaves no question behind in a browser.
 */
export async function liveDraftOwners(): Promise<string[]> {
  const rows = await db
    .select({ id: users.id, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.isGuest, false));
  return rows.map(draftOwner);
}
