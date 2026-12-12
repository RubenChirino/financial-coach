import "server-only";

import { and, eq, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { categories, transactions } from "@/db/schema";
import { getMonthSummaries, type ReadAt } from "@/lib/dashboard/summary";
import { monthRange } from "@/lib/dates";
import { mean, median, stdDev } from "@/lib/stats";
import { homeCurrencyOf, homeRates } from "./balances";
import {
  buildMoneyFlow,
  cumulativeByDay,
  type FlowItem,
  type FlowLabels,
  type MoneyFlow,
} from "./flow";

/**
 * Income and spending over the last six complete months that have
 * transactions, in the home currency. Months with a currency that can't be
 * converted don't count. Investment sizing and the debt plan both read it.
 */

const HISTORY_MONTHS = 6;

export interface SpendingStats {
  monthsOfData: number;
  /**
   * Months with transactions left out because some amount had no exchange
   * rate. The figures below are from the other months, so they may miss
   * a high-spending one: callers qualify or drop what they derive from them.
   */
  monthsUnconverted: number;
  avgMonthlyExpenseCents: number;
  avgMonthlyIncomeCents: number;
  incomeCv: number | null;
  monthlySurplusCents: number;
}

export async function getSpendingStats(userId: number, at: ReadAt = {}): Promise<SpendingStats> {
  // A month with amounts in a currency that has no exchange rate is left out:
  // its totals miss that money, and counting it would read as spending zero.
  const withData = (await getMonthSummaries(userId, -HISTORY_MONTHS, -1, at)).filter(
    (m) => m.txCount > 0,
  );
  const months = withData.filter((m) => m.unconverted.length === 0);
  const incomes = months.map((m) => m.incomeCents);
  const avgIncome = mean(incomes);
  return {
    monthsOfData: months.length,
    monthsUnconverted: withData.length - months.length,
    avgMonthlyExpenseCents: Math.round(mean(months.map((m) => -m.expenseCents))),
    avgMonthlyIncomeCents: Math.round(avgIncome),
    incomeCv: months.length >= 2 && avgIncome > 0 ? stdDev(incomes) / avgIncome : null,
    monthlySurplusCents: months.length > 0 ? Math.round(median(months.map((m) => m.netCents))) : 0,
  };
}

/**
 * Months of spending the emergency money covers: emergency-purpose balances
 * over the average monthly spend. Null without any spending history.
 */
export function emergencyMonths(
  emergencyCents: number,
  avgMonthlyExpenseCents: number,
): number | null {
  if (avgMonthlyExpenseCents <= 0) return null;
  return Math.max(0, emergencyCents) / avgMonthlyExpenseCents;
}

/**
 * Converts per-currency sums to the home currency at the latest stored rate.
 * Sums in a currency without a rate are left out and counted.
 */
async function toHome(
  userId: number,
  rows: readonly { currency: string; cents: number }[],
  homeCurrency?: string,
): Promise<{ home: string; convert: (cents: number, currency: string) => number | null }> {
  const home = homeCurrency ?? (await homeCurrencyOf(userId));
  const rates = await homeRates(
    rows.map((r) => r.currency),
    home,
  );
  return {
    home,
    convert: (cents, currency) => {
      const ccy = currency.toUpperCase();
      if (ccy === home) return cents;
      const rate = rates[ccy];
      return rate === undefined ? null : Math.round(cents * rate);
    },
  };
}

/** Spending only: outflows that are not transfers between the user's accounts. */
function spendIn(userId: number, start: Date, end: Date) {
  return and(
    eq(transactions.userId, userId),
    gte(transactions.bookingDate, start),
    lt(transactions.bookingDate, end),
    lt(transactions.amountCents, 0),
    isNull(transactions.transferGroupId),
  );
}

export interface CumulativeSpend {
  /** "YYYY-MM". */
  month: string;
  currency: string;
  daysInMonth: number;
  /** Positive running total per day, from day 1 up to today (or the month's end). */
  cumulative: number[];
  /** Currencies left out for lack of a rate. */
  unconverted: string[];
}

/**
 * Running spend for each day of the month at `offset` (0 = this month), in
 * the home currency: the pace lines that compare this month with the last.
 * `categoryId` narrows it to one category.
 */
export async function getDailyCumulativeSpend(
  userId: number,
  offset = 0,
  now: Date = new Date(),
  /** `home`: the caller's home currency, so its labels match these amounts. */
  opts: { categoryId?: number; home?: string } = {},
): Promise<CumulativeSpend> {
  const { start, end, label } = monthRange(offset, now);
  const dayOfMonth = sql<number>`cast(strftime('%d', ${transactions.bookingDate} / 1000, 'unixepoch') as integer)`;
  const rows = await db
    .select({
      day: dayOfMonth,
      currency: transactions.currency,
      cents: sql<number>`coalesce(sum(-${transactions.amountCents}), 0)`,
    })
    .from(transactions)
    .where(
      and(
        spendIn(userId, start, end),
        opts.categoryId === undefined ? undefined : eq(transactions.categoryId, opts.categoryId),
      ),
    )
    .groupBy(dayOfMonth, transactions.currency);

  const sums = rows.map((r) => ({
    day: Number(r.day),
    currency: r.currency,
    cents: Number(r.cents) || 0,
  }));
  const { home, convert } = await toHome(userId, sums, opts.home);
  const daily = new Map<number, number>();
  const unconverted = new Set<string>();
  for (const r of sums) {
    const cents = convert(r.cents, r.currency);
    if (cents === null) {
      if (r.cents !== 0) unconverted.add(r.currency.toUpperCase());
      continue;
    }
    daily.set(r.day, (daily.get(r.day) ?? 0) + cents);
  }
  const daysInMonth = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const upTo = now >= end ? daysInMonth : now < start ? 0 : now.getUTCDate();
  return {
    month: label,
    currency: home,
    daysInMonth,
    cumulative: cumulativeByDay(daily, upTo),
    unconverted: [...unconverted],
  };
}

export interface TopMerchant {
  /** The merchant name as stored. Shown on screen only, never sent to an LLM. */
  merchant: string;
  /** Positive, in the home currency. */
  cents: number;
  count: number;
}

/** The merchants with the most spending in the month at `offset`, in the home currency. */
export async function getTopMerchants(
  userId: number,
  opts?: { offset?: number; limit?: number; now?: Date },
): Promise<{
  currency: string;
  merchants: TopMerchant[];
  /** Currencies with spending left out, for lack of an exchange rate: the order may be wrong. */
  unconverted: string[];
}> {
  const { start, end } = monthRange(opts?.offset ?? 0, opts?.now);
  const rows = await db
    .select({
      merchant: transactions.merchantName,
      currency: transactions.currency,
      cents: sql<number>`coalesce(sum(-${transactions.amountCents}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .where(and(spendIn(userId, start, end), isNotNull(transactions.merchantName)))
    .groupBy(transactions.merchantName, transactions.currency);

  const sums = rows.map((r) => ({
    merchant: String(r.merchant),
    currency: r.currency,
    cents: Number(r.cents) || 0,
    count: Number(r.count) || 0,
  }));
  const { home, convert } = await toHome(userId, sums);
  const by = new Map<string, TopMerchant>();
  const unconverted = new Set<string>();
  const payments = new Map<string, number>();
  for (const r of sums) {
    // Every payment counts, also one whose amount has no exchange rate yet.
    payments.set(r.merchant, (payments.get(r.merchant) ?? 0) + r.count);
    const cents = convert(r.cents, r.currency);
    if (cents === null) {
      if (r.cents !== 0) unconverted.add(r.currency.toUpperCase());
      continue;
    }
    const m = by.get(r.merchant) ?? { merchant: r.merchant, cents: 0, count: 0 };
    m.cents += cents;
    by.set(r.merchant, m);
  }
  const merchants = [...by.values()]
    .map((m) => ({ ...m, count: payments.get(m.merchant) ?? 0 }))
    .sort((a, b) => b.cents - a.cents)
    .slice(0, Math.max(1, Math.min(opts?.limit ?? 5, 25)));
  return { currency: home, merchants, unconverted: [...unconverted] };
}

/**
 * The month at `offset`'s money flow for the Sankey chart: income by payer
 * (merchant name) on the left, spending by category on the right, transfers
 * between the user's own accounts left out. All in the home currency.
 */
export async function getMoneyFlow(
  userId: number,
  opts: {
    offset?: number;
    locale: "es" | "en";
    labels: FlowLabels & { uncategorized: string; unknownPayer: string };
    now?: Date;
  },
): Promise<MoneyFlow & { currency: string }> {
  const { start, end } = monthRange(opts.offset ?? 0, opts.now);
  const inMonth = and(
    eq(transactions.userId, userId),
    gte(transactions.bookingDate, start),
    lt(transactions.bookingDate, end),
    isNull(transactions.transferGroupId),
  );
  const [incomeRows, expenseRows] = await Promise.all([
    db
      .select({
        payer: transactions.merchantName,
        currency: transactions.currency,
        cents: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`,
      })
      .from(transactions)
      .where(and(inMonth, sql`${transactions.amountCents} > 0`))
      .groupBy(transactions.merchantName, transactions.currency),
    db
      .select({
        slug: categories.slug,
        nameEs: categories.nameEs,
        nameEn: categories.nameEn,
        currency: transactions.currency,
        cents: sql<number>`coalesce(sum(-${transactions.amountCents}), 0)`,
      })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(and(inMonth, lt(transactions.amountCents, 0)))
      .groupBy(transactions.categoryId, transactions.currency),
  ]);

  const { home, convert } = await toHome(userId, [
    ...incomeRows.map((r) => ({ currency: r.currency, cents: Number(r.cents) })),
    ...expenseRows.map((r) => ({ currency: r.currency, cents: Number(r.cents) })),
  ]);
  const collect = (entries: { key: string; label: string; currency: string; cents: number }[]) => {
    const by = new Map<string, FlowItem>();
    for (const e of entries) {
      const cents = convert(e.cents, e.currency);
      if (cents === null || cents <= 0) continue;
      const item = by.get(e.key) ?? { key: e.key, label: e.label, cents: 0 };
      item.cents += cents;
      by.set(e.key, item);
    }
    return [...by.values()];
  };
  const incomes = collect(
    incomeRows.map((r) => ({
      key: r.payer ? `payer:${r.payer}` : "payer:?",
      label: r.payer ?? opts.labels.unknownPayer,
      currency: r.currency,
      cents: Number(r.cents) || 0,
    })),
  );
  const expenses = collect(
    expenseRows.map((r) => ({
      key: r.slug ?? "uncategorized",
      label: r.slug
        ? opts.locale === "es"
          ? (r.nameEs ?? r.slug)
          : (r.nameEn ?? r.slug)
        : opts.labels.uncategorized,
      currency: r.currency,
      cents: Number(r.cents) || 0,
    })),
  );
  return { ...buildMoneyFlow({ incomes, expenses, labels: opts.labels }), currency: home };
}
