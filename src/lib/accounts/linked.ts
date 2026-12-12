import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, requisitions } from "@/db/schema";

/**
 * Whether the user has an account linked through `provider`: a sync without
 * the provider's keys then failed, rather than having nothing to do.
 */
export async function hasLinkedAccounts(
  userId: number,
  provider: "gocardless" | "truelayer",
): Promise<boolean> {
  const [row] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .innerJoin(requisitions, eq(accounts.requisitionId, requisitions.id))
    .where(
      and(
        eq(requisitions.userId, userId),
        eq(requisitions.status, "linked"),
        eq(requisitions.provider, provider),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** A sync pass with nothing linked to sync. */
export const NOTHING_LINKED = { inserted: 0, skipped: 0, accounts: 0, failed: 0, ruleMatched: 0 };
