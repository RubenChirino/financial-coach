import "server-only";

import { getAccountSeries } from "@/lib/accounts/account-series";
import { homeCurrencyOf } from "@/lib/accounts/balances";
import {
  emergencyMonths,
  getDailyCumulativeSpend,
  getSpendingStats,
} from "@/lib/accounts/spending";
import { savedThisMonth } from "@/lib/dashboard/saving";
import {
  getMonthSummaries,
  getNeedsReviewCount,
  getTopCategoriesThisMonth,
  listInstitutionGroups,
  type MonthSummary,
  toFlow,
} from "@/lib/dashboard/summary";
import { getDebtPlan } from "@/lib/debts/data";
import { getVisibleInsights } from "@/lib/insights/visible";
import { getInsightVisuals } from "@/lib/insights/visuals";
import { investEnabled } from "@/lib/investments/config";
import { getPortfolioValueSeries } from "@/lib/investments/value-series-data";
import { getNetWorthBreakdown, getUnifiedNetWorthSeries } from "@/lib/networth/unified";
import { getMonthlyRecap } from "@/lib/recap/data";
import { getActiveSubscriptionsTotals } from "@/lib/recurring/list";
import { latestDataMonthOffset } from "@/lib/transactions/latest-month";
import { listTransactions } from "@/lib/transactions/list";
import { accountGroups } from "./account-groups";
import { netWorthRanges } from "./net-worth-ranges";
import { homePortfolio, NO_PORTFOLIO } from "./portfolio";

/** As far back as the net-worth line goes (the most `getAccountSeries` gives). */
const HISTORY_DAYS = 730;
/** Six bars in the flow chart. */
const FLOW_MONTHS = 6;

/** The portfolio as Home counts it in net worth (also the Coach's net-worth chart). */
export async function loadHomePortfolio(userId: number) {
  if (!investEnabled()) return NO_PORTFOLIO;
  // Every day kept: net worth adds it to the accounts day by day.
  return homePortfolio(
    await getPortfolioValueSeries(userId, { maxPoints: Number.POSITIVE_INFINITY }),
  );
}

/**
 * Everything the Home screen shows, in the home currency unless an account
 * says otherwise. Month figures are for the latest month with transactions,
 * which is this month unless the data is older (a one-off import).
 */
export async function getHomeData(userId: number, locale: "es" | "en") {
  // One clock and one currency for every figure: a load that crosses into the
  // next month, or a home currency changed in another tab, can't mix two.
  const now = new Date();
  const [portfolio, offset] = await Promise.all([
    loadHomePortfolio(userId),
    latestDataMonthOffset(userId, now),
  ]);
  const home = portfolio.currency ?? (await homeCurrencyOf(userId));
  const at = { now, home };

  const [
    { accountHomeCents, ...breakdown },
    worth,
    institutions,
    accountSeries,
    months,
    categories,
    current,
    previous,
    stats,
    needsReview,
    recent,
    subscriptions,
    insights,
    debtPlan,
  ] = await Promise.all([
    getNetWorthBreakdown(userId, { portfolioCents: portfolio.valueCents, home }),
    getUnifiedNetWorthSeries(userId, {
      days: HISTORY_DAYS,
      portfolio: portfolio.history,
      ...at,
    }),
    listInstitutionGroups(userId),
    getAccountSeries(userId, { days: 31, now }),
    getMonthSummaries(userId, offset - (FLOW_MONTHS - 1), offset, at),
    // More than there are categories: the donut folds the small ones itself.
    getTopCategoriesThisMonth(userId, 200, offset, at),
    getDailyCumulativeSpend(userId, offset, now, { home }),
    getDailyCumulativeSpend(userId, offset - 1, now, { home }),
    getSpendingStats(userId, at),
    getNeedsReviewCount(userId),
    listTransactions({ userId, limit: 6 }),
    getActiveSubscriptionsTotals(userId, home),
    getVisibleInsights(userId, locale),
    getDebtPlan(userId),
  ]);

  const month = months[months.length - 1] as MonthSummary;
  const latest = (...days: (string | null)[]) =>
    days.reduce((a, b) => (a === null || (b !== null && b > a) ? b : a), null);
  // Not `knownFrom`: before a payment in another currency that can't be worked
  // back, the balances are wrong, not just estimated.
  const knownFrom = latest(worth.reliableFrom, portfolio.historyFrom);
  /** The line is drawn only when every account and the portfolio are in it. */
  const worthKnown = breakdown.unconverted === 0 && portfolio.historyKnown;
  const [insightVisuals, recap] = await Promise.all([
    getInsightVisuals(userId, insights),
    // An extra: Home still has its figures to show when it can't be read.
    getMonthlyRecap(userId, locale, {
      months,
      lastOffset: offset,
      now,
      // Stricter than the hero, which can say that some accounts are backfilled
      // or that the portfolio is left out: the recap has no room for either.
      worth:
        worthKnown && !portfolio.unpriced
          ? { points: worth.points, knownFrom: latest(worth.coveredFrom, portfolio.historyFrom) }
          : null,
    }).catch((err: unknown) => {
      console.warn("[home] recap skipped:", err instanceof Error ? err.message : String(err));
      return null;
    }),
  ]);
  const groups = accountGroups({
    institutions,
    lines: breakdown.lines,
    series: accountSeries,
    homeCents: accountHomeCents,
  });
  const emergency = groups.find((g) => g.key === "emergency");
  return {
    currency: breakdown.currency,
    isEmpty: institutions.length === 0 && portfolio.valueCents === null && !portfolio.unpriced,
    breakdown,
    portfolio,
    ranges: worthKnown
      ? netWorthRanges({
          points: worth.points,
          totalCents: breakdown.totalCents,
          knownFrom,
        })
      : {},
    approximate: worth.approximate,
    /** Some accounts have no record as far back as the line goes. */
    backfilled: worth.backfilled,
    groups,
    /**
     * Null without spending history, or when a month or part of the fund
     * itself is left out for lack of an exchange rate.
     */
    emergencyMonths:
      emergency &&
      emergency.totalCents !== null &&
      emergency.unconverted === 0 &&
      stats.monthsUnconverted === 0
        ? emergencyMonths(emergency.totalCents, stats.avgMonthlyExpenseCents)
        : null,
    month,
    isCurrentMonth: offset === 0,
    /** Null while one of the month's currencies has no rate. */
    savedCents: savedThisMonth(month),
    categories,
    pace: { current, previous },
    flow: toFlow(months, locale),
    flowUnconverted: [...new Set(months.flatMap((m) => m.unconverted))].sort(),
    needsReview,
    recent: recent.rows,
    subscriptions,
    insights,
    insightVisuals,
    recap,
    debtPlan,
  };
}

export type HomeData = Awaited<ReturnType<typeof getHomeData>>;
