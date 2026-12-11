import "server-only";

import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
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
  /**
   * The first day in the window with a snapshot or a transaction, or the
   * window's first day when there are older ones; today when there is none.
   * Earlier points only repeat that day's balance, so a chart that starts
   * before it shows a flat line nobody recorded.
   */
  knownFrom: string;
  /**
   * Some earlier points are wrong: a payment in another currency moved the
   * balance by an amount that can't be worked back, and no snapshot says what
   * the balance was before it.
   */
  mixedCurrency: boolean;
  /** From this day on no point is wrong in that way; `knownFrom` or later. */
  reliableFrom: string;
}

const DAY_MS = 86_400_000;

/**
 * Daily balance series for the user's accounts over the last `days` days
 * (default 90, at most 730), keyed by account id.
 *
 * Stored snapshots (`balance_history`) are used where they exist; before the
 * first one, and on days without one, the balance is worked back from each
 * day's transactions, transfers included, since they move real money between
 * accounts. Snapshots and payments in a currency other than the account's
 * are left out. A fixed number of queries, however many accounts.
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
  const [snapRows, netRows, older] = await Promise.all([
    db
      .select({
        accountId: balanceHistory.accountId,
        day: day(balanceHistory.capturedAt),
        balanceCents: balanceHistory.balanceCents,
        currency: balanceHistory.currency,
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
        currency: transactions.currency,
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
      .groupBy(transactions.accountId, day(transactions.bookingDate), transactions.currency),
    accountsWithOlderRecords(userId, accountIds, since),
  ]);

  const { snaps, nets, mixed } = byAccountDay(accRows, snapRows, netRows);

  for (const a of accRows) {
    const snapshots = snaps.get(a.id) ?? new Map<string, number>();
    const dailyNet = nets.get(a.id) ?? new Map<string, number>();
    const points = buildBalanceSeries({
      currentBalanceCents: a.balanceCents,
      snapshots,
      dailyNet,
      from,
      today,
    });
    const unknowable = [...(mixed.get(a.id) ?? [])].filter(
      // Points are worked back through a day from its end to the day before,
      // and none lies past today.
      (day) =>
        day > from &&
        day <= today &&
        !snapshots.has(utcDay(Date.parse(`${day}T00:00:00Z`) - DAY_MS)),
    );
    const knownFrom = older.has(a.id)
      ? from
      : [...snapshots.keys(), ...dailyNet.keys()].reduce((a, b) => (b < a ? b : a), today);
    out.set(a.id, {
      accountId: a.id,
      currency: a.currency.toUpperCase(),
      points,
      mixedCurrency: unknowable.length > 0,
      approximate: mixed.has(a.id) || points.some((p) => p.approximate),
      knownFrom,
      reliableFrom: unknowable.reduce((a, b) => (b > a ? b : a), knownFrom),
    });
  }
  return out;
}

/** The accounts with a snapshot or a transaction before `since`, in their own currency. */
async function accountsWithOlderRecords(
  userId: number,
  accountIds: readonly number[],
  since: Date,
): Promise<Set<number>> {
  const [snaps, txns] = await Promise.all([
    db
      .selectDistinct({ id: balanceHistory.accountId })
      .from(balanceHistory)
      .innerJoin(accounts, eq(accounts.id, balanceHistory.accountId))
      .where(
        and(
          eq(balanceHistory.userId, userId),
          inArray(balanceHistory.accountId, [...accountIds]),
          lt(balanceHistory.capturedAt, since),
          sql`upper(${balanceHistory.currency}) = upper(${accounts.currency})`,
        ),
      ),
    db
      .selectDistinct({ id: transactions.accountId })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(
        and(
          eq(transactions.userId, userId),
          inArray(transactions.accountId, [...accountIds]),
          lt(transactions.bookingDate, since),
          sql`upper(${transactions.currency}) = upper(${accounts.currency})`,
        ),
      ),
  ]);
  return new Set([...snaps, ...txns].map((r) => r.id));
}

/**
 * Snapshots and daily transaction sums keyed by account and day. Only amounts
 * in the account's own currency can be added to its balance: a snapshot taken
 * before its currency was edited, or a payment in another currency, is
 * skipped, and `mixed` gives the days each account had such payments.
 */
function byAccountDay(
  accRows: readonly { id: number; currency: string }[],
  snapRows: readonly { accountId: number; day: string; balanceCents: number; currency: string }[],
  netRows: readonly { accountId: number; day: string; currency: string; net: number }[],
) {
  const ccyOf = new Map(accRows.map((a) => [a.id, a.currency.toUpperCase()]));
  const mixed = new Map<number, Set<string>>();
  const snaps = new Map<number, Map<string, number>>();
  for (const r of snapRows) {
    if (r.currency.toUpperCase() !== ccyOf.get(r.accountId)) continue;
    const m = snaps.get(r.accountId) ?? new Map<string, number>();
    m.set(String(r.day), Number(r.balanceCents));
    snaps.set(r.accountId, m);
  }
  const nets = new Map<number, Map<string, number>>();
  for (const r of netRows) {
    const net = Number(r.net) || 0;
    if (r.currency.toUpperCase() !== ccyOf.get(r.accountId)) {
      if (net !== 0) {
        mixed.set(r.accountId, (mixed.get(r.accountId) ?? new Set()).add(String(r.day)));
      }
      continue;
    }
    const m = nets.get(r.accountId) ?? new Map<string, number>();
    m.set(String(r.day), (m.get(String(r.day)) ?? 0) + net);
    nets.set(r.accountId, m);
  }
  return { snaps, nets, mixed };
}
