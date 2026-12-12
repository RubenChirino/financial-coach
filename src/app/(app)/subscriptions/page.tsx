import { Repeat, TriangleAlert } from "lucide-react";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { HeroAmount } from "@/components/money/hero-amount";
import { Money } from "@/components/money/money";
import { NoDataState } from "@/components/no-data-state";
import { EmptyState } from "@/components/ui/empty-state";
import { hasFinancialData } from "@/lib/accounts/has-data";
import { getCurrentSession, isGuestSession } from "@/lib/auth/session";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import {
  getUpcomingRenewals,
  listSubscriptionsInHome,
  type SubscriptionsTotals,
  subscriptionsTotalsOf,
} from "@/lib/recurring/list";
import { findPriceIncreases } from "@/lib/recurring/price-increase";
import { RenewalsCard } from "./renewals-card";
import { RunDetectionButton } from "./run-detection-button";
import { SubscriptionList } from "./subscription-list";

export const dynamic = "force-dynamic";

/** A quarterly charge always falls inside it. */
const RENEWAL_DAYS = 95;

export default async function SubscriptionsPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const { userId } = session;
  const now = new Date();

  const [t, locale, isGuest, { home, rows }, renewals, hasData] = await Promise.all([
    getTranslations("subscriptions"),
    getLocale(),
    isGuestSession(),
    listSubscriptionsInHome(userId),
    getUpcomingRenewals(userId, { withinDays: RENEWAL_DAYS, now }),
    hasFinancialData(userId),
  ]);
  const intlLocale = intlLocaleFor(locale);
  // Detection writes, so guests can't run it.
  const detect = isGuest ? null : (
    <RunDetectionButton
      label={t("runDetection")}
      busyLabel={t("running")}
      errorText={t("runError")}
    />
  );

  if (!hasData || rows.length === 0) {
    return (
      <div className="mx-auto max-w-6xl">
        {hasData ? (
          <EmptyState
            Icon={Repeat}
            title={t("emptyTitle")}
            description={t("emptyBody")}
            action={detect ?? undefined}
          />
        ) : (
          <NoDataState Icon={Repeat} title={t("noDataTitle")} description={t("noDataBody")} />
        )}
      </div>
    );
  }

  const rises = new Map(
    (await findPriceIncreases(userId, rows, home)).map((r) => [r.subscriptionId, r]),
  );
  const totals = subscriptionsTotalsOf(rows);
  // Dearest a month first; those with no known cost in the home currency last.
  const active = rows
    .filter((s) => s.isActive)
    .sort((a, b) => (b.homeMonthlyCents ?? -1) - (a.homeMonthlyCents ?? -1));
  const inactive = rows.filter((s) => !s.isActive);
  const list = {
    widestCents: Math.max(1, ...active.map((s) => s.homeMonthlyCents ?? 0)),
    rises,
    locale,
    intlLocale,
    readOnly: isGuest,
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <section aria-labelledby="monthly-cost" className="space-y-4">
        <div>
          <h2 id="monthly-cost" className="text-callout font-medium text-ink-2">
            {t("monthlyTotal")}
          </h2>
          <HeroAmount cents={totals.monthlyTotalCents} currency={home} intlLocale={intlLocale} />
          <p className="mt-1 text-callout text-ink-2">
            {t.rich("yearlyTotal", {
              amt: () => (
                <Money
                  cents={totals.yearlyTotalCents}
                  currency={home}
                  intlLocale={intlLocale}
                  className="font-semibold text-ink-1"
                />
              ),
            })}
            {" · "}
            {t("activeCount", { count: totals.activeCount })}
          </p>
          <TotalNotes totals={totals} t={t} />
        </div>
        {detect}
      </section>

      {/* Renewals first on a phone: what is about to be charged. Beside the list on desktop. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        {renewals.length > 0 ? (
          <div className="min-w-0 lg:order-last">
            <RenewalsCard
              renewals={renewals}
              days={RENEWAL_DAYS}
              now={now}
              intlLocale={intlLocale}
            />
          </div>
        ) : null}
        <div className="min-w-0 space-y-4">
          {active.length > 0 ? (
            <SubscriptionList title={t("active")} rows={active} {...list} />
          ) : null}
          {inactive.length > 0 ? (
            <SubscriptionList title={t("inactive")} rows={inactive} {...list} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

type Translator = Awaited<ReturnType<typeof getTranslations<"subscriptions">>>;

/** What the totals leave out, and why. */
function TotalNotes({ totals, t }: { totals: SubscriptionsTotals; t: Translator }) {
  const notes: string[] = [];
  if (totals.unconverted.length > 0) {
    notes.push(t("unconverted", { currencies: totals.unconverted.join(", ") }));
  }
  if (totals.unknownCurrency > 0) {
    notes.push(t("unknownCurrency", { count: totals.unknownCurrency }));
  }
  return notes.map((n) => (
    <p key={n} className="mt-2 flex items-start gap-2 text-subhead text-ink-2">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
      {n}
    </p>
  ));
}
