import {
  Check,
  ChevronRight,
  Lightbulb,
  PiggyBank,
  ShieldCheck,
  Target,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { BarList } from "@/components/charts/bar-list";
import { ChartFrame } from "@/components/charts/chart-frame";
import { HeroAmount } from "@/components/money/hero-amount";
import { Money } from "@/components/money/money";
import { NoDataState } from "@/components/no-data-state";
import { PageMessages } from "@/components/page-messages";
import { TourButton } from "@/components/tour-button";
import { GlassCard } from "@/components/ui/glass-card";
import { GroupCard } from "@/components/ui/group-card";
import { hasFinancialData } from "@/lib/accounts/has-data";
import { getCurrentSession } from "@/lib/auth/session";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import {
  buildOpportunities,
  type OpportunitiesResult,
  type Outlook,
} from "@/lib/opportunities/opportunities";
import { getInvestorProfile } from "@/lib/opportunities/profile";
import { getTour } from "@/lib/tours";
import { ProfileForm } from "./profile-form";

export const dynamic = "force-dynamic";

export default async function OpportunitiesPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const { userId } = session;

  const [t, messages, locale, profile, hasData, tour] = await Promise.all([
    getTranslations("opportunities"),
    getMessages(),
    getLocale(),
    getInvestorProfile(userId),
    hasFinancialData(userId),
    getTour("opportunities", [
      {},
      { element: "#opp-list", side: "bottom" },
      { element: "#opp-profile", side: "top" },
      { element: "#opp-disclaimer", side: "top" },
    ]),
  ]);
  const data = hasData ? await buildOpportunities(userId) : null;

  return (
    <PageMessages messages={{ opportunities: messages.opportunities }}>
      <div className="mx-auto max-w-6xl space-y-6">
        <div id="opp-list" className="space-y-4">
          {data ? (
            <Opportunities data={data} locale={locale} tour={<TourButton {...tour} />} />
          ) : (
            <>
              {/* The tour still explains the profile below before there is data. */}
              <div className="flex justify-end">
                <TourButton {...tour} />
              </div>
              <NoDataState
                Icon={Lightbulb}
                title={t("noDataTitle")}
                description={t("noDataBody")}
              />
            </>
          )}
        </div>

        <GlassCard asChild>
          <section id="opp-profile" aria-labelledby="opp-profile-title">
            <h2 id="opp-profile-title" className="text-title">
              {t("profileTitle")}
            </h2>
            <p className="mt-1 mb-5 text-callout text-ink-2">{t("profileIntro")}</p>
            <ProfileForm initial={profile} readOnly={session.isGuest === true} />
          </section>
        </GlassCard>

        <p id="opp-disclaimer" className="text-subhead text-ink-3">
          {t("disclaimer")}
        </p>
      </div>
    </PageMessages>
  );
}

async function Opportunities({
  data,
  locale,
  tour,
}: {
  data: OpportunitiesResult;
  locale: string;
  tour: ReactNode;
}) {
  const t = await getTranslations("opportunities");
  const { currency, savings, outlook, forecastGaps } = data;
  const intlLocale = intlLocaleFor(locale);
  const money = (cents: number) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  const nameOf = (c: { nameEn: string; nameEs: string }) => (locale === "es" ? c.nameEs : c.nameEn);
  const gaps = [
    forecastGaps.missingRate ? t("forecastIncomplete") : null,
    forecastGaps.unknownCurrency ? t("forecastUnknownCurrency") : null,
    // With a gap above no goal is projected, whatever its currency. Without
    // one this shows even alone: nothing else says the goal is missing.
    !forecastGaps.missingRate && !forecastGaps.unknownCurrency && data.goalsUnconverted.length > 0
      ? t("goalsNoRate", { currencies: data.goalsUnconverted.join(", ") })
      : null,
  ].filter((g) => g !== null);

  return (
    <>
      <section aria-labelledby="opp-total" className="flex items-start justify-between gap-3">
        <div>
          <h2 id="opp-total" className="text-callout font-medium text-ink-2">
            {t(savings.length === 0 ? "upToNone" : data.upToPartial ? "upToKnown" : "upTo")}
          </h2>
          {savings.length > 0 ? (
            <HeroAmount cents={data.upToCents} currency={currency} intlLocale={intlLocale} />
          ) : null}
          <p className="mt-1 flex items-center gap-1.5 text-callout text-ink-2">
            {savings.length > 0 ? (
              t("upToSub", { count: savings.length })
            ) : (
              <>
                <Check aria-hidden className="size-4 shrink-0 text-gain" />
                {t("noOpportunities")}
              </>
            )}
          </p>
        </div>
        {tour}
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {savings.length > 0 ? (
          <GlassCard asChild>
            <section aria-labelledby="opp-savings">
              <h2 id="opp-savings" className="mb-4 text-headline">
                {t("opportunitiesTitle")}
              </h2>
              <ChartFrame title={t("opportunitiesTitle")} readable>
                <BarList
                  items={savings.map((s) => ({
                    key: `${s.kind}-${s.categoryId}`,
                    value: s.monthlyCents,
                    href:
                      s.kind === "subscription_overlap"
                        ? "/subscriptions"
                        : `/categories?id=${s.categoryId}`,
                    label:
                      s.kind === "subscription_overlap"
                        ? t("subOverlapTitle", { count: s.count, category: nameOf(s.category) })
                        : t(s.atLeast ? "overspendTitleAtLeast" : "overspendTitle", {
                            category: nameOf(s.category),
                            pct: s.pct,
                          }),
                    display: money(s.monthlyCents),
                    sub:
                      s.kind === "subscription_overlap"
                        ? t(s.partial ? "subOverlapBodyPartial" : "subOverlapBody")
                        : t(s.atLeast ? "overspendBodyAtLeast" : "overspendBody"),
                  }))}
                />
              </ChartFrame>
            </section>
          </GlassCard>
        ) : null}
        {outlook.length > 0 || gaps.length > 0 ? (
          <GroupCard title={t("outlookTitle")} heading="h2">
            {gaps.map((note) => (
              <p key={note} className="flex items-start gap-2 px-3 pb-3 text-subhead text-ink-2">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
                {note}
              </p>
            ))}
            <ul className="m-0 list-none p-0">
              {outlook.map((o) => (
                <li key={o.kind === "goal_projection" ? `goal-${o.goal.id}` : o.kind}>
                  <OutlookRow outlook={o} intlLocale={intlLocale} t={t} money={money} />
                </li>
              ))}
            </ul>
          </GroupCard>
        ) : null}
      </div>
    </>
  );
}

const OUTLOOK = {
  savings_runway: { Icon: PiggyBank, href: "/predictions" },
  goal_projection: { Icon: Target, href: "/goals" },
  emergency_gap: { Icon: ShieldCheck, href: "/goals" },
} as const;

function OutlookRow({
  outlook: o,
  intlLocale,
  t,
  money,
}: {
  outlook: Outlook;
  intlLocale: string;
  t: Awaited<ReturnType<typeof getTranslations<"opportunities">>>;
  money: (cents: number) => ReactNode;
}) {
  const month = (d: Date) =>
    new Intl.DateTimeFormat(intlLocale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
      d,
    );
  const { Icon, href } = OUTLOOK[o.kind];
  let title: ReactNode;
  let body: ReactNode;
  if (o.kind === "savings_runway") {
    title = t("savingsRunwayTitle", { months: o.months });
    body = t.rich(o.totalCents > 0 ? "savingsRunwayBody" : "savingsRunwayDeficit", {
      amount: () => money(Math.abs(o.totalCents)),
    });
  } else if (o.kind === "emergency_gap") {
    title = t("emergencyTitle");
    body = t.rich("emergencyBody", {
      three: () => money(o.threeMonthsCents),
      six: () => money(o.sixMonthsCents),
    });
  } else {
    const p = o.projection;
    title = o.goal.title;
    const date = p ? (p.reaches ? p.by : p.deadline) : null;
    body = !p
      ? t("goalProjectionStalled")
      : date === null
        ? t.rich("goalBeyond", { amount: () => money(p.monthlyCents) })
        : t.rich(p.reaches ? "goalReaches" : "goalShort", {
            amount: () => money(p.monthlyCents),
            date: month(date),
          });
  }
  return (
    <Link
      href={href}
      className="flex items-start gap-3 rounded-card px-3 py-3 transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    >
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-control bg-glass-2 text-headline text-hub-accent"
      >
        {o.kind === "goal_projection" ? o.goal.emoji : <Icon className="size-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-callout font-medium text-ink-1 [overflow-wrap:anywhere]">
          {title}
        </span>
        <span className="mt-0.5 block text-subhead text-ink-2">{body}</span>
      </span>
      <ChevronRight aria-hidden className="mt-3 size-4 shrink-0 text-ink-3" />
    </Link>
  );
}
