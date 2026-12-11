import { LineChart } from "lucide-react";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { GuestWelcomeDialog } from "@/components/guest/guest-welcome-dialog";
import { AccountCards } from "@/components/home/account-cards";
import { CoachCard } from "@/components/home/coach-card";
import { DebtCard } from "@/components/home/debt-card";
import { FlowCard } from "@/components/home/flow-card";
import { HomeActions } from "@/components/home/home-actions";
import { InsightRow } from "@/components/home/insight-row";
import { MonthCard } from "@/components/home/month-card";
import { NetWorthHero } from "@/components/home/net-worth-hero";
import { RecentCard } from "@/components/home/recent-card";
import { SpendingCard } from "@/components/home/spending-card";
import { ViewSwitcher } from "@/components/home/view-switcher";
import { Money } from "@/components/money/money";
import { NoDataState } from "@/components/no-data-state";
import { getCurrentSession } from "@/lib/auth/session";
import { userExists } from "@/lib/auth/user";
import { env } from "@/lib/env";
import { getHomeData, type HomeData } from "@/lib/home/data";
import { monthSteps } from "@/lib/home/month";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { isCompleteTotal } from "@/lib/recurring/list";

type HomeT = Awaited<ReturnType<typeof getTranslations<"home">>>;

/** What the hero's figure or line leaves out, in words. */
function heroNotes(data: HomeData, t: HomeT): string[] {
  const { breakdown, portfolio, ranges, approximate } = data;
  const notes: string[] = [];
  if (breakdown.unconverted > 0)
    notes.push(t("netWorth.notes.unconverted", { count: breakdown.unconverted }));
  if (portfolio.unpriced) notes.push(t("netWorth.notes.unpriced"));
  const drawn = Object.keys(ranges).length > 0;
  if (!portfolio.historyKnown) notes.push(t("netWorth.notes.noPortfolioHistory"));
  else if (!drawn && breakdown.unconverted === 0) notes.push(t("netWorth.notes.noHistory"));
  if (drawn && approximate) notes.push(t("netWorth.notes.approximate"));
  if (drawn && data.backfilled) notes.push(t("netWorth.notes.backfilled"));
  return notes;
}

/** The coach's line: fixed copy picked from the signals at hand, no model call. */
function coachLine(data: HomeData, t: HomeT, intlLocale: string) {
  const { currency } = data;
  const amount = (cents: number) => () => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round />
  );
  const saving = data.isCurrentMonth ? (data.savedCents ?? 0) : 0;
  const subs = data.subscriptions;
  return {
    headline: saving > 0 ? t.rich("coach.saving", { amount: amount(saving) }) : t("coach.neutral"),
    body:
      data.needsReview > 0
        ? t("coach.review", { count: data.needsReview })
        : // A subscription left out of the total would make it read as cheaper.
          subs.activeCount > 0 && isCompleteTotal(subs)
          ? t.rich("coach.subscriptions", {
              count: subs.activeCount,
              amount: amount(subs.monthlyTotalCents),
            })
          : t("coach.generic"),
  };
}

export default async function HomePage({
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
  const focus = sp.variant === "focus";

  const [t, tShell, locale] = await Promise.all([
    getTranslations("home"),
    getTranslations("shell"),
    getLocale(),
  ]);
  const intlLocale = intlLocaleFor(locale);
  const data = await getHomeData(session.userId, locale);

  const guestDialog = (
    <GuestWelcomeDialog
      show={sp.guest === "1"}
      labels={{
        title: tShell("guestWelcomeTitle"),
        body: tShell("guestWelcomeBody"),
        cta: tShell("guestWelcomeCta"),
      }}
    />
  );

  if (data.isEmpty) {
    return (
      <>
        {guestDialog}
        <div className="mx-auto max-w-6xl">
          <NoDataState
            Icon={LineChart}
            title={t("noData.title")}
            description={t("noData.body")}
            manualAccountCurrency={data.currency}
          />
        </div>
      </>
    );
  }

  const { currency, month } = data;
  const isGuest = !!session.isGuest;
  const spentCents = Math.abs(month.expenseCents);
  const monthName = (() => {
    const text = new Intl.DateTimeFormat(intlLocale, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${month.month}-01T00:00:00Z`));
    return text.charAt(0).toLocaleUpperCase(intlLocale) + text.slice(1);
  })();
  const categories = data.categories.map((c) => ({
    key: c.slug,
    name: locale === "es" ? c.nameEs : c.nameEn,
    spentCents: c.spentCents,
    budgetCents: c.budgetMonthlyCents,
    unconverted: c.unconverted,
  }));

  const hero = (
    <NetWorthHero
      breakdown={data.breakdown}
      ranges={data.ranges}
      notes={heroNotes(data, t)}
      intlLocale={intlLocale}
    >
      <HomeActions
        isGuest={isGuest}
        currency={currency}
        labels={{
          addTransaction: t("actions.addTransaction"),
          addAccount: t("actions.addAccount"),
          connectBank: t("actions.connectBank"),
          addByHand: t("actions.addByHand"),
          askCoach: t("actions.askCoach"),
          more: t("actions.more"),
          importFile: t("actions.importFile"),
          budgets: t("actions.budgets"),
          goals: t("actions.goals"),
          subscriptions: t("actions.subscriptions"),
          allTransactions: t("actions.allTransactions"),
        }}
      />
    </NetWorthHero>
  );
  const insights = (
    <InsightRow
      insights={data.insights}
      title={t("insights.title")}
      dismissLabel={t("insights.dismiss")}
    />
  );
  const monthCard = (
    <MonthCard
      title={data.isCurrentMonth ? t("month.title") : monthName}
      currency={currency}
      intlLocale={intlLocale}
      incomeCents={month.incomeCents}
      spentCents={spentCents}
      savedCents={data.savedCents}
      steps={
        data.savedCents === null
          ? []
          : monthSteps({
              incomeCents: month.incomeCents,
              spentCents,
              categories: categories.map((c) => ({ ...c, label: c.name })),
              labels: {
                income: t("month.income"),
                rest: t("month.rest"),
                saved: t("month.saved"),
              },
            })
      }
      pace={data.pace}
      complete={!data.isCurrentMonth}
      note={
        month.unconverted.length > 0
          ? t("month.unconverted", { currencies: [...month.unconverted].sort().join(", ") })
          : undefined
      }
    />
  );
  const coach = <CoachCard {...coachLine(data, t, intlLocale)} />;
  const debts =
    data.debtPlan.debts.length > 0 ? (
      <DebtCard view={data.debtPlan} intlLocale={intlLocale} />
    ) : null;
  const switcher = (
    <div className="flex justify-end">
      <ViewSwitcher active={focus ? "focus" : "overview"} />
    </div>
  );

  // Focus: the few things worth a look today, in one column.
  if (focus) {
    return (
      <>
        {guestDialog}
        <div className="mx-auto max-w-3xl space-y-6">
          {switcher}
          {coach}
          {hero}
          {monthCard}
          {debts}
          {insights}
        </div>
      </>
    );
  }

  return (
    <>
      {guestDialog}
      <div className="mx-auto max-w-6xl space-y-6">
        {switcher}
        {hero}
        {insights}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7">{monthCard}</div>
          <div className="flex min-w-0 flex-col gap-4 lg:col-span-5">
            {coach}
            <RecentCard rows={data.recent} locale={locale} intlLocale={intlLocale} />
          </div>
        </div>
        <AccountCards
          groups={data.groups}
          portfolio={data.portfolio}
          emergencyMonths={data.emergencyMonths}
          currency={currency}
          intlLocale={intlLocale}
        />
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-5">
            <SpendingCard
              title={
                data.isCurrentMonth
                  ? t("spending.title")
                  : t("spending.titleMonth", { month: monthName })
              }
              categories={categories}
              currency={currency}
              intlLocale={intlLocale}
              day={data.pace.current.cumulative.length}
              daysInMonth={data.pace.current.daysInMonth}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
            <FlowCard
              months={data.flow}
              currency={currency}
              intlLocale={intlLocale}
              unconverted={data.flowUnconverted}
            />
            {debts}
          </div>
        </div>
      </div>
    </>
  );
}
