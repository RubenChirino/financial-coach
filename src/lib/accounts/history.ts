import "server-only";

import { and, asc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, balanceHistory } from "@/db/schema";
import { loadFxTable } from "@/lib/investments/fx";
import { homeCurrencyOf } from "./balances";

/** Start of the current UTC day. */
function startOfTodayUTC(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Snapshot every account's current balance into `balance_history`, at most once
 * per account per UTC day. Idempotent within a day — calling it repeatedly (on
 * each sync, manual edit, or cron tick) only writes the first time that day, so
 * the series stays one-point-per-day.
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
    .select({ accountId: balanceHistory.accountId })
    .from(balanceHistory)
    .where(and(eq(balanceHistory.userId, userId), gte(balanceHistory.capturedAt, todayStart)));
  const already = new Set(todays.map((r) => r.accountId));

  const toInsert = accRows
    .filter((a) => !already.has(a.id))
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

export interface NetWorthPoint {
  /** UTC calendar day, "YYYY-MM-DD". */
  date: string;
  netCents: number;
  /**
   * False when a non-zero balance that day had no exchange rate on or before
   * it, so `netCents` leaves it out and understates (or overstates) the day.
   */
  complete: boolean;
}

export interface NetWorthSeries {
  points: NetWorthPoint[];
  currency: string;
}

/**
 * Net worth over time, one point per snapshot day, in the user's home
 * currency. Since `snapshotBalances` writes all of a user's accounts together,
 * summing each day's snapshot rows yields that day's net worth (liabilities
 * are stored negative, so the sum is already net of debts). Balances in
 * another currency are converted at that day's stored ECB rate; a day whose
 * foreign balance has no rate on or before it leaves that balance out and is
 * marked incomplete.
 * Returns chronological points within `days`.
 */
export async function getNetWorthSeries(
  userId: number,
  opts?: { days?: number },
): Promise<NetWorthSeries> {
  const days = Math.max(7, Math.min(opts?.days ?? 180, 730));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const day = sql<string>`strftime('%Y-%m-%d', datetime(${balanceHistory.capturedAt} / 1000, 'unixepoch'))`;

  const [home, rows] = await Promise.all([
    homeCurrencyOf(userId),
    db
      .select({
        day,
        currency: balanceHistory.currency,
        net: sql<number>`coalesce(sum(${balanceHistory.balanceCents}), 0)`,
      })
      .from(balanceHistory)
      .where(and(eq(balanceHistory.userId, userId), gte(balanceHistory.capturedAt, since)))
      .groupBy(day, balanceHistory.currency)
      .orderBy(asc(day)),
  ]);

  const foreign = new Set(rows.map((r) => r.currency.toUpperCase()).filter((c) => c !== home));
  const fx =
    foreign.size > 0
      ? await loadFxTable([home, ...foreign], since.toISOString().slice(0, 10))
      : null;

  const byDay = new Map<string, NetWorthPoint>();
  for (const r of rows) {
    const d = String(r.day);
    const net = Number(r.net) || 0;
    const ccy = r.currency.toUpperCase();
    const rate = ccy === home ? 1 : fx?.rate(ccy, home, d)?.rate;
    const point = byDay.get(d) ?? { date: d, netCents: 0, complete: true };
    if (rate === undefined) {
      if (net !== 0) point.complete = false;
    } else {
      point.netCents += Math.round(net * rate);
    }
    byDay.set(d, point);
  }

  return {
    points: [...byDay.values()],
    currency: home,
  };
}
