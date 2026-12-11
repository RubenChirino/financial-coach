import { LineChart, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AddBankTile, BankTile } from "@/components/dashboard/bank-tile";
import { CategoriesCard, type CategorySpendRow } from "@/components/dashboard/categories-card";
import { CoachBriefCard } from "@/components/dashboard/coach-brief-card";
import { DonutCard } from "@/components/dashboard/donut-card";
import { InsightsList } from "@/components/dashboard/insights-list";
import { MonthlyFlowCard } from "@/components/dashboard/monthly-flow-card";
import {
  type RecentTransactionRow,
  RecentTransactionsCard,
} from "@/components/dashboard/recent-transactions-card";
import { TotalBalanceCard } from "@/components/dashboard/total-balance-card";
import { type DashboardVariant, VariantSwitcher } from "@/components/dashboard/variant-switcher";
import { DebtPlanCard } from "@/components/debts/debt-plan-card";
import { EmptyState } from "@/components/empty-state";
import { GuestWelcomeDialog } from "@/components/guest/guest-welcome-dialog";
import { NoDataState } from "@/components/no-data-state";
import { Button } from "@/components/ui/button";
import { getNetWorthSeries } from "@/lib/accounts/history";
import { getCurrentSession } from "@/lib/auth/session";
import { userExists } from "@/lib/auth/user";
import { netWorthChangeVsLastMonth } from "@/lib/dashboard/net-worth-change";
import { savedThisMonth } from "@/lib/dashboard/saving";
import {
  getAccountsTotal,
  getMonthNetInHome,
  getMonthSummaries,
  getNeedsReviewCount,
  getTopCategoriesThisMonth,
  listAccountsWithInstitutions,
  type MonthSummary,
  toFlow,
} from "@/lib/dashboard/summary";
import { getDebtPlan } from "@/lib/debts/data";
import { env } from "@/lib/env";
import { formatAmount } from "@/lib/format";
import { getLocale } from "@/lib/i18n/locale";
import { getVisibleInsights } from "@/lib/insights/visible";
import {
  getActiveSubscriptionsTotals,
  isCompleteTotal,
  type SubscriptionsTotals,
} from "@/lib/recurring/list";
import { listTransactions } from "@/lib/transactions/list";
import { ManualAccountButton } from "./banks/manual-account-button";

/**
 * Format a cents value with an "auto round" option — for the KPI strip where
 * "€1,495" reads better than "€1,495.00". Falls through to the full formatter
 * otherwise so we respect the active locale/currency.
 */
function fmtAmount(cents: number, currency: string, locale: string, round = false): string {
  if (!round) return formatAmount(cents, currency, locale);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

/**
 * Net-worth sparkline values. Prefers the real daily snapshot series once we
 * have ≥2 points; otherwise reconstructs the last few months by walking back
 * from the current balance and subtracting each prior month's net flow
 * (directionally truthful, not a true daily snapshot).
 */
function buildNetWorthSpark(
  seriesPoints: { netCents: number }[],
  totalCents: number,
  monthlyFlow: { netCents: number }[],
): number[] {
  if (seriesPoints.length >= 2) return seriesPoints.map((p) => p.netCents);
  const points: number[] = [totalCents];
  let running = totalCents;
  for (let i = monthlyFlow.length - 1; i >= 0; i--) {
    running -= monthlyFlow[i]?.netCents ?? 0;
    points.push(running);
  }
  return points.reverse();
}

/** A saving above zero, else 0 (also for an unknown one). */
function positivePart(cents: number | null): number {
  return Math.max(0, cents ?? 0);
}

/** Names the currencies this month's totals leave out, if any. */
function unconvertedNote(
  month: MonthSummary,
  t: (key: "monthUnconverted", values: { currencies: string }) => string,
): string | undefined {
  if (month.unconverted.length === 0) return undefined;
  return t("monthUnconverted", { currencies: [...month.unconverted].sort().join(", ") });
}

/**
 * The pill under net worth: net worth now against the end of last month (not
 * this month's savings against last month's). None while a balance has no
 * exchange rate, since it is missing from the total.
 */
function netWorthPill(
  total: { totalCents: number; unconverted: number },
  points: { date: string; netCents: number; complete: boolean }[],
  thisMonthNetCents: number | null,
): { pctFormatted: string; up: boolean } | null {
  if (total.unconverted > 0) return null;
  const pct = netWorthChangeVsLastMonth({
    points,
    totalCents: total.totalCents,
    thisMonthNetCents,
  });
  if (pct === null) return null;
  const sign = pct >= 0 ? "+" : "";
  return { pctFormatted: `${sign}${pct.toFixed(1)}%`, up: pct >= 0 };
}

/**
 * The brief quotes the subscriptions' monthly cost only when it is complete:
 * one left out (no rate, or a currency still unknown) would read as cheaper.
 */
function quotesSubsTotal(totals: SubscriptionsTotals): boolean {
  return totals.activeCount > 0 && isCompleteTotal(totals);
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ variant?: string; guest?: string }>;
}) {
  // In oauth mode there is no onboarding — users are provisioned on first
  // Google/Microsoft sign-in. Send unauthenticated visitors straight to /lock.
  const isOAuth = env().AUTH_MODE === "oauth";
  if (!isOAuth && !(await userExists())) redirect("/onboarding");
  const session = await getCurrentSession();
  if (!session) redirect("/lock");

  const sp = (await searchParams) ?? {};
  const variant: DashboardVariant = sp.variant === "focus" ? "focus" : "default";
  const showGuestWelcome = sp.guest === "1";

  const [t, tShell, locale] = await Promise.all([
    getTranslations("dashboard"),
    getTranslations("shell"),
    getLocale(),
  ]);
  const intlLocale = locale === "es" ? "es-ES" : "en-US";

  const [
    accountsTotal,
    months,
    topCategories,
    needsReview,
    recent,
    subsTotals,
    accountTiles,
    activeInsights,
    netWorthSeries,
    debtPlan,
    thisMonthNetInHome,
  ] = await Promise.all([
    getAccountsTotal(session.userId),
    // The flow chart's six months; the last one feeds the month KPIs.
    getMonthSummaries(session.userId, -5, 0),
    getTopCategoriesThisMonth(session.userId, 6, 0),
    getNeedsReviewCount(session.userId),
    listTransactions({ userId: session.userId, limit: 5 }),
    getActiveSubscriptionsTotals(session.userId),
    listAccountsWithInstitutions(session.userId),
    getVisibleInsights(session.userId, locale),
    getNetWorthSeries(session.userId, { days: 180 }),
    getDebtPlan(session.userId),
    getMonthNetInHome(session.userId, 0),
  ]);
  const monthlyFlow = toFlow(months, locale);
  const thisMonth = months[months.length - 1] as MonthSummary;

  const guestDialog = (
    <GuestWelcomeDialog
      show={showGuestWelcome}
      labels={{
        title: tShell("guestWelcomeTitle"),
        body: tShell("guestWelcomeBody"),
        cta: tShell("guestWelcomeCta"),
      }}
    />
  );

  // ── Empty dashboard: no accounts yet ──────────────────────────────────
  if (accountsTotal.accountCount === 0) {
    return (
      <>
        {guestDialog}
        <div className="mx-auto max-w-6xl">
          <NoDataState
            Icon={LineChart}
            title={t("noDataTitle")}
            description={t("noDataSubtitle")}
            manualAccountCurrency={debtPlan.home}
          />
        </div>
      </>
    );
  }

  // ── Derived data ──────────────────────────────────────────────────────
  const currency = accountsTotal.currency;
  const savedThisMonthCents = savedThisMonth(thisMonth);
  const monthNote = unconvertedNote(thisMonth, t);

  // Net-worth sparkline (real snapshots when available; see helper).
  const sparkValues = buildNetWorthSpark(
    netWorthSeries.points,
    accountsTotal.totalCents,
    monthlyFlow,
  );

  const delta = netWorthPill(accountsTotal, netWorthSeries.points, thisMonthNetInHome);

  const kpis = [
    {
      key: "income",
      label: t("income"),
      valueCents: thisMonth.incomeCents,
    },
    {
      key: "expenses",
      label: t("expenses"),
      valueCents: Math.abs(thisMonth.expenseCents),
    },
    {
      key: "saved",
      label: t("saved"),
      valueCents: savedThisMonthCents,
    },
  ];

  const monthlyFlowData = monthlyFlow.map((p) => ({
    label: p.shortLabel,
    incomeCents: p.incomeCents,
    expenseCents: p.expenseCents,
  }));

  // Donut segments: top categories this month, expense side only.
  const donutSegments = topCategories.map((c) => ({
    value: c.spentCents,
    color: c.color,
    label: locale === "es" ? c.nameEs : c.nameEn,
  }));
  const donutTotal = topCategories.reduce((sum, c) => sum + c.spentCents, 0);
  const donutLegend = topCategories.slice(0, 3).map((c) => ({
    label: locale === "es" ? c.nameEs : c.nameEn,
    color: c.color,
    valueCents: c.spentCents,
  }));

  // Category spend rows (Bento "Spending by category" card).
  const categoryRows: CategorySpendRow[] = topCategories.slice(0, 4).map((c) => {
    const budget = c.budgetMonthlyCents ?? 0;
    const pct = budget > 0 ? (c.spentCents / budget) * 100 : 0;
    return {
      categoryId: c.categoryId,
      name: locale === "es" ? c.nameEs : c.nameEn,
      icon: c.icon,
      color: c.color,
      spentCents: c.spentCents,
      budgetCents: budget > 0 ? budget : null,
      pct,
      over: budget > 0 && c.spentCents > budget,
    };
  });

  // Recent transactions for the activity card.
  const recentRows: RecentTransactionRow[] = recent.rows.map((r) => {
    const catName = r.categoryNameEs
      ? locale === "es"
        ? r.categoryNameEs
        : (r.categoryNameEn ?? r.categoryNameEs)
      : null;
    const sub = `${catName ?? t("uncategorizedShort")} · ${r.institutionName}`;
    return {
      id: r.id,
      merchant: r.merchantName ?? r.rawDescription,
      subLabel: sub,
      amountCents: r.amountCents,
      currency: r.currency,
      categoryIcon: r.categoryIcon,
      categoryColor: r.categoryColor,
    };
  });

  // Coach brief — deterministic copy derived from available signals.
  const savingCents = positivePart(savedThisMonthCents);
  const briefHighlight =
    savingCents > 0 ? fmtAmount(savingCents, currency, intlLocale, true) : null;
  const briefHeadline = savingCents > 0 ? t("briefHeadlineSaving") : t("briefHeadlineNeutral");
  const briefBody =
    needsReview > 0
      ? t("briefBodyReview", { count: needsReview })
      : quotesSubsTotal(subsTotals)
        ? t("briefBodySubs", {
            count: subsTotals.activeCount,
            amount: fmtAmount(subsTotals.monthlyTotalCents, currency, intlLocale, true),
          })
        : t("briefBodyGeneric");

  // Insights are now derived by the rule engine (Phase 7h).

  const debtCard =
    debtPlan.debts.length > 0 ? (
      <DebtPlanCard view={debtPlan} intlLocale={intlLocale} readOnly={!!session.isGuest} compact />
    ) : null;

  const variantSwitcher = (
    <VariantSwitcher
      active={variant}
      labels={{
        default: t("variantDefault"),
        focus: t("variantFocus"),
      }}
    />
  );

  // ── Focus variant: single-question layout ─────────────────────────────
  if (variant === "focus") {
    return (
      <>
        {guestDialog}
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="flex justify-end">{variantSwitcher}</div>
          <CoachBriefCard
            eyebrow={t("briefEyebrow")}
            headline={briefHeadline}
            highlight={briefHighlight ?? undefined}
            body={briefBody}
            openLabel={t("briefOpen")}
            askLabel={t("briefAsk")}
          />
          <TotalBalanceCard
            netWorthLabel={t("netWorth")}
            netWorthCents={accountsTotal.totalCents}
            baseCurrency={currency}
            intlLocale={intlLocale}
            sparkValues={sparkValues}
            delta={delta}
            vsLastMonthLabel={t("vsLastMonth")}
            kpis={kpis}
            note={monthNote}
          />
          {debtCard}
          {activeInsights.length > 0 ? (
            <InsightsList
              insights={activeInsights}
              titleLabel={t("insightsTitle")}
              dismissLabel={t("dismissInsight")}
            />
          ) : null}
        </div>
      </>
    );
  }

  // ── Default variant: balanced bento layout ────────────────────────────
  return (
    <>
      {guestDialog}
      <div className="mx-auto max-w-6xl">
        <div className="mb-3 flex justify-end">{variantSwitcher}</div>
        <div className="grid grid-cols-12 gap-4">
          {/* Hero row: net worth + coach brief */}
          <div className="col-span-12 lg:col-span-8">
            <TotalBalanceCard
              netWorthLabel={t("netWorth")}
              netWorthCents={accountsTotal.totalCents}
              baseCurrency={currency}
              intlLocale={intlLocale}
              sparkValues={sparkValues}
              delta={delta}
              vsLastMonthLabel={t("vsLastMonth")}
              kpis={kpis}
              note={monthNote}
            />
          </div>
          <div className="col-span-12 lg:col-span-4">
            <CoachBriefCard
              eyebrow={t("briefEyebrow")}
              headline={briefHeadline}
              highlight={briefHighlight ?? undefined}
              body={briefBody}
              openLabel={t("briefOpen")}
              askLabel={t("briefAsk")}
            />
          </div>

          {debtCard ? <div className="col-span-12">{debtCard}</div> : null}

          {/* Accounts row */}
          <div className="col-span-12">
            <div className="mb-3 mt-1 flex items-center justify-between">
              <h2 className="text-[16px] font-semibold tracking-tight">{t("yourAccounts")}</h2>
              <div className="flex items-center gap-2">
                {session.isGuest ? null : (
                  <ManualAccountButton currency={debtPlan.home} size="sm" />
                )}
                <Button asChild variant="outline" size="sm">
                  <Link href="/settings/bank">
                    <Plus className="h-3.5 w-3.5" />
                    {t("addAccount")}
                  </Link>
                </Button>
              </div>
            </div>
            <div
              className="grid gap-3.5"
              style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}
            >
              {accountTiles.map((a) => (
                <BankTile
                  key={a.id}
                  institutionName={a.institutionName}
                  institutionLogoUrl={a.institutionLogoUrl}
                  accountLabel={a.accountName}
                  last4={a.ibanLast4}
                  balanceCents={a.balanceCents}
                  currency={a.currency}
                  intlLocale={intlLocale}
                  href={`/transactions?accountId=${a.id}`}
                />
              ))}
              <AddBankTile
                href="/settings/bank"
                title={t("addAccount")}
                subtitle={t("addAccountHint")}
              />
            </div>
          </div>

          {/* Flow + donut */}
          <div className="col-span-12 lg:col-span-7">
            <MonthlyFlowCard
              title={t("monthlyFlow")}
              subtitle={t("monthlyFlowSub")}
              incomeLabel={t("income")}
              expenseLabel={t("expenses")}
              data={monthlyFlowData}
              currency={currency}
              intlLocale={intlLocale}
            />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <DonutCard
              title={t("monthSpend", { month: monthlyFlow.at(-1)?.shortLabel ?? "" })}
              subtitle={t("monthSpendSub")}
              segments={donutSegments}
              totalCents={donutTotal}
              currency={currency}
              intlLocale={intlLocale}
              totalCaption={t("thisMonth")}
              legend={donutLegend}
              emptyLabel={t("noCategorySpend")}
            />
          </div>

          {/* Recent + categories */}
          <div className="col-span-12 lg:col-span-7">
            <RecentTransactionsCard
              title={t("recentActivity")}
              seeAllLabel={t("viewAll")}
              emptyLabel={t("noActivity")}
              rows={recentRows}
              intlLocale={intlLocale}
            />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <CategoriesCard
              title={t("topCategories")}
              viewAllLabel={t("viewAll")}
              rows={categoryRows}
              emptyLabel={t("noCategorySpend")}
              currency={currency}
              intlLocale={intlLocale}
            />
          </div>

          {/* Insights list (Phase 7h) */}
          {activeInsights.length > 0 ? (
            <div className="col-span-12">
              <InsightsList
                insights={activeInsights}
                titleLabel={t("insightsTitle")}
                dismissLabel={t("dismissInsight")}
              />
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
