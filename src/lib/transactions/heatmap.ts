import "server-only";

import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, transactions } from "@/db/schema";
import { ensureFxRates, homeCurrencyOf, homeRates } from "@/lib/accounts/balances";

export interface HeatmapDay {
  /** 1-indexed day of the month. */
  day: number;
  spentCents: number;
  receivedCents: number;
}

export interface HeatmapMonth {
  /** 0-indexed month (0 = January). */
  month: number;
  /** Always sized to the number of days in the month. */
  days: HeatmapDay[];
  totalSpentCents: number;
  totalReceivedCents: number;
  /** received − spent. Positive = saved, negative = overspent. */
  netCents: number;
}

export interface SpendingHeatmap {
  year: number;
  /** The home currency: every amount is converted into it. */
  currency: string;
  months: HeatmapMonth[];
  /** Currencies left out because no exchange rate is stored for them yet. */
  unconverted: string[];
  /** Years that have at least one transaction, ascending. Drives navigation. */
  availableYears: number[];
}

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

/**
 * Aggregate the year's transactions into a per-day and per-month heatmap shape.
 * Scoped to `userId` so each user only ever sees their own spending.
 *
 * Pass `"auto"` to pick the most recent year that has transactions (falling back
 * to the current year if the table is empty).
 */
export async function getSpendingHeatmap(
  userId: number,
  yearArg: number | "auto",
): Promise<SpendingHeatmap> {
  const availableYears = await getYearsWithTransactions(userId);
  const currentYear = new Date().getUTCFullYear();
  const year =
    yearArg === "auto"
      ? availableYears.length > 0
        ? Math.max(...availableYears)
        : currentYear
      : yearArg;
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));

  const rows = await db
    .select({
      ts: transactions.bookingDate,
      amount: transactions.amountCents,
      currency: transactions.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(transactions.userId, userId),
        gte(transactions.bookingDate, start),
        lt(transactions.bookingDate, end),
        // Internal transfers aren't spending or income — keep them off the map.
        isNull(transactions.transferGroupId),
      ),
    );

  const home = await homeCurrencyOf(userId);
  const currencies = [...new Set(rows.map((r) => r.currency.toUpperCase()))];
  await ensureFxRates(currencies, home);
  const rates = await homeRates(currencies, home);
  const unconverted = new Set<string>();

  const months: HeatmapMonth[] = Array.from({ length: 12 }, (_, m) => ({
    month: m,
    days: Array.from({ length: daysInMonth(year, m) }, (_, d) => ({
      day: d + 1,
      spentCents: 0,
      receivedCents: 0,
    })),
    totalSpentCents: 0,
    totalReceivedCents: 0,
    netCents: 0,
  }));

  for (const r of rows) {
    const ccy = r.currency.toUpperCase();
    const rate = ccy === home.toUpperCase() ? 1 : rates[ccy];
    if (rate === undefined) {
      unconverted.add(ccy);
      continue;
    }
    const amount = Math.round(r.amount * rate);
    const d = new Date(r.ts);
    const m = d.getUTCMonth();
    const day = d.getUTCDate();
    const month = months[m];
    if (!month) continue;
    const cell = month.days[day - 1];
    if (!cell) continue;
    if (amount < 0) {
      const out = -amount;
      cell.spentCents += out;
      month.totalSpentCents += out;
    } else {
      cell.receivedCents += amount;
      month.totalReceivedCents += amount;
    }
  }

  for (const m of months) m.netCents = m.totalReceivedCents - m.totalSpentCents;

  return {
    year,
    currency: home.toUpperCase(),
    months,
    unconverted: [...unconverted],
    availableYears,
  };
}

async function getYearsWithTransactions(userId: number): Promise<number[]> {
  const year = sql<number>`cast(strftime('%Y', ${transactions.bookingDate} / 1000, 'unixepoch') as integer)`;
  const rows = await db
    .selectDistinct({ year })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(transactions.userId, userId));
  return rows.map((r) => Number(r.year)).sort((a, b) => a - b);
}
