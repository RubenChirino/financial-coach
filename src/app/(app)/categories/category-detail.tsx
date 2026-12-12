import { ArrowRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bars } from "@/components/charts/bars";
import { Bullet } from "@/components/charts/bullet";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Money } from "@/components/money/money";
import { Button } from "@/components/ui/button";
import { budgetStatus } from "@/lib/categories/budget-status";
import type { CategoryMonth } from "@/lib/categories/history";
import type { CategoryWithSpend } from "@/lib/categories/list";
import { capitalize, monthLabel } from "@/lib/format/month";
import type { TransactionRow } from "@/lib/transactions/list";
import { BudgetInput } from "./budget-input";
import { BudgetLeft } from "./category-row";

/** One category: its budget, six months of spending and the latest payments. */
export function CategoryDetail({
  category: c,
  name,
  history,
  payments,
  pace,
  currency,
  intlLocale,
  readOnly,
}: {
  category: CategoryWithSpend;
  name: string;
  history: readonly CategoryMonth[];
  payments: readonly TransactionRow[];
  /** How far into the month today is, 0–1. */
  pace: number;
  currency: string;
  intlLocale: string;
  /** Guests see the budget but can't change it. */
  readOnly: boolean;
}) {
  const t = useTranslations("categories");
  const budget = c.budgetMonthlyCents ?? 0;
  const day = new Intl.DateTimeFormat(intlLocale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-title font-semibold">
            <Money cents={c.spentThisMonthCents} currency={currency} intlLocale={intlLocale} />
          </span>
          <span className="text-callout text-ink-2">
            {c.budgetSet ? (
              <BudgetLeft category={c} currency={currency} intlLocale={intlLocale} />
            ) : (
              t("noBudget")
            )}
          </span>
        </p>
        {budget > 0 ? (
          <div aria-hidden className="mt-1">
            <Bullet value={c.spentThisMonthCents} target={budget} pace={budget * pace} />
          </div>
        ) : null}
      </div>

      {readOnly ? null : (
        <BudgetInput
          // Started over when the home currency changes: what it holds is in that one.
          key={`${c.id}:${currency}`}
          categoryId={c.id}
          budgetCents={c.budgetMonthlyCents}
          setIn={c.budgetSet && c.budgetSet.currency !== currency ? c.budgetSet : null}
          currency={currency}
          intlLocale={intlLocale}
        />
      )}

      <History history={history} budget={budget} currency={currency} intlLocale={intlLocale} />

      <section aria-labelledby="category-recent">
        <h3 id="category-recent" className="text-callout font-semibold text-ink-2">
          {t("recentIn", { category: name })}
        </h3>
        {payments.length === 0 ? (
          <p className="mt-2 text-callout text-ink-2">{t("noPayments")}</p>
        ) : (
          <ul className="m-0 mt-1 list-none divide-y divide-stroke p-0">
            {payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-callout text-ink-1">
                    {p.merchantName ?? p.rawDescription}
                  </span>
                  <span className="block text-subhead text-ink-3">{day.format(p.bookingDate)}</span>
                </span>
                <span className="figure shrink-0 text-callout font-semibold">
                  <Money cents={p.amountCents} currency={p.currency} intlLocale={intlLocale} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <CoachTip category={c} name={name} currency={currency} intlLocale={intlLocale} />
    </div>
  );
}

function History({
  history,
  budget,
  currency,
  intlLocale,
}: {
  history: readonly CategoryMonth[];
  budget: number;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("categories");
  const short = new Intl.DateTimeFormat(intlLocale, { month: "short", timeZone: "UTC" });
  const money = (cents: number) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  const missing = [...new Set(history.flatMap((m) => m.unconverted))].sort();
  const empty = missing.length === 0 && history.every((m) => m.spentCents === 0);
  return (
    <div>
      <ChartFrame
        title={t("historyTitle")}
        showTitle
        empty={empty}
        emptyText={{ title: t("historyEmpty"), description: t("historyEmptyBody") }}
        table={{
          columns: [t("month"), t("spent")],
          rows: history.map((m) => ({
            key: m.month,
            cells: [monthLabel(m.month, intlLocale), money(m.spentCents)],
          })),
        }}
      >
        <Bars
          height={132}
          categories={history.map((m) => ({
            key: m.month,
            label: capitalize(short.format(new Date(`${m.month}-01T00:00:00Z`)), intlLocale),
          }))}
          series={[{ key: "spent", label: t("spent"), tone: "hub" }]}
          values={history.map((m) => [m.spentCents])}
          highlight={history.length - 1}
          target={budget > 0 ? budget : undefined}
        />
        {budget > 0 ? (
          <p className="mt-2 flex items-center gap-1.5 text-caption text-ink-3">
            <span className="w-4 border-t-2 border-dashed border-ink-2" />
            {t("budgetLine")}
          </p>
        ) : null}
      </ChartFrame>
      {missing.length > 0 ? (
        <p className="mt-2 text-caption text-ink-3">
          {t("missingCurrencies", { currencies: missing.join(", ") })}
        </p>
      ) : null}
    </div>
  );
}

function CoachTip({
  category: c,
  name,
  currency,
  intlLocale,
}: {
  category: CategoryWithSpend;
  name: string;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("categories");
  const status = budgetStatus(c);
  const amount = (cents: number) => () => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  const tip = () => {
    switch (status.kind) {
      case "over":
        return t.rich(status.atLeast ? "coachTipOverAtLeast" : "coachTipOver", {
          name,
          amount: amount(status.overCents),
        });
      case "unknown":
        return t("coachTipIncomplete", { name, currencies: status.currencies.join(", ") });
      case "under":
        return t.rich("coachTipUnder", { name, amount: amount(status.leftCents) });
      default:
        return c.budgetSet
          ? t("coachTipBudgetNoRate", { name, currency: c.budgetSet.currency })
          : t("coachTipNoBudget", { name });
    }
  };
  return (
    <section data-hub="coach" className="rounded-card bg-nest p-4">
      <h3 className="flex items-center gap-2 text-subhead font-semibold text-hub-accent">
        <Sparkles aria-hidden className="size-4" />
        {t("coachTipEyebrow")}
      </h3>
      <p className="mt-1.5 text-callout text-ink-1">{tip()}</p>
      <Button asChild size="sm" variant="glass" className="mt-3">
        <Link href="/advisor?tab=chat">
          {t("askCoach")}
          <ArrowRight aria-hidden />
        </Link>
      </Button>
    </section>
  );
}
