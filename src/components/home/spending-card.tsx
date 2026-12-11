import { useTranslations } from "next-intl";
import { Bullet } from "@/components/charts/bullet";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Donut } from "@/components/charts/donut";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import { budgetStatus } from "@/lib/categories/budget-status";
import { topNWithOther } from "@/lib/charts/top-n";
import { budgetPace } from "@/lib/home/month";
import { MoreLink } from "./more-link";

export interface SpendingCategory {
  key: string;
  name: string;
  spentCents: number;
  budgetCents: number | null;
  /** Currencies without a rate, whose spending isn't in `spentCents`. */
  unconverted: readonly string[];
}

const MAX_BUDGETS = 4;

/** Where this month's spending went, and how the biggest budgets are doing. */
export function SpendingCard({
  title,
  categories,
  currency,
  intlLocale,
  day,
  daysInMonth,
}: {
  title: string;
  /** Every category with spending this month. */
  categories: readonly SpendingCategory[];
  currency: string;
  intlLocale: string;
  /** How far into the month the figures go. */
  day: number;
  daysInMonth: number;
}) {
  const t = useTranslations("home.spending");
  const tCharts = useTranslations("charts");
  const money = (cents: number, round = false) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );
  const slices = topNWithOther(
    categories.map((c) => ({ key: c.key, label: c.name, value: c.spentCents })),
    5,
    tCharts("other"),
  );
  const total = categories.reduce((s, c) => s + Math.max(0, c.spentCents), 0);
  const missing = [...new Set(categories.flatMap((c) => c.unconverted))].sort();
  const budgets = categories
    .filter((c): c is SpendingCategory & { budgetCents: number } => (c.budgetCents ?? 0) > 0)
    .sort((a, b) => b.spentCents / b.budgetCents - a.spentCents / a.budgetCents)
    .slice(0, MAX_BUDGETS);
  return (
    <GlassCard asChild className="flex flex-col gap-5">
      <section aria-labelledby="home-spending">
        <div className="flex items-center justify-between gap-3">
          <h2 id="home-spending" className="min-w-0 truncate text-headline">
            {title}
          </h2>
          <MoreLink href="/categories">{t("budgets")}</MoreLink>
        </div>
        <ChartFrame
          title={title}
          empty={total === 0}
          emptyText={{ title: t(missing.length > 0 ? "noneConverted" : "empty") }}
          table={{
            columns: [tCharts("table.item"), tCharts("table.amount")],
            rows: categories.map((c) => ({ key: c.key, cells: [c.name, money(c.spentCents)] })),
          }}
        >
          <Donut
            segments={slices.map((s) => ({ ...s, display: money(s.value, true) }))}
            intlLocale={intlLocale}
            size={148}
            center={
              <>
                <span className="text-caption text-ink-3">{t("total")}</span>
                <span className="text-headline">{money(total, true)}</span>
              </>
            }
          />
        </ChartFrame>
        {missing.length > 0 ? (
          <p className="text-subhead text-ink-3">
            {t("unconverted", { currencies: missing.join(", ") })}
          </p>
        ) : null}
        {budgets.length > 0 ? (
          <div className="space-y-3 border-t border-stroke pt-4">
            <h3 className="text-callout font-semibold text-ink-2">{t("budgetsTitle")}</h3>
            <ul className="m-0 list-none space-y-3 p-0">
              {budgets.map((b) => {
                const status = budgetStatus({
                  budgetMonthlyCents: b.budgetCents,
                  spentThisMonthCents: b.spentCents,
                  unconverted: b.unconverted,
                });
                return (
                  <li key={b.key}>
                    <div className="flex items-baseline justify-between gap-3 text-subhead">
                      <span className="min-w-0 truncate font-medium text-ink-1">{b.name}</span>
                      <span className="shrink-0 text-ink-2">
                        {t.rich("ofBudget", {
                          spent: () => (
                            <span className="font-semibold text-ink-1">
                              {money(b.spentCents, true)}
                            </span>
                          ),
                          budget: () => money(b.budgetCents, true),
                        })}
                      </span>
                    </div>
                    <Bullet
                      value={b.spentCents}
                      target={b.budgetCents}
                      pace={budgetPace(b.budgetCents, day, daysInMonth)}
                    />
                    {status.kind === "over" ? (
                      <p className="text-caption font-semibold text-loss">
                        {t.rich(status.atLeast ? "overAtLeast" : "over", {
                          amount: () => money(status.overCents, true),
                        })}
                      </p>
                    ) : status.kind === "unknown" ? (
                      <p className="text-caption text-ink-3">
                        {t("budgetIncomplete", { currencies: status.currencies.join(", ") })}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </section>
    </GlassCard>
  );
}
