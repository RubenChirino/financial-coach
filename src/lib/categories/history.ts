import "server-only";

import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { transactions } from "@/db/schema";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import { monthRange } from "@/lib/dates";
import { type CurrencySums, totalsInHome } from "@/lib/transactions/totals";

export interface CategoryMonth {
  /** "YYYY-MM". */
  month: string;
  spentCents: number;
  /** Currencies left out of `spentCents` because no exchange rate is stored yet. */
  unconverted: string[];
}

/**
 * One category's spending in each of the last `months` months, this one
 * included, oldest first and in the home currency. Transfers are left out.
 * `current` is this month as already shown elsewhere on the page: it is used
 * as is, so a rate stored in between can't make the two disagree. It must
 * come from the same `now`, so it is the same month.
 */
export async function getCategoryHistory(
  userId: number,
  categoryId: number,
  {
    months = 6,
    now = new Date(),
    current,
    home: homeCurrency,
  }: {
    months?: number;
    now?: Date;
    current?: Pick<CategoryMonth, "spentCents" | "unconverted">;
    /** The caller's home currency, so its labels match these amounts. */
    home?: string;
  } = {},
): Promise<CategoryMonth[]> {
  const ranges = Array.from({ length: months }, (_, i) => monthRange(i - months + 1, now));
  const month = sql<string>`strftime('%Y-%m', ${transactions.bookingDate} / 1000, 'unixepoch')`;
  const [home, rows] = await Promise.all([
    homeCurrency ?? homeCurrencyOf(userId),
    db
      .select({
        month,
        currency: transactions.currency,
        cents: sql<number>`coalesce(sum(-${transactions.amountCents}), 0)`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.categoryId, categoryId),
          gte(transactions.bookingDate, monthRange(1 - months, now).start),
          lt(transactions.bookingDate, monthRange(0, now).end),
          lt(transactions.amountCents, 0),
          isNull(transactions.transferGroupId),
        ),
      )
      .groupBy(month, transactions.currency),
  ]);
  const rates = await syncedHomeRates(
    rows.map((r) => r.currency),
    home,
  );
  const thisMonth = ranges[ranges.length - 1]?.label;
  return ranges.map(({ label }) => {
    if (current && label === thisMonth) {
      return { month: label, spentCents: current.spentCents, unconverted: current.unconverted };
    }
    const sums: CurrencySums[] = rows
      .filter((r) => r.month === label)
      .map((r) => ({ currency: r.currency, inCents: 0, outCents: Number(r.cents) || 0 }));
    const totals = totalsInHome(sums, rates, home);
    return { month: label, spentCents: totals.outCents, unconverted: totals.unconverted };
  });
}
