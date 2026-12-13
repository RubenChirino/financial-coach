import "server-only";

import { and, asc, eq, gte } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, balanceHistory } from "@/db/schema";

/** Start of the current UTC day. */
function startOfTodayUTC(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Snapshot every account's current balance into `balance_history`, at most once
 * per account per UTC day. Idempotent within a day — calling it repeatedly (on
 * each sync, manual edit, or cron tick) only writes the first time that day, so
 * the series stays one-point-per-day. An account whose currency was edited
 * since today's last snapshot gets another: readers only use the ones in the
 * account's current currency, and would have no record of it otherwise.
 *
 * Returns the number of snapshot rows written.
 */
export async function snapshotBalances(userId: number): Promise<number> {
  const todayStart = startOfTodayUTC();

  const accRows = await db
    .select({
      id: accounts.id,
      balanceCents: accounts.balanceCents,
      currency: accounts.currency,
    })
    .from(accounts)
    .where(eq(accounts.userId, userId));
  if (accRows.length === 0) return 0;

  // Which of this user's accounts already have a snapshot today?
  const todays = await db
    .select({ accountId: balanceHistory.accountId, currency: balanceHistory.currency })
    .from(balanceHistory)
    .where(and(eq(balanceHistory.userId, userId), gte(balanceHistory.capturedAt, todayStart)))
    .orderBy(asc(balanceHistory.capturedAt), asc(balanceHistory.id));
  // Ascending, so each account's last snapshot of the day wins.
  const already = new Map(todays.map((r) => [r.accountId, r.currency.toUpperCase()]));

  const toInsert = accRows
    .filter((a) => already.get(a.id) !== a.currency.toUpperCase())
    .map((a) => ({
      userId,
      accountId: a.id,
      balanceCents: a.balanceCents,
      currency: a.currency,
    }));
  if (toInsert.length === 0) return 0;

  await db.insert(balanceHistory).values(toInsert);
  return toInsert.length;
}
