import { useTranslations } from "next-intl";
import { Bars } from "@/components/charts/bars";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import type { MonthFlowPoint } from "@/lib/dashboard/summary";
import { flowAverages } from "@/lib/home/flow";

/** Six months of income above the line and spending below it. */
export function FlowCard({
  months,
  currency,
  intlLocale,
  unconverted,
}: {
  months: readonly MonthFlowPoint[];
  currency: string;
  intlLocale: string;
  /** Currencies left out of some month for lack of a rate. */
  unconverted: readonly string[];
}) {
  const t = useTranslations("home.flow");
  const money = (cents: number) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  const average = flowAverages(months);
  return (
    <GlassCard asChild className="flex flex-col gap-4">
      <section aria-labelledby="home-flow">
        <div>
          <h2 id="home-flow" className="text-headline">
            {t("title")}
          </h2>
          <p className="text-subhead text-ink-2">{t("subtitle")}</p>
        </div>
        <ChartFrame
          title={t("title")}
          empty={average === null}
          summary={t.rich("summary", {
            income: () => money(average?.incomeCents ?? 0),
            spent: () => money(average?.expenseCents ?? 0),
          })}
          table={{
            columns: [t("month"), t("income"), t("spent"), t("net")],
            rows: months.map((m) => ({
              key: m.month,
              cells: [m.shortLabel, money(m.incomeCents), money(m.expenseCents), money(m.netCents)],
            })),
          }}
        >
          <Bars
            mode="stacked"
            height={200}
            highlight={months.length - 1}
            categories={months.map((m) => ({ key: m.month, label: m.shortLabel }))}
            series={[
              { key: "income", label: t("income"), tone: "gain" },
              { key: "spent", label: t("spent"), tone: "loss" },
            ]}
            values={months.map((m) => [m.incomeCents, -m.expenseCents])}
          />
        </ChartFrame>
        {unconverted.length > 0 ? (
          <p className="text-subhead text-ink-3">
            {t("unconverted", { currencies: unconverted.join(", ") })}
          </p>
        ) : null}
      </section>
    </GlassCard>
  );
}
