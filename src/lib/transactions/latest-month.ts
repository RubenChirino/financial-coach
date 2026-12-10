import "server-only";

import { eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { transactions } from "@/db/schema";
import { monthOffsetOf } from "@/lib/dates";

/**
 * How many months back the user's most recent transaction is, as a
 * non-positive offset for `monthRange` (0 = this month has data, -2 = the
 * latest data is two months old). 0 when there are no transactions, or the
 * latest is this month or later.
 *
 * Month views, the coach's snapshot and the monthly recap anchor to it, so a
 * one-off import of older statements (or the guest sample) still shows
 * content instead of an empty current month.
 */
export async function latestDataMonthOffset(
  userId: number,
  now: Date = new Date(),
): Promise<number> {
  const rows = await db
    .select({ latest: sql<number | null>`max(${transactions.bookingDate})` })
    .from(transactions)
    .where(eq(transactions.userId, userId));
  const ms = rows[0]?.latest;
  if (ms == null) return 0;
  return monthOffsetOf(new Date(Number(ms)), now);
}
