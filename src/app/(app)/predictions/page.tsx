import { TrendingUp, TriangleAlert, Wallet } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { BarList } from "@/components/charts/bar-list";
import { Bars } from "@/components/charts/bars";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Waterfall } from "@/components/charts/waterfall";
import { HeroAmount } from "@/components/money/hero-amount";
import { Money } from "@/components/money/money";
import { Monogram } from "@/components/money/monogram";
import { TourButton } from "@/components/tour-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import { GroupCard } from "@/components/ui/group-card";
import { ListRow } from "@/components/ui/list-row";
import { PillLinks } from "@/components/ui/pill-tabs";
import { getCurrentSession } from "@/lib/auth/session";
import { listAccountsWithInstitutions } from "@/lib/dashboard/summary";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { forecastBand } from "@/lib/predictions/band";
import {
  getSpendingForecast,
  isCompleteForecast,
  type SpendingForecast,
} from "@/lib/predictions/forecast";
import { getTour } from "@/lib/tours";
import { RecalculateButton } from "./recalculate-button";

export const dynamic = "force-dynamic";

const HORIZON_MONTHS = 3;

export default async function PredictionsPage({
  searchParams,
}: {
  searchParams: Promise<{ accountId?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");

  const [t, locale, accounts, params] = await Promise.all([
    getTranslations("predictions"),
    getLocale(),
    listAccountsWithInstitutions(session.userId),
    searchParams,
  ]);
  const intlLocale = intlLocaleFor(locale);
  const requested = Number.parseInt(params.accountId ?? "", 10);
  const selected = accounts.find((a) => a.id === requested) ?? null;

  // With several accounts, ask for one instead of adding them up: they often
  // have very different income and spending, and an average would mislead.
  if (accounts.length >= 2 && !selected) {
    return (
      <div className="mx-auto max-w-2xl">
        <GroupCard title={t("pickTitle")} subtitle={t("pickHint")} heading="h2">
          <ul className="m-0 list-none p-0">
            {accounts.map((a) => (
              <li key={a.id}>
                <ListRow
                  href={`/predictions?accountId=${a.id}`}
                  leading={<Monogram name={a.accountName} size="sm" shape="square" />}
                  title={a.accountName}
                  subtitle={`${a.institutionName}${a.ibanLast4 ? ` · ••${a.ibanLast4}` : ""}`}
                  value={
                    <Money cents={a.balanceCents} currency={a.currency} intlLocale={intlLocale} />
                  }
                />
              </li>
            ))}
          </ul>
        </GroupCard>
      </div>
    );
  }

  // After the picker, which doesn't use it: it can wait on an exchange-rate sync.
  const [forecast, tour, tNav] = await Promise.all([
    getSpendingForecast({
      userId: session.userId,
      horizonMonths: HORIZON_MONTHS,
      accountId: selected?.id,
    }),
    getTour("predictions", [
      {},
      { element: "#pred-cumulative", side: "bottom" },
      { element: "#pred-inputs", side: "top" },
    ]),
    getTranslations("nav"),
  ]);
  const pills =
    accounts.length >= 2 ? (
      <PillLinks
        label={t("accountSelectorLabel")}
        items={accounts.map((a) => ({
          href: `/predictions?accountId=${a.id}`,
          // Two banks can both have a "Checking": the bank and IBAN tell them apart.
          label: accounts.some((b) => b.id !== a.id && b.accountName === a.accountName)
            ? `${a.accountName} · ${a.ibanLast4 ? `••${a.ibanLast4}` : a.institutionName}`
            : a.accountName,
          active: a.id === selected?.id,
        }))}
      />
    ) : null;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {pills}
      {forecast.inputs.trailingMonths === 0 ? (
        <>
          <EmptyState
            Icon={TrendingUp}
            title={t("emptyTitle")}
            description={t("emptyHint")}
            action={
              <Button asChild>
                <Link href="/import">{tNav("import")}</Link>
              </Button>
            }
          />
          {/* There may be history, all of it in a currency without a rate. */}
          <IncompleteNotes forecast={forecast} t={t} />
        </>
      ) : (
        <Forecast
          forecast={forecast}
          intlLocale={intlLocale}
          t={t}
          actions={
            <>
              {/* Recalculating writes, so guests can't. */}
              {session.isGuest ? null : <RecalculateButton />}
              <TourButton {...tour} />
            </>
          }
        />
      )}
    </div>
  );
}

type Translator = Awaited<ReturnType<typeof getTranslations<"predictions">>>;

const CONFIDENCE_TONE = { high: "gain", medium: "warn", low: "loss" } as const;

function Forecast({
  forecast,
  intlLocale,
  t,
  actions,
}: {
  forecast: SpendingForecast;
  intlLocale: string;
  t: Translator;
  actions: ReactNode;
}) {
  const { inputs, months, currency } = forecast;
  // A range built from partly converted months would look surer than it is.
  const band = isCompleteForecast(forecast) ? forecastBand(inputs.history, months) : null;
  const last = band?.at(-1);
  const monthName = (yyyymm: string, format: "short" | "month" | "long") =>
    new Intl.DateTimeFormat(intlLocale, {
      month: format === "short" ? "short" : "long",
      ...(format === "long" ? { year: "numeric" } : {}),
      timeZone: "UTC",
    }).format(new Date(`${yyyymm}-01T00:00:00Z`));
  const money = (cents: number, options: { round?: boolean; sign?: boolean } = {}) => (
    <Money
      cents={cents}
      currency={currency}
      intlLocale={intlLocale}
      round={options.round}
      signDisplay={options.sign ? "exceptZero" : undefined}
    />
  );
  const perMonth = (cents: number) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} suffix={t("monthlySuffix")} />
  );
  const next = months[0];
  const income = next?.projectedIncomeCents ?? 0;
  const incomeIsDetected = inputs.recurringMonthlyInCents + inputs.habitualMonthlyInCents > 0;

  return (
    <>
      <section
        id="pred-cumulative"
        aria-labelledby="pred-cumulative-title"
        className="flex flex-wrap items-start justify-between gap-4"
      >
        <div className="min-w-0">
          <h2 id="pred-cumulative-title" className="text-callout font-medium text-ink-2">
            {/* Saving or falling short is itself the secret: privacy swaps in a neutral heading. */}
            <span className="if-public">
              {t(forecast.cumulativeNetCents >= 0 ? "cumulativeSaved" : "cumulativeShort", {
                months: months.length,
              })}
            </span>
            <span className="if-private">{t("cumulativeNeutral", { months: months.length })}</span>
          </h2>
          <HeroAmount
            cents={Math.abs(forecast.cumulativeNetCents)}
            currency={currency}
            intlLocale={intlLocale}
            className={forecast.cumulativeNetCents < 0 ? "text-loss" : undefined}
          />
          {last ? (
            <p className="mt-1 text-callout text-ink-2">
              {t.rich("likelyRange", {
                low: () => money(last.cumulativeLowCents, { round: true }),
                high: () => money(last.cumulativeHighCents, { round: true }),
              })}
            </p>
          ) : null}
          <p className="mt-2 flex flex-wrap items-center gap-2 text-subhead text-ink-3">
            <Badge tone={CONFIDENCE_TONE[forecast.confidence]}>
              {t(`confidence_${forecast.confidence}`)}
            </Badge>
            {t("basedOnMonths", { months: inputs.trailingMonths })}
          </p>
          <IncompleteNotes forecast={forecast} t={t} />
        </div>
        <div className="flex items-center gap-2">{actions}</div>
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <GlassCard asChild>
          <section id="pred-months">
            <ChartFrame
              title={t("chartTitle")}
              showTitle
              summary={t.rich("chartSummary", {
                income: () => money(income),
                expense: () => money(next?.projectedExpenseCents ?? 0),
              })}
              table={{
                columns: [t("month"), t("incomeLine"), t("expenseLine"), t("netLine")],
                rows: [
                  ...inputs.history.map((m) => ({
                    key: m.month,
                    cells: [
                      monthName(m.month, "long"),
                      money(m.incomeCents),
                      money(m.expenseCents),
                      money(m.netCents, { sign: true }),
                    ],
                  })),
                  ...months.map((m, i) => {
                    // The likely range the whisker draws, for those who can't see it.
                    const b = band?.[i];
                    return {
                      key: m.month,
                      cells: [
                        t("projectedMonth", { month: monthName(m.month, "long") }),
                        money(m.projectedIncomeCents),
                        b ? (
                          <span key="out">
                            {money(m.projectedExpenseCents)}{" "}
                            <span className="text-ink-3">
                              {t.rich("expenseRange", {
                                low: () => money(b.expenseLowCents),
                                high: () => money(b.expenseHighCents),
                              })}
                            </span>
                          </span>
                        ) : (
                          money(m.projectedExpenseCents)
                        ),
                        money(m.projectedNetCents, { sign: true }),
                      ],
                    };
                  }),
                ],
              }}
            >
              <Bars
                height={200}
                categories={[...inputs.history, ...months].map((m) => ({
                  key: m.month,
                  label: monthName(m.month, "short"),
                }))}
                series={[
                  { key: "in", label: t("incomeLine"), tone: "gain" },
                  { key: "out", label: t("expenseLine"), tone: "hub" },
                ]}
                values={[
                  ...inputs.history.map((m) => [m.incomeCents, m.expenseCents]),
                  ...months.map((m) => [m.projectedIncomeCents, m.projectedExpenseCents]),
                ]}
                projectedFrom={inputs.history.length}
                ranges={[
                  ...inputs.history.map(() => []),
                  ...months.map((_, i) => {
                    const b = band?.[i];
                    return [null, b ? ([b.expenseLowCents, b.expenseHighCents] as const) : null];
                  }),
                ]}
              />
              <p className="mt-2 text-caption text-ink-3">
                {t(band ? "chartNoteBand" : "chartNote", {
                  month: monthName(forecast.generatedAt.slice(0, 7), "month"),
                })}
              </p>
            </ChartFrame>
          </section>
        </GlassCard>

        <GlassCard asChild>
          <section id="pred-inputs" aria-labelledby="pred-inputs-title">
            <h2 id="pred-inputs-title" className="text-headline">
              {t("inputsTitle")}
            </h2>
            <p className="mt-1 mb-4 text-callout text-ink-2">{t("inputsHint")}</p>
            <ChartFrame
              title={t("inputsTitle")}
              table={{
                columns: [t("piece"), t("amount")],
                rows: [
                  {
                    key: "in",
                    cells: [
                      t(incomeIsDetected ? "inputFixedIncome" : "inputIncome"),
                      money(income),
                    ],
                  },
                  {
                    key: "recurring",
                    cells: [t("inputRecurringOut"), money(-inputs.recurringMonthlyOutCents)],
                  },
                  {
                    key: "habitual",
                    cells: [t("inputHabitualOut"), money(-inputs.habitualMonthlyOutCents)],
                  },
                  {
                    key: "variable",
                    cells: [t("inputVariableOut"), money(-inputs.variableMonthlyExpenseCents)],
                  },
                  { key: "left", cells: [t("netLine"), money(next?.projectedNetCents ?? 0)] },
                  {
                    key: "avg-in",
                    cells: [t("inputAvgIncome"), money(inputs.avgMonthlyIncomeCents)],
                  },
                  {
                    key: "avg-out",
                    cells: [t("inputAvgExpense"), money(inputs.avgMonthlyExpenseCents)],
                  },
                ],
              }}
            >
              <Waterfall
                steps={[
                  {
                    key: "in",
                    value: income,
                    label: t("short.income"),
                    display: money(income, { round: true }),
                  },
                  {
                    key: "recurring",
                    value: -inputs.recurringMonthlyOutCents,
                    label: t("short.recurring"),
                    display: money(inputs.recurringMonthlyOutCents, { round: true }),
                  },
                  {
                    key: "habitual",
                    value: -inputs.habitualMonthlyOutCents,
                    label: t("short.habitual"),
                    display: money(inputs.habitualMonthlyOutCents, { round: true }),
                  },
                  {
                    key: "variable",
                    value: -inputs.variableMonthlyExpenseCents,
                    label: t("short.variable"),
                    display: money(inputs.variableMonthlyExpenseCents, { round: true }),
                  },
                  {
                    key: "left",
                    value: 0,
                    total: true,
                    label: t("short.left"),
                    display: money(next?.projectedNetCents ?? 0, { round: true }),
                  },
                ]}
              />
            </ChartFrame>
            <p className="mt-3 text-subhead text-ink-2">
              {t.rich("averages", {
                income: () => money(inputs.avgMonthlyIncomeCents, { round: true }),
                expense: () => money(inputs.avgMonthlyExpenseCents, { round: true }),
              })}
            </p>
          </section>
        </GlassCard>
      </div>

      {/* Two columns of their own, so a short card leaves no hole under it. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="grid grid-cols-1 gap-4">
          <Payments
            title={t("topRecurringTitle")}
            hint={t("recurringHint")}
            items={inputs.recurringSubscriptions.map((s) => ({
              key: s.merchant,
              label: s.merchant,
              value: s.monthlyEquivCents,
              display: perMonth(s.monthlyEquivCents),
            }))}
          />
          <GlassCard asChild>
            <section id="pred-history" aria-labelledby="pred-history-title">
              <h2 id="pred-history-title" className="text-headline">
                {t("historyTitle")}
              </h2>
              <p className="mt-1 mb-4 text-callout text-ink-2">{t("historyHint")}</p>
              <ChartFrame title={t("historyTitle")} readable>
                <BarList
                  items={inputs.history.toReversed().map((m) => ({
                    key: m.month,
                    label: monthName(m.month, "long"),
                    value: m.netCents,
                    tone: m.netCents >= 0 ? "gain" : "loss",
                    display: money(m.netCents, { sign: true }),
                    sub: t.rich("historySub", {
                      income: () => money(m.incomeCents),
                      expense: () => money(m.expenseCents),
                    }),
                  }))}
                />
              </ChartFrame>
            </section>
          </GlassCard>
        </div>
        <div className="grid grid-cols-1 gap-4">
          <Payments
            title={t("topHabitualTitle")}
            hint={t("habitualHint")}
            items={inputs.habitualMerchants.map((h) => ({
              key: h.merchant,
              label: h.merchant,
              value: h.monthlyMedianCents,
              display: perMonth(h.monthlyMedianCents),
              sub: t("monthsSeen", { count: h.monthsSeen }),
            }))}
          />
          {incomeIsDetected ? (
            <Payments
              title={t("topRecurringInflowsTitle")}
              hint={t("incomeHint")}
              tone="gain"
              items={[
                ...inputs.recurringInflows.map((s) => ({
                  key: `r-${s.source}`,
                  label: s.source,
                  value: s.monthlyEquivCents,
                  display: perMonth(s.monthlyEquivCents),
                })),
                ...inputs.habitualIncomes.map((s) => ({
                  key: `h-${s.source}`,
                  label: s.source,
                  value: s.monthlyMedianCents,
                  display: perMonth(s.monthlyMedianCents),
                  sub: t("monthsSeen", { count: s.monthsSeen }),
                })),
              ]}
            />
          ) : (
            <GlassCard asChild>
              <section>
                <h2 className="text-headline">{t("topRecurringInflowsTitle")}</h2>
                <EmptyState
                  compact
                  Icon={Wallet}
                  title={t("noIncomeTitle")}
                  description={t("noRecurringIncomeDetected")}
                />
              </section>
            </GlassCard>
          )}
        </div>
      </div>

      <p className="text-subhead text-ink-3">{t("disclaimer")}</p>
    </>
  );
}

/** Who gets paid (or pays) every month, the largest first. Nothing when there's no one. */
function Payments({
  title,
  hint,
  tone,
  items,
}: {
  title: string;
  hint: string;
  tone?: "gain";
  items: Parameters<typeof BarList>[0]["items"];
}) {
  if (items.length === 0) return null;
  return (
    <GlassCard asChild>
      <section>
        <h2 className="text-headline">{title}</h2>
        <p className="mt-1 mb-4 text-callout text-ink-2">{hint}</p>
        <ChartFrame title={title} readable>
          <BarList items={items} tone={tone} />
        </ChartFrame>
      </section>
    </GlassCard>
  );
}

/** An incomplete forecast says so: amounts without an exchange rate are left out. */
function IncompleteNotes({
  forecast,
  t,
}: {
  forecast: Pick<SpendingForecast, "unconverted" | "unknownCurrencySubscriptions">;
  t: Translator;
}) {
  const notes = [
    forecast.unconverted.length > 0
      ? t("unconverted", { currencies: forecast.unconverted.join(", ") })
      : null,
    forecast.unknownCurrencySubscriptions > 0
      ? t("unknownCurrency", { count: forecast.unknownCurrencySubscriptions })
      : null,
  ].filter((n) => n !== null);
  return notes.map((n) => (
    <p key={n} className="mt-2 flex items-start gap-2 text-subhead text-ink-2">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
      {n}
    </p>
  ));
}
