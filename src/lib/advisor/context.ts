import "server-only";

import { and, desc, eq, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { budgets, categories, goals, transactions } from "@/db/schema";
import {
  getAccountsTotal,
  getMonthSummaries,
  getTopCategoriesByMonth,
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
import { type AdvisorDebts, type AdvisorSizing, advisorMoney } from "./money-context";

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
  totalSpent: number;
  txCount: number;
  categorySlug: string | null;
}

export interface AdvisorBudget {
  slug: string;
  nameEn: string;
  monthlyBudget: number;
  spentThisMonth: number;
  pctUsed: number;
}

const CENTS_TO_UNITS = (n: number) => Math.round(n) / 100;

/** First day (UTC) of the month `offset` months from the current month. */
function monthStartUTC(offset: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
}

/**
 * How many months back the user's most recent transaction is, as a non-positive
 * offset relative to the current month (0 = current month has data, -2 = latest
 * data is two months old). Returns 0 when there are no transactions or the
 * latest one is in the current/future month, so the snapshot defaults to the
 * usual "current month" anchor.
 */
async function latestDataMonthOffset(userId: number): Promise<number> {
  const rows = await db
    .select({ latest: sql<number | null>`max(${transactions.bookingDate})` })
    .from(transactions)
    .where(eq(transactions.userId, userId));
  const ms = rows[0]?.latest;
  if (ms == null) return 0;
  const latest = new Date(Number(ms));
  const now = new Date();
  const offset =
    (latest.getUTCFullYear() - now.getUTCFullYear()) * 12 +
    (latest.getUTCMonth() - now.getUTCMonth());
  return Math.min(0, offset);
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
  const [accountsTotal, anchorOffset] = await Promise.all([
    getAccountsTotal(userId),
    latestDataMonthOffset(userId),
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
    getMonthSummaries(userId, oldest, anchorOffset),
    getTopCategoriesByMonth(userId, oldest, anchorOffset, 8),
    selectTopMerchants(userId, topMerchantLimit, anchorOffset),
    selectBudgets(userId, anchorOffset),
    selectSubscriptions(userId),
    selectGoals(userId),
    getInvestorProfile(userId).catch(() => null as InvestorProfile | null),
    getSpendingForecast({ userId, horizonMonths: 3 }).catch(() => null),
    investmentsSnapshot(userId),
  ]);
  const money = await advisorMoney(userId, profile);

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
    generatedAt: new Date().toISOString().slice(0, 10),
    currency: accountsTotal.currency,
    dataThrough: months.find((m) => m.txCount > 0)?.month ?? null,
    accounts: {
      totalBalance: CENTS_TO_UNITS(accountsTotal.totalCents),
      count: accountsTotal.accountCount,
      byPurpose: money.byPurpose,
    },
    debts: money.debts,
    investmentSizing: money.investmentSizing,
    months,
    topMerchants,
    budgets: budgetRows,
    subscriptions,
    goals: advisorGoals,
    investorProfile: profile ? summarizeProfileForLlm(profile) : null,
    forecast: forecast ? summarizeForecast(forecast) : null,
    investments,
  };
}

async function selectGoals(userId: number): Promise<AdvisorGoal[]> {
  const rows = await db
    .select({
      title: goals.title,
      emoji: goals.emoji,
      targetCents: goals.targetCents,
      savedCents: goals.savedCents,
      deadline: goals.deadline,
    })
    .from(goals)
    .where(eq(goals.userId, userId));
  const now = Date.now();
  return rows.map((r) => {
    const target = CENTS_TO_UNITS(r.targetCents);
    const saved = CENTS_TO_UNITS(r.savedCents);
    const pct = r.targetCents > 0 ? Math.round((r.savedCents / r.targetCents) * 100) : 0;
    const remainingMonths = r.deadline
      ? Math.max(0, Math.round((r.deadline.getTime() - now) / (1000 * 60 * 60 * 24 * 30)))
      : null;
    return {
      title: r.title,
      emoji: r.emoji,
      target,
      saved,
      pctComplete: pct,
      remainingMonths,
    };
  });
}

async function selectSubscriptions(userId: number): Promise<AdvisorSubscription[]> {
  const { rows } = await listSubscriptionsInHome(userId);
  return rows.map((s) => {
    const cents = s.homeAverageCents ?? s.averageAmountCents;
    return {
      merchant: redact(s.merchantName),
      amountPerCharge: CENTS_TO_UNITS(cents),
      amountMonthly: CENTS_TO_UNITS(monthlyEquivalentCents(cents, s.frequencyDays)),
      ...(s.homeAverageCents === null ? { currency: s.currency ?? "unknown" } : {}),
      frequencyDays: s.frequencyDays,
      isActive: s.isActive,
    };
  });
}

async function selectTopMerchants(
  userId: number,
  limit: number,
  anchorOffset = 0,
): Promise<AdvisorMerchant[]> {
  // 3-month window ending at (and including) the anchor month.
  const start = monthStartUTC(anchorOffset - 2);
  const end = monthStartUTC(anchorOffset + 1);

  const rows = await db
    .select({
      merchant: transactions.merchantName,
      categorySlug: categories.slug,
      total: sql<number>`coalesce(sum(case when ${transactions.amountCents} < 0 then -${transactions.amountCents} else 0 end), 0)`,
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
    .groupBy(transactions.merchantName, categories.slug)
    .orderBy(
      desc(
        sql`coalesce(sum(case when ${transactions.amountCents} < 0 then -${transactions.amountCents} else 0 end), 0)`,
      ),
    )
    .limit(limit);

  return rows
    .map((r) => ({
      name: redact((r.merchant ?? "").trim()),
      totalSpent: CENTS_TO_UNITS(Number(r.total) || 0),
      txCount: Number(r.txCount) || 0,
      categorySlug: r.categorySlug ?? null,
    }))
    .filter((m) => m.name && m.totalSpent > 0);
}

async function selectBudgets(userId: number, anchorOffset = 0): Promise<AdvisorBudget[]> {
  const monthStart = monthStartUTC(anchorOffset);
  const monthEnd = monthStartUTC(anchorOffset + 1);

  const rows = await db
    .select({
      slug: categories.slug,
      nameEn: categories.nameEn,
      budget: budgets.monthlyCents,
      spent: sql<number>`coalesce(sum(case when ${transactions.amountCents} < 0 and ${transactions.bookingDate} >= ${monthStart.getTime()} and ${transactions.bookingDate} < ${monthEnd.getTime()} then -${transactions.amountCents} else 0 end), 0)`,
    })
    .from(budgets)
    .innerJoin(categories, eq(categories.id, budgets.categoryId))
    .leftJoin(
      transactions,
      and(
        eq(transactions.categoryId, categories.id),
        eq(transactions.userId, userId),
        isNull(transactions.transferGroupId),
      ),
    )
    .where(eq(budgets.userId, userId))
    .groupBy(categories.id);

  return rows
    .filter((r) => r.budget != null && r.budget > 0)
    .map((r) => {
      const budget = CENTS_TO_UNITS(r.budget ?? 0);
      const spent = CENTS_TO_UNITS(Number(r.spent) || 0);
      return {
        slug: r.slug,
        nameEn: r.nameEn,
        monthlyBudget: budget,
        spentThisMonth: spent,
        pctUsed: budget > 0 ? Math.round((spent / budget) * 100) : 0,
      };
    });
}
