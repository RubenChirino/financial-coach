import "server-only";

import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, balanceHistory, transactions } from "@/db/schema";
import { type BalancePoint, buildBalanceSeries, utcDay } from "./series";

export interface AccountSeries {
  accountId: number;
  /** The account's own currency: balances are not converted. */
  currency: string;
  points: BalancePoint[];
  /** True when any point was worked out from transactions. */
  approximate: boolean;
}

const DAY_MS = 86_400_000;

/**
 * Daily balance series for the user's accounts over the last `days` days
 * (default 90, at most 730), keyed by account id.
 *
 * Stored snapshots (`balance_history`) are used where they exist; before the
 * first one, and on days without one, the balance is worked back from each
 * day's transactions, transfers included, since they move real money between
 * accounts. Two queries, however many accounts.
 */
export async function getAccountSeries(
  userId: number,
  opts?: { days?: number; accountIds?: readonly number[]; now?: Date },
): Promise<Map<number, AccountSeries>> {
  const days = Math.max(2, Math.min(opts?.days ?? 90, 730));
  const now = opts?.now ?? new Date();
  const today = utcDay(now);
  const from = utcDay(now.getTime() - (days - 1) * DAY_MS);
  const since = new Date(`${from}T00:00:00Z`);

  const ids = opts?.accountIds;
  const accRows = await db
    .select({ id: accounts.id, balanceCents: accounts.balanceCents, currency: accounts.currency })
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, userId),
        ids && ids.length > 0 ? inArray(accounts.id, [...ids]) : undefined,
      ),
    );
  const out = new Map<number, AccountSeries>();
  if (accRows.length === 0) return out;
  const accountIds = accRows.map((a) => a.id);

  const day = (col: typeof balanceHistory.capturedAt | typeof transactions.bookingDate) =>
    sql<string>`strftime('%Y-%m-%d', ${col} / 1000, 'unixepoch')`;
  const [snapRows, netRows] = await Promise.all([
    db
      .select({
        accountId: balanceHistory.accountId,
        day: day(balanceHistory.capturedAt),
        balanceCents: balanceHistory.balanceCents,
      })
      .from(balanceHistory)
      .where(
        and(
          eq(balanceHistory.userId, userId),
          inArray(balanceHistory.accountId, accountIds),
          gte(balanceHistory.capturedAt, since),
        ),
      )
      // Ascending, so the last row of a day wins below.
      .orderBy(asc(balanceHistory.capturedAt), asc(balanceHistory.id)),
    db
      .select({
        accountId: transactions.accountId,
        day: day(transactions.bookingDate),
        net: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          inArray(transactions.accountId, accountIds),
          gte(transactions.bookingDate, since),
        ),
      )
      .groupBy(transactions.accountId, day(transactions.bookingDate)),
  ]);

  const snaps = new Map<number, Map<string, number>>();
  for (const r of snapRows) {
    const m = snaps.get(r.accountId) ?? new Map<string, number>();
    m.set(String(r.day), Number(r.balanceCents));
    snaps.set(r.accountId, m);
  }
  const nets = new Map<number, Map<string, number>>();
  for (const r of netRows) {
    const m = nets.get(r.accountId) ?? new Map<string, number>();
    m.set(String(r.day), Number(r.net) || 0);
    nets.set(r.accountId, m);
  }

  for (const a of accRows) {
    const points = buildBalanceSeries({
      currentBalanceCents: a.balanceCents,
      snapshots: snaps.get(a.id) ?? new Map(),
      dailyNet: nets.get(a.id) ?? new Map(),
      from,
      today,
    });
    out.set(a.id, {
      accountId: a.id,
      currency: a.currency.toUpperCase(),
      points,
      approximate: points.some((p) => p.approximate),
    });
  }
  return out;
}
