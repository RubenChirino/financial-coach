import { ListMinus, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { NoDataState } from "@/components/no-data-state";
import { PullToRefresh } from "@/components/pull-to-refresh";
import { TourButton } from "@/components/tour-button";
import { ExportButton } from "@/components/transactions/export-sheet";
import { SpendingHeatmap } from "@/components/transactions/spending-heatmap";
import { TransactionsView } from "@/components/transactions/transactions-view";
import { Button } from "@/components/ui/button";
import { getDailyCumulativeSpend, getTopMerchants } from "@/lib/accounts/spending";
import { getCurrentSession } from "@/lib/auth/session";
import { listAccountsWithInstitutions } from "@/lib/dashboard/summary";
import { monthLabel } from "@/lib/format/month";
import { paceAgainst } from "@/lib/home/month";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { getTour } from "@/lib/tours";
import { listCategoryOptionsAction } from "@/lib/transactions/actions";
import { parseTransactionQuery } from "@/lib/transactions/filters";
import { getSpendingHeatmap } from "@/lib/transactions/heatmap";
import { latestDataMonthOffset } from "@/lib/transactions/latest-month";
import {
  getTransactionStats,
  getTransactionTotals,
  listTransactions,
} from "@/lib/transactions/list";
import { CategorizeNowButton } from "./categorize-now-button";
import { MonthCards, missingRates } from "./month-cards";

export const dynamic = "force-dynamic";

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const { userId } = session;

  const query = parseTransactionQuery((await searchParams) ?? {});
  // Scoped to the user, so a foreign account id just lists nothing.
  const scope = {
    userId,
    needsReviewOnly: query.review,
    query: query.q || undefined,
    accountId: query.accountId,
    dates: query.dates.length > 0 ? query.dates : undefined,
  };

  // One clock for the month picked and the reads of it, which could otherwise
  // fall either side of midnight at a month's end.
  const now = new Date();
  // The month cards are about every account, so they step aside for a search,
  // one account or the review list. Picking days on the calendar keeps them.
  const everything = !query.review && !query.q && !query.accountId;
  const [t, tMonth, locale, tour] = await Promise.all([
    getTranslations("transactions"),
    getTranslations("home.month"),
    getLocale(),
    getTour("transactions", [{}, { element: "#heatmap", side: "bottom" }, {}]),
  ]);
  const intlLocale = intlLocaleFor(locale);
  const [list, totals, stats, options, accounts, heatmap] = await Promise.all([
    listTransactions(scope),
    // In / out / net over everything these filters match, not just page one.
    getTransactionTotals(scope),
    getTransactionStats(userId),
    listCategoryOptionsAction(),
    listAccountsWithInstitutions(userId),
    getSpendingHeatmap(userId, query.heatmapYear ?? "auto"),
  ]);
  // After the totals, which sync any missing rate the cards need too. Only
  // when they show, and an extra: the list stands without them.
  const month = everything
    ? await loadMonthCards(userId, now).catch((err: unknown) => {
        console.warn(
          "[transactions] month cards skipped:",
          err instanceof Error ? err.message : err,
        );
        return null;
      })
    : null;

  const cards = month?.cards ?? null;

  if (Number(stats.count) === 0) {
    return (
      <div className="mx-auto max-w-6xl">
        <NoDataState Icon={ListMinus} title={t("empty")} description={t("emptyHint")} />
      </div>
    );
  }

  const exportAccounts = accounts.map((a) => ({
    id: a.id,
    label: `${a.institutionName} · ${a.accountName}${a.ibanLast4 ? ` ··${a.ibanLast4}` : ""}`,
  }));
  const hasCards =
    cards !== null &&
    (paceAgainst(cards[0], cards[1]) !== null ||
      cards[2].merchants.length > 0 ||
      // Spending with no rate is still spending: the cards say why it isn't shown.
      missingRates(cards).length > 0);

  return (
    <PullToRefresh>
      <div className="mx-auto max-w-6xl space-y-4">
        <TransactionsView
          rows={list.rows}
          initialNextCursor={list.nextCursor}
          filterTotals={totals}
          categoryOptions={options}
          locale={locale}
          intlLocale={intlLocale}
          query={query}
          accountLabel={exportAccounts.find((a) => a.id === query.accountId)?.label}
          needsReview={Number(stats.needsReview) || 0}
          accountCount={accounts.length}
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              {/* A guest can't add one: Import only offers them the sample data. */}
              {session.isGuest ? null : (
                <Button asChild size="sm">
                  <Link href="/import#import-manual-card">
                    <Plus aria-hidden /> {t("add")}
                  </Link>
                </Button>
              )}
              <CategorizeNowButton label={t("categorizeNow")} busyLabel={t("categorizing")} />
              <ExportButton
                accounts={exportAccounts}
                currency={totals.currency}
                intlLocale={intlLocale}
                locale={locale}
              />
              <TourButton {...tour} />
            </div>
          }
          heatmap={
            <div id="heatmap">
              <SpendingHeatmap data={heatmap} query={query} intlLocale={intlLocale} />
            </div>
          }
          aside={
            month && cards && hasCards ? (
              <MonthCards
                label={
                  month.offset === 0 ? tMonth("title") : monthLabel(cards[0].month, intlLocale)
                }
                complete={month.offset < 0}
                pace={{ current: cards[0], previous: cards[1] }}
                merchants={cards[2].merchants}
                unconverted={cards[2].unconverted}
                currency={cards[2].currency}
                intlLocale={intlLocale}
              />
            ) : null
          }
        />
      </div>
    </PullToRefresh>
  );
}

/** This month's spending, the month before's and its top shops, in the latest month with data. */
async function loadMonthCards(userId: number, now: Date) {
  const offset = await latestDataMonthOffset(userId, now);
  const [current, previous, top] = await Promise.all([
    getDailyCumulativeSpend(userId, offset, now),
    getDailyCumulativeSpend(userId, offset - 1, now),
    getTopMerchants(userId, { offset, limit: 5, now }),
  ]);
  return { offset, cards: [current, previous, top] as const };
}
