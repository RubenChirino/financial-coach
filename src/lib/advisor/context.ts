import "server-only";

import { and, eq, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { budgets, categories, goals, transactions } from "@/db/schema";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import {
  getAccountsTotal,
  getMonthSummaries,
  getTopCategoriesByMonth,
  type ReadAt,
} from "@/lib/dashboard/summary";
import { type InvestmentsSnapshot, investmentsSnapshot } from "@/lib/investments/advisor-snapshot";
import {
  getInvestorProfile,
  type InvestorProfile,
  summarizeProfileForLlm,
} from "@/lib/opportunities/profile";
import {
  type ForecastSummary,
  getSpendingForecast,
  summarizeForecast,
} from "@/lib/predictions/forecast";
import { listSubscriptionsInHome, monthlyEquivalentCents } from "@/lib/recurring/list";
import { type Redacted, redact } from "@/lib/redact";
import { latestDataMonthOffset } from "@/lib/transactions/latest-month";
import {
  type CurrencySums,
  centsInHome,
  targetInHome,
  totalsInHome,
} from "@/lib/transactions/totals";
import {
  type AdvisorDebts,
  type AdvisorInterest,
  type AdvisorSizing,
  advisorMoney,
} from "./money-context";

export interface AdvisorContext {
  generatedAt: string;
  currency: string;
  /**
   * The most recent month (YYYY-MM) for which the user actually has transactions.
   * The spending sections below are anchored to this month, NOT the current
   * calendar month — otherwise a user whose imported data ends a few months ago
   * would get an all-zero snapshot and the coach would wrongly claim it has no
   * data. Null only when there are no transactions at all.
   */
  dataThrough: string | null;
  accounts: {
    totalBalance: number;
    count: number;
    /** Bank and cash money by what it's for, in the home currency. */
    byPurpose: { spending: number; emergencyFund: number; savings: number };
  };
  /** What the user owes and their payoff plan; null without debts. */
  debts: AdvisorDebts | null;
  /** The app's own answer to "how much can I invest"; it already accounts for debts. */
  investmentSizing: AdvisorSizing | null;
  /** Estimated interest on bank and cash accounts with a rate; null when none has one. */
  interest: AdvisorInterest | null;
  months: AdvisorMonth[];
  topMerchants: AdvisorMerchant[];
  budgets: AdvisorBudget[];
  subscriptions: AdvisorSubscription[];
  goals: AdvisorGoal[];
  /** Null if the user hasn't filled in the questionnaire yet. */
  investorProfile: ReturnType<typeof summarizeProfileForLlm> | null;
  forecast: ForecastSummary | null;
  /**
   * Holdings and the current plan from the Investments tool: the only
   * instruments the coach may discuss. Null when the tool is off or empty.
   */
  investments: InvestmentsSnapshot | null;
}

export interface AdvisorGoal {
  title: string;
  emoji: string;
  /** As on a subscription: set only when the amounts are NOT in the home currency. */
  currency?: string;
  target: number;
  saved: number;
  pctComplete: number;
  remainingMonths: number | null;
}

export interface AdvisorSubscription {
  merchant: Redacted;
  /** In the home currency, unless `currency` says otherwise. */
  amountPerCharge: number;
  amountMonthly: number;
  /**
   * Set only when the amounts are NOT in the home currency: their own code
   * (no exchange rate to convert them), or "unknown" for a subscription
   * detected before currencies were tracked.
   */
  currency?: string;
  frequencyDays: number;
  isActive: boolean;
}

export interface AdvisorMonth {
  month: string; // YYYY-MM
  income: number;
  expense: number;
  net: number;
  txCount: number;
  categories: {
    slug: string;
    nameEn: string;
    spent: number;
    txCount: number;
    /** As on the month: currencies left out of `spent`, only when there are some. */
    unconverted?: string[];
  }[];
  /**
   * Currencies left out of this month's figures (no exchange rate stored yet).
   * Present only when some are, so a complete month's snapshot is unchanged.
   */
  unconverted?: string[];
}

export interface AdvisorMerchant {
  name: Redacted;
  /** In the home currency. */
  totalSpent: number;
  txCount: number;
  categorySlug: string | null;
  /** As on the month: currencies left out of `totalSpent`, only when there are some. */
  unconverted?: string[];
}

export interface AdvisorBudget {
  slug: string;
  nameEn: string;
  monthlyBudget: number;
  /** Set only when `monthlyBudget` is NOT in the home currency: its own code (no exchange rate). */
  budgetCurrency?: string;
  /** In the home currency. */
  spentThisMonth: number;
  /** Null with `budgetCurrency`: the two can't be compared. */
  pctUsed: number | null;
  /** Currencies left out of the two figures above, only when there are some. */
  unconverted?: string[];
}

/** Whole units, never cents: exact amounts would identify the user's balances. */
const CENTS_TO_UNITS = (cents: number) => Math.round(cents / 100);

/** First day (UTC) of the month `offset` months from the current month. */
function monthStartUTC(offset: number, now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
}

/**
 * Build the **only** data the LLM ever sees about the user's finances.
 *
 * Privacy contract:
 *   - No transaction-level rows leave this function.
 *   - Merchant names are typed `Redacted`: they go through `redact` even
 *     though they're already free of digits in 99% of cases.
 *   - Amounts are rounded to whole units (euros, not cents) so that fingerprint
 *     attacks via exact balances are harder.
 *
 * Shape is small (kept under ~2KB JSON for typical users) so it fits comfortably
 * in the prompt of every chat turn — we re-build it per request rather than
 * trying to keep a stale snapshot.
 */
export async function buildAdvisorContext(opts: {
  /** Owner whose finances the context describes — every query is scoped to this user. */
  userId: number;
  monthsBack?: number;
  topMerchantLimit?: number;
}): Promise<AdvisorContext> {
  const { userId } = opts;
  const monthsBack = Math.max(1, Math.min(opts.monthsBack ?? 3, 12));
  const topMerchantLimit = Math.max(1, Math.min(opts.topMerchantLimit ?? 10, 25));

  // Anchor every spending window to the user's most recent month of data instead
  // of "today". If the latest transaction is months old (common after a one-off
  // CSV import of historical data), a fixed last-3-calendar-months window would
  // be empty and the coach would falsely report it has no data to work with.
  // One home currency and one clock for every section: the snapshot states a
  // single currency, and a setting saved meanwhile must not change half of it.
  const now = new Date();
  const home = await homeCurrencyOf(userId);
  const at = { now, home };
  const [accountsTotal, anchorOffset] = await Promise.all([
    getAccountsTotal(userId, at),
    latestDataMonthOffset(userId, now),
  ]);

  // Everything below depends only on the anchor: one parallel round. The
  // month totals and per-month categories are one grouped query each.
  const oldest = anchorOffset - (monthsBack - 1);
  const [
    summaries,
    categoriesByMonth,
    topMerchants,
    budgetRows,
    subscriptions,
    advisorGoals,
    profile,
    forecast,
    investments,
  ] = await Promise.all([
    getMonthSummaries(userId, oldest, anchorOffset, at),
    getTopCategoriesByMonth(userId, oldest, anchorOffset, 8, at),
    selectTopMerchants(userId, topMerchantLimit, anchorOffset, at),
    selectBudgets(userId, anchorOffset, at),
    selectSubscriptions(userId, home),
    selectGoals(userId, at),
    getInvestorProfile(userId).catch(() => null as InvestorProfile | null),
    getSpendingForecast({ userId, horizonMonths: 3, home }).catch(() => null),
    investmentsSnapshot(userId),
  ]);
  const money = await advisorMoney(userId, profile, at);

  // Most recent month first, as the prompt presents them.
  const months: AdvisorMonth[] = [...summaries].reverse().map((summary) => ({
    month: summary.month,
    income: CENTS_TO_UNITS(summary.incomeCents),
    expense: CENTS_TO_UNITS(summary.expenseCents),
    net: CENTS_TO_UNITS(summary.netCents),
    txCount: summary.txCount,
    categories: (categoriesByMonth.get(summary.month) ?? []).map((c) => ({
      slug: c.slug,
      nameEn: c.nameEn,
      spent: CENTS_TO_UNITS(c.spentCents),
      txCount: c.txCount,
      // Read separately from the month's totals, so it carries its own marker.
      ...(c.unconverted.length > 0 ? { unconverted: c.unconverted } : {}),
    })),
    ...(summary.unconverted.length > 0 ? { unconverted: summary.unconverted } : {}),
  }));

  return {
    // The day, not the instant: the snapshot is part of the system prompt, and
    // a per-request timestamp would make every prompt unique — no provider
    // prompt cache could ever hit. A day is all the coach needs.
    generatedAt: now.toISOString().slice(0, 10),
    currency: accountsTotal.currency,
    dataThrough: months.find((m) => m.txCount > 0)?.month ?? null,
    accounts: {
      totalBalance: CENTS_TO_UNITS(accountsTotal.totalCents),
      count: accountsTotal.accountCount,
      byPurpose: money.byPurpose,
    },
    debts: money.debts,
    investmentSizing: money.investmentSizing,
    interest: money.interest,
    months,
    topMerchants,
    budgets: budgetRows,
    subscriptions,
    goals: advisorGoals,
    investorProfile: profile ? summarizeProfileForLlm(profile) : null,
    // Its amounts carry no currency of their own: left out if the user changed
    // theirs between the two reads, never labelled with the other one.
    forecast:
      forecast?.currency === accountsTotal.currency.toUpperCase()
        ? summarizeForecast(forecast)
        : null,
    investments,
  };
}

async function selectGoals(
  userId: number,
  { now, home }: Required<ReadAt>,
): Promise<AdvisorGoal[]> {
  const rows = await db
    .select({
      title: goals.title,
      emoji: goals.emoji,
      targetCents: goals.targetCents,
      savedCents: goals.savedCents,
      currency: goals.currency,
      deadline: goals.deadline,
    })
    .from(goals)
    .where(eq(goals.userId, userId));
  const rates = await syncedHomeRates(
    rows.map((r) => r.currency),
    home,
  );
  return rows.map((r) => {
    const targetHome = centsInHome(r.targetCents, r.currency, rates, home);
    const savedHome = centsInHome(r.savedCents, r.currency, rates, home);
    const converted = targetHome !== null && savedHome !== null;
    const target = CENTS_TO_UNITS(converted ? targetHome : r.targetCents);
    const saved = CENTS_TO_UNITS(converted ? savedHome : r.savedCents);
    const pct = r.targetCents > 0 ? Math.round((r.savedCents / r.targetCents) * 100) : 0;
    const remainingMonths = r.deadline
      ? Math.max(0, Math.round((r.deadline.getTime() - now.getTime()) / (1000 * 60 * 60 * 24 * 30)))
      : null;
    return {
      title: r.title,
      emoji: r.emoji,
      ...(converted ? {} : { currency: r.currency.toUpperCase() }),
      target,
      saved,
      pctComplete: pct,
      remainingMonths,
    };
  });
}

async function selectSubscriptions(userId: number, home: string): Promise<AdvisorSubscription[]> {
  const { rows } = await listSubscriptionsInHome(userId, home);
  return rows.map((s) => {
    const cents = s.homeAverageCents ?? s.averageAmountCents;
    return {
      merchant: redact(s.merchantName),
      amountPerCharge: CENTS_TO_UNITS(cents),
      amountMonthly: CENTS_TO_UNITS(
        s.homeMonthlyCents ?? monthlyEquivalentCents(cents, s.frequencyDays),
      ),
      ...(s.homeAverageCents === null ? { currency: s.currency ?? "unknown" } : {}),
      frequencyDays: s.frequencyDays,
      isActive: s.isActive,
    };
  });
}

/**
 * The merchants with the most spending, summed per currency in SQL and each
 * sum converted to the home currency: the prompt states every amount in it. A
 * currency without a rate is left out of the total and listed on the merchant.
 */
async function selectTopMerchants(
  userId: number,
  limit: number,
  anchorOffset: number,
  { now, home }: Required<ReadAt>,
): Promise<AdvisorMerchant[]> {
  // 3-month window ending at (and including) the anchor month.
  const start = monthStartUTC(anchorOffset - 2, now);
  const end = monthStartUTC(anchorOffset + 1, now);

  const rows = await db
    .select({
      merchant: transactions.merchantName,
      categorySlug: categories.slug,
      currency: transactions.currency,
      spent: sql<number>`coalesce(sum(-${transactions.amountCents}), 0)`,
      txCount: sql<number>`count(${transactions.id})`,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        eq(transactions.userId, userId),
        gte(transactions.bookingDate, start),
        lt(transactions.bookingDate, end),
        isNotNull(transactions.merchantName),
        lt(transactions.amountCents, 0),
        isNull(transactions.transferGroupId),
      ),
    )
    .groupBy(transactions.merchantName, categories.slug, transactions.currency);
  const rates = await syncedHomeRates(
    rows.map((r) => r.currency),
    home,
  );

  const byMerchant = new Map<
    string,
    { merchant: string; categorySlug: string | null; sums: CurrencySums[]; txCount: number }
  >();
  for (const r of rows) {
    const merchant = r.merchant ?? "";
    const key = JSON.stringify([merchant, r.categorySlug]);
    const m = byMerchant.get(key) ?? {
      merchant,
      categorySlug: r.categorySlug ?? null,
      sums: [],
      txCount: 0,
    };
    m.sums.push({ currency: r.currency, inCents: 0, outCents: Number(r.spent) || 0 });
    m.txCount += Number(r.txCount) || 0;
    byMerchant.set(key, m);
  }

  return [...byMerchant.values()]
    .map((m) => ({ ...m, totals: totalsInHome(m.sums, rates, home) }))
    .sort((a, b) => b.totals.outCents - a.totals.outCents)
    .slice(0, limit)
    .map(({ merchant, categorySlug, txCount, totals }) => ({
      name: redact(merchant.trim()),
      totalSpent: CENTS_TO_UNITS(totals.outCents),
      txCount,
      categorySlug,
      ...(totals.unconverted.length > 0 ? { unconverted: totals.unconverted } : {}),
    }))
    .filter((m) => m.name && (m.totalSpent > 0 || m.unconverted));
}

/** Each budget with its spending in the anchor month, both in the home currency. */
async function selectBudgets(
  userId: number,
  anchorOffset: number,
  { now, home }: Required<ReadAt>,
): Promise<AdvisorBudget[]> {
  const monthStart = monthStartUTC(anchorOffset, now);
  const monthEnd = monthStartUTC(anchorOffset + 1, now);

  const rows = await db
    .select({
      categoryId: categories.id,
      slug: categories.slug,
      nameEn: categories.nameEn,
      budgetCents: budgets.monthlyCents,
      budgetCurrency: budgets.currency,
      // NULL for a category with no spending in the month.
      currency: transactions.currency,
      spent: sql<number>`coalesce(sum(-${transactions.amountCents}), 0)`,
    })
    .from(budgets)
    .innerJoin(categories, eq(categories.id, budgets.categoryId))
    .leftJoin(
      transactions,
      and(
        eq(transactions.categoryId, categories.id),
        eq(transactions.userId, userId),
        gte(transactions.bookingDate, monthStart),
        lt(transactions.bookingDate, monthEnd),
        lt(transactions.amountCents, 0),
        isNull(transactions.transferGroupId),
      ),
    )
    .where(eq(budgets.userId, userId))
    .groupBy(categories.id, transactions.currency);
  const rates = await syncedHomeRates(
    rows.flatMap((r) => (r.currency ? [r.currency, r.budgetCurrency] : [r.budgetCurrency])),
    home,
  );

  // One row per category and currency → one per category.
  const byCategory = new Map<number, { row: (typeof rows)[number]; sums: CurrencySums[] }>();
  for (const r of rows) {
    const c = byCategory.get(r.categoryId) ?? { row: r, sums: [] };
    if (r.currency) {
      c.sums.push({ currency: r.currency, inCents: 0, outCents: Number(r.spent) || 0 });
    }
    byCategory.set(r.categoryId, c);
  }

  return [...byCategory.values()].flatMap(({ row, sums }) => {
    if (row.budgetCents <= 0) return [];
    const budgetCents = targetInHome(row.budgetCents, row.budgetCurrency, rates, home);
    const totals = totalsInHome(sums, rates, home);
    return [
      {
        slug: row.slug,
        nameEn: row.nameEn,
        monthlyBudget: CENTS_TO_UNITS(budgetCents ?? row.budgetCents),
        ...(budgetCents === null ? { budgetCurrency: row.budgetCurrency.toUpperCase() } : {}),
        spentThisMonth: CENTS_TO_UNITS(totals.outCents),
        pctUsed: budgetCents === null ? null : Math.round((totals.outCents / budgetCents) * 100),
        ...(totals.unconverted.length > 0 ? { unconverted: totals.unconverted } : {}),
      },
    ];
  });
}
