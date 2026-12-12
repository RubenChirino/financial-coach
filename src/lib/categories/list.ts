import "server-only";

import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { budgets, categories, transactions } from "@/db/schema";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import { type CurrencySums, targetInHome, totalsInHome } from "@/lib/transactions/totals";

export interface CategoryWithSpend {
  id: number;
  slug: string;
  nameEs: string;
  nameEn: string;
  icon: string;
  color: string;
  /** In the home currency; null without a budget, or while its currency has no rate. */
  budgetMonthlyCents: number | null;
  /** The budget as it was typed; null without one. */
  budgetSet: { cents: number; currency: string } | null;
  sortOrder: number;
  /** In the user's home currency, like the budget it is compared with. */
  spentThisMonthCents: number;
  txCount: number;
  /** Currencies left out of `spentThisMonthCents` because no exchange rate is stored yet. */
  unconverted: string[];
}

function monthStart(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

/**
 * Every category with this month's spending, in the user's home currency:
 * summed per currency in SQL, then each sum converted at the latest stored
 * rate. A currency without a rate is left out and listed in `unconverted`.
 */
export async function listCategoriesWithSpend(
  userId: number,
  /** The caller's clock, so its other figures are for the same month. */
  now: Date = new Date(),
  /** The caller's home currency, so its labels match these amounts. */
  homeCurrency?: string,
): Promise<CategoryWithSpend[]> {
  const { start, end } = monthStart(now);
  const [home, rows] = await Promise.all([
    homeCurrency ?? homeCurrencyOf(userId),
    db
      .select({
        id: categories.id,
        slug: categories.slug,
        nameEs: categories.nameEs,
        nameEn: categories.nameEn,
        icon: categories.icon,
        color: categories.color,
        budgetCents: budgets.monthlyCents,
        budgetCurrency: budgets.currency,
        sortOrder: categories.sortOrder,
        // NULL for a category with no transactions this month.
        currency: transactions.currency,
        spentThisMonthCents: sql<number>`coalesce(sum(case when ${transactions.amountCents} < 0 and ${transactions.bookingDate} >= ${start.getTime()} and ${transactions.bookingDate} < ${end.getTime()} then -${transactions.amountCents} else 0 end), 0)`,
        txCount: sql<number>`count(case when ${transactions.bookingDate} >= ${start.getTime()} and ${transactions.bookingDate} < ${end.getTime()} then 1 else null end)`,
      })
      .from(categories)
      .leftJoin(
        transactions,
        and(
          eq(transactions.categoryId, categories.id),
          eq(transactions.userId, userId),
          gte(transactions.bookingDate, start),
          lt(transactions.bookingDate, end),
          isNull(transactions.transferGroupId),
        ),
      )
      .leftJoin(budgets, and(eq(budgets.categoryId, categories.id), eq(budgets.userId, userId)))
      .groupBy(categories.id, transactions.currency)
      .orderBy(categories.sortOrder, categories.nameEs),
  ]);
  const rates = await syncedHomeRates(
    rows.flatMap((r) => [r.currency, r.budgetCurrency].filter((c) => c !== null)),
    home,
  );

  // One row per category and currency, in category order → one per category.
  const byId = new Map<
    number,
    { row: (typeof rows)[number]; sums: CurrencySums[]; count: number }
  >();
  for (const r of rows) {
    const c = byId.get(r.id) ?? { row: r, sums: [], count: 0 };
    c.count += Number(r.txCount) || 0;
    if (r.currency) {
      c.sums.push({
        currency: r.currency,
        inCents: 0,
        outCents: Number(r.spentThisMonthCents) || 0,
      });
    }
    byId.set(r.id, c);
  }
  return [...byId.values()].map(({ row: r, sums, count }) => {
    const totals = totalsInHome(sums, rates, home);
    const budgetSet =
      r.budgetCents && r.budgetCurrency
        ? { cents: r.budgetCents, currency: r.budgetCurrency.toUpperCase() }
        : null;
    return {
      id: r.id,
      slug: r.slug,
      nameEs: r.nameEs,
      nameEn: r.nameEn,
      icon: r.icon,
      color: r.color,
      budgetMonthlyCents:
        budgetSet && targetInHome(budgetSet.cents, budgetSet.currency, rates, home),
      budgetSet,
      sortOrder: r.sortOrder,
      spentThisMonthCents: totals.outCents,
      txCount: count,
      unconverted: totals.unconverted,
    };
  });
}
