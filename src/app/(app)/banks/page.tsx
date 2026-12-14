import { Landmark, Plus, Settings2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AssetsDebts } from "@/components/accounts/assets-debts";
import { InterestOverview } from "@/components/accounts/interest-overview";
import { InterestSummaryCard } from "@/components/accounts/interest-summary-card";
import { DebtPlanCard } from "@/components/debts/debt-plan-card";
import { HeroAmount } from "@/components/money/hero-amount";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { RouteSheet } from "@/components/ui/route-sheet";
import { getAccountSeries } from "@/lib/accounts/account-series";
import { getCurrentSession, isGuestSession } from "@/lib/auth/session";
import { listInstitutionGroups } from "@/lib/dashboard/summary";
import { getDebtPlan } from "@/lib/debts/data";
import { trendOf } from "@/lib/home/account-groups";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { getInterestSummary, getInterestViews } from "@/lib/interest/overview";
import { getNetWorthBreakdown } from "@/lib/networth/unified";
import { cn } from "@/lib/utils";
import { SyncButton } from "../settings/bank/sync-button";
import { InstitutionCard } from "./institution-card";
import { ManualAccountButton } from "./manual-account-button";

export const dynamic = "force-dynamic";

/** The providers a sync asks for new data; demo and by-hand accounts have nowhere to ask. */
const SYNCED = new Set(["gocardless", "truelayer"]);

export default async function BanksPage({
  searchParams,
}: {
  searchParams?: Promise<{ interest?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const { userId } = session;
  // Guests cannot link a bank — every provider action refuses them — so the
  // connect affordances are hidden rather than shown as locked doors.
  const isGuest = await isGuestSession();

  const [t, tCommon, locale, groups, breakdown, series, debtPlan] = await Promise.all([
    getTranslations("bank"),
    getTranslations("common"),
    getLocale(),
    listInstitutionGroups(userId),
    getNetWorthBreakdown(userId, { portfolioCents: null }),
    getAccountSeries(userId, { days: 31 }),
    getDebtPlan(userId),
  ]);
  const intlLocale = intlLocaleFor(locale);
  const sp = (await searchParams) ?? {};

  if (groups.length === 0) {
    return (
      <div className="mx-auto max-w-6xl">
        <EmptyState
          Icon={Landmark}
          title={isGuest ? tCommon("guestNoBankTitle") : t("noConnections")}
          description={isGuest ? tCommon("guestNoBankBody") : t("noConnectionsHintReady")}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button asChild>
                <Link href={isGuest ? "/import" : "/settings/bank"}>
                  {isGuest ? tCommon("importTransactionsGuest") : t("addBank")}
                </Link>
              </Button>
              {isGuest ? null : <ManualAccountButton currency={breakdown.currency} />}
            </div>
          }
        />
      </div>
    );
  }

  const count = groups.reduce((n, g) => n + g.accounts.length, 0);
  const trends = new Map(
    groups.flatMap((g) => g.accounts.map((a) => [a.id, trendOf(series.get(a.id))] as const)),
  );
  const hasTrend = [...trends.values()].some((trend) => trend !== null);
  const hasDebts = debtPlan.debts.length > 0;

  // The account whose interest overview the URL opens, and its bank.
  const opened = groups
    .flatMap((g) => g.accounts.map((a) => ({ a, g })))
    .find(({ a }) => a.id === Number(sp.interest));
  const [interest, openedViews] = await Promise.all([
    getInterestSummary(userId, breakdown.currency),
    opened ? getInterestViews(userId, { accountIds: [opened.a.id] }) : null,
  ]);
  const openedView = opened ? (openedViews?.get(opened.a.id) ?? null) : null;
  const hasSide = hasDebts || interest !== null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <section
        aria-labelledby="accounts-total"
        className="grid grid-cols-1 items-end gap-6 lg:grid-cols-2"
      >
        <div className="space-y-4">
          <div>
            <h2 id="accounts-total" className="text-callout font-medium text-ink-2">
              {t("totalBalance")}
            </h2>
            <HeroAmount
              cents={breakdown.totalCents}
              currency={breakdown.currency}
              intlLocale={intlLocale}
            />
            <p className="mt-1 text-subhead text-ink-2">{t("accountsCount", { count })}</p>
            {breakdown.unconverted > 0 ? (
              <p className="mt-2 flex items-start gap-2 text-subhead text-ink-2">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
                {t("overview.unconverted", { count: breakdown.unconverted })}
              </p>
            ) : null}
          </div>
          {isGuest ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm">
                <Link href="/settings/bank">
                  <Plus aria-hidden /> {t("addBank")}
                </Link>
              </Button>
              <ManualAccountButton currency={breakdown.currency} size="sm" />
              {groups.some((g) => g.source === "bank" && SYNCED.has(g.provider)) ? (
                <SyncButton label={t("syncAll")} size="sm" />
              ) : null}
            </div>
          )}
        </div>
        {breakdown.lines.length > 0 ? (
          <AssetsDebts breakdown={breakdown} intlLocale={intlLocale} />
        ) : null}
      </section>

      <div
        className={cn(
          "grid grid-cols-1 items-start gap-4",
          hasSide && "lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)]",
        )}
      >
        <section aria-labelledby="institutions" className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="institutions" className="text-headline text-ink-1">
              {t("institutions")}
            </h2>
            <Button asChild variant="ghost" size="sm">
              <Link href="/settings/bank">
                <Settings2 aria-hidden /> {t("manageConnections")}
              </Link>
            </Button>
          </div>
          <div className={cn("grid grid-cols-1 items-start gap-4", !hasSide && "md:grid-cols-2")}>
            {groups.map((g) => (
              <InstitutionCard
                key={g.requisitionId}
                group={g}
                homeCents={breakdown.accountHomeCents}
                trends={trends}
                currency={breakdown.currency}
                intlLocale={intlLocale}
                readOnly={isGuest}
              />
            ))}
          </div>
          {hasTrend ? <p className="text-caption text-ink-3">{t("trendNote")}</p> : null}
        </section>
        {hasSide ? (
          <div className="flex min-w-0 flex-col gap-4">
            {interest ? <InterestSummaryCard summary={interest} intlLocale={intlLocale} /> : null}
            {hasDebts ? (
              <DebtPlanCard view={debtPlan} intlLocale={intlLocale} readOnly={isGuest} />
            ) : null}
          </div>
        ) : null}
      </div>
      {opened && openedView ? (
        <RouteSheet
          key={opened.a.id}
          closeHref="/banks"
          returnTo={`#account-${opened.a.id} a`}
          title={t("interest.title")}
          description={opened.a.name}
        >
          <InterestOverview
            view={openedView}
            account={opened.a}
            institutionName={opened.g.source === "bank" ? opened.g.institutionName : null}
            intlLocale={intlLocale}
            readOnly={isGuest}
          />
        </RouteSheet>
      ) : null}
    </div>
  );
}
