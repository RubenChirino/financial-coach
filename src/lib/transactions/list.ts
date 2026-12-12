import "server-only";

import { and, desc, eq, inArray, lt, or, type SQL, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, categories, institutions, requisitions, transactions } from "@/db/schema";
import { ensureFxRates, homeCurrencyOf, homeRates } from "@/lib/accounts/balances";
import { searchForms } from "./search-match";
import { type HomeTotals, totalsInHome } from "./totals";

export interface TransactionRow {
  id: number;
  bookingDate: Date;
  amountCents: number;
  currency: string;
  merchantName: string | null;
  rawDescription: string;
  categoryId: number | null;
  categorySlug: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  categoryNameEs: string | null;
  categoryNameEn: string | null;
  needsReview: boolean;
  accountName: string;
  ibanLast4: string | null;
  institutionName: string;
  /** Non-null when this row is one leg of a detected internal transfer. */
  transferGroupId: string | null;
}

const PAGE_SIZE = 50;

/**
 * Keyset cursor: the LAST row of the page just returned. The next page holds
 * the rows strictly after it in `(booking_date DESC, id DESC)` order, so a
 * cursor never repeats or skips a row even when many rows share a date.
 */
export interface TransactionCursor {
  bookingDate: number;
  id: number;
}

/** Server-side filters. Every page of one listing must use the same set. */
export interface TransactionFilters {
  accountId?: number;
  categoryId?: number;
  needsReviewOnly?: boolean;
  /** Search across merchant name and raw description (case-insensitive). */
  query?: string;
  /** Only these calendar days (YYYY-MM-DD, UTC). */
  dates?: string[];
}

/**
 * The owner plus every row filter. Shared by the listing and its totals, so
 * both cover exactly the same rows.
 */
export interface TransactionScope extends TransactionFilters {
  /** Owner whose transactions to read — every query is scoped to this user. */
  userId: number;
}

/** Escape LIKE's wildcards (and the escape character itself) with a backslash. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** WHERE conditions for one user's transactions under the given filters. */
function transactionConditions(opts: TransactionScope): SQL[] {
  const conds: SQL[] = [eq(transactions.userId, opts.userId)];
  if (opts.accountId) conds.push(eq(transactions.accountId, opts.accountId));
  if (opts.categoryId) conds.push(eq(transactions.categoryId, opts.categoryId));
  if (opts.needsReviewOnly) conds.push(eq(transactions.needsReview, true));
  if (opts.query?.trim()) {
    // `%` and `_` the user types are literal characters, as in the list's
    // own quick search, not LIKE wildcards. Each form of the term (see
    // `searchForms`) in each field, as the list's quick search does.
    const patterns = searchForms(opts.query).map((f) => `%${escapeLike(f)}%`);
    conds.push(
      or(
        ...patterns.flatMap((pattern) => [
          sql`lower(${transactions.merchantName}) LIKE ${pattern} ESCAPE '\\'`,
          sql`lower(${transactions.rawDescription}) LIKE ${pattern} ESCAPE '\\'`,
        ]),
      ) ?? sql`1=1`,
    );
  }
  if (opts.dates?.length) {
    // Match rows whose booking_date falls on one of the selected UTC calendar days.
    conds.push(
      inArray(
        sql<string>`strftime('%Y-%m-%d', datetime(${transactions.bookingDate} / 1000, 'unixepoch'))`,
        opts.dates,
      ),
    );
  }
  return conds;
}

export async function listTransactions(
  opts: TransactionScope & {
    cursor?: TransactionCursor | null;
    limit?: number;
  },
): Promise<{ rows: TransactionRow[]; nextCursor: TransactionCursor | null }> {
  const conds = transactionConditions(opts);
  if (opts?.cursor) {
    // Strict row comparison: (booking_date, id) < (cursor.date, cursor.id).
    const cursorDate = new Date(opts.cursor.bookingDate);
    conds.push(
      or(
        lt(transactions.bookingDate, cursorDate),
        and(eq(transactions.bookingDate, cursorDate), lt(transactions.id, opts.cursor.id)),
      ) ?? sql`1=1`,
    );
  }

  const where = conds.length ? and(...conds) : undefined;

  const rows = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amountCents: transactions.amountCents,
      currency: transactions.currency,
      merchantName: transactions.merchantName,
      rawDescription: transactions.rawDescription,
      needsReview: transactions.needsReview,
      transferGroupId: transactions.transferGroupId,
      categoryId: categories.id,
      categorySlug: categories.slug,
      categoryIcon: categories.icon,
      categoryColor: categories.color,
      categoryNameEs: categories.nameEs,
      categoryNameEn: categories.nameEn,
      accountName: accounts.name,
      ibanLast4: accounts.ibanLast4,
      institutionName: institutions.name,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(requisitions, eq(requisitions.id, accounts.requisitionId))
    .innerJoin(institutions, eq(institutions.id, requisitions.institutionId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(where)
    .orderBy(desc(transactions.bookingDate), desc(transactions.id))
    .limit((opts?.limit ?? PAGE_SIZE) + 1);

  const pageSize = opts?.limit ?? PAGE_SIZE;
  const slice = rows.slice(0, pageSize);
  // A row beyond the page means more exist; the cursor is the page's last row.
  const last = slice.at(-1);
  const nextCursor =
    rows.length > pageSize && last
      ? { bookingDate: last.bookingDate.getTime(), id: last.id }
      : null;

  return { rows: slice, nextCursor };
}

export interface TransactionTotals extends HomeTotals {
  /** Rows the filters match, transfers included. */
  count: number;
  /**
   * The rates the totals used, per foreign currency (units of the home
   * currency per unit), so the view converts its quick-filter totals the
   * same way.
   */
  rates: Record<string, number>;
}

/**
 * Money in / out over EVERY row the filters match, not just the loaded page,
 * in the user's home currency. Sums are kept per currency and each one is
 * converted at the latest stored rate before they are added together.
 * Internal transfers (rows with a transfer group) are neither income nor
 * spending, so they are left out, as in the list's own totals.
 */
export async function getTransactionTotals(opts: TransactionScope): Promise<TransactionTotals> {
  const [home, rows] = await Promise.all([
    homeCurrencyOf(opts.userId),
    db
      .select({
        currency: transactions.currency,
        count: sql<number>`count(*)`,
        inCents: sql<number>`coalesce(sum(case when ${transactions.transferGroupId} is null and ${transactions.amountCents} > 0 then ${transactions.amountCents} else 0 end), 0)`,
        outCents: sql<number>`coalesce(sum(case when ${transactions.transferGroupId} is null and ${transactions.amountCents} < 0 then -${transactions.amountCents} else 0 end), 0)`,
      })
      .from(transactions)
      // Same joins as the listing, so a row the list can't show isn't counted.
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .innerJoin(requisitions, eq(requisitions.id, accounts.requisitionId))
      .innerJoin(institutions, eq(institutions.id, requisitions.institutionId))
      .where(and(...transactionConditions(opts)))
      .groupBy(transactions.currency),
  ]);
  // A currency with only transfers adds nothing: no rate to fetch for it.
  const currencies = rows
    .filter((r) => Number(r.inCents) !== 0 || Number(r.outCents) !== 0)
    .map((r) => r.currency);
  await ensureFxRates(currencies, home);
  const rates = await homeRates(currencies, home);
  const sums = rows.map((r) => ({
    currency: r.currency,
    inCents: Number(r.inCents),
    outCents: Number(r.outCents),
  }));
  const count = rows.reduce((n, r) => n + Number(r.count), 0);
  return { ...totalsInHome(sums, rates, home), rates, count };
}

export async function getTransactionStats(userId: number) {
  const result = await db
    .select({
      count: sql<number>`count(*)`,
      needsReview: sql<number>`sum(case when ${transactions.needsReview} then 1 else 0 end)`,
    })
    .from(transactions)
    .where(eq(transactions.userId, userId));
  return result[0] ?? { count: 0, needsReview: 0 };
}
