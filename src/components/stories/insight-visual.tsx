import { useTranslations } from "next-intl";
import { Bars } from "@/components/charts/bars";
import { Bullet } from "@/components/charts/bullet";
import { ChartFrame } from "@/components/charts/chart-frame";
import { LiquidGauge } from "@/components/charts/liquid-gauge";
import { PaceLines } from "@/components/charts/pace-lines";
import { paceTable } from "@/components/charts/pace-table";
import { ProgressRing } from "@/components/charts/progress-ring";
import { SeriesSummary } from "@/components/charts/series-summary";
import { Sparkline } from "@/components/charts/sparkline";
import { Waterfall } from "@/components/charts/waterfall";
import { Money } from "@/components/money/money";
import type { InsightVisual as Visual } from "@/lib/insights/visuals";
import { KeyItem } from "./story-parts";

const Solid = <span className="h-0.5 w-4 rounded-full bg-hub-accent" />;
const Dashed = <span className="w-4 border-t-2 border-dashed border-ink-3" />;

/** The small chart of one insight, with its figures in words and as a table. */
export function InsightVisual({
  visual: v,
  currency,
  intlLocale,
}: {
  visual: Visual;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("home.stories");
  const money = (cents: number, round = true) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );
  const percent = (ratio: number) =>
    new Intl.NumberFormat(intlLocale, { style: "percent", maximumFractionDigits: 0 }).format(ratio);

  switch (v.type) {
    case "budget":
      return (
        <div className="flex flex-col gap-6">
          <ChartFrame
            title={t("budget.title")}
            table={{
              columns: [t("table.what"), t("table.amount")],
              rows: [
                {
                  key: "spent",
                  cells: [
                    t(v.atLeast ? "budget.spentAtLeast" : "budget.spent"),
                    money(v.spentCents),
                  ],
                },
                { key: "budget", cells: [t("budget.budget"), money(v.budgetCents)] },
                { key: "pace", cells: [t("budget.pace"), money(v.paceCents)] },
              ],
            }}
          >
            <p className="mb-1.5 flex justify-between gap-3 text-subhead text-ink-2">
              <span>{t(v.atLeast ? "budget.spentAtLeast" : "budget.spent")}</span>
              <span className="tnum">
                {t.rich("budget.of", {
                  spent: () => (
                    <span className="font-semibold text-ink-1">{money(v.spentCents)}</span>
                  ),
                  budget: () => money(v.budgetCents),
                })}
              </span>
            </p>
            <Bullet value={v.spentCents} target={v.budgetCents} pace={v.paceCents} />
          </ChartFrame>
          {v.byDay ? (
            <ChartFrame
              title={t("budget.paceTitle")}
              showTitle
              table={paceTable({
                columns: [t("table.day"), t("budget.thisMonth"), t("budget.monthBefore")],
                current: v.byDay.current.cumulative,
                previous: v.byDay.previous.cumulative,
                money,
              })}
            >
              <PaceLines
                current={v.byDay.current.cumulative}
                previous={v.byDay.previous.cumulative}
                days={v.byDay.current.daysInMonth}
              />
              <ul className="m-0 mt-2 flex list-none gap-4 p-0 text-caption text-ink-3">
                <KeyItem mark={Solid}>{t("budget.thisMonth")}</KeyItem>
                <KeyItem mark={Dashed}>{t("budget.monthBefore")}</KeyItem>
              </ul>
            </ChartFrame>
          ) : null}
        </div>
      );
    case "saved": {
      const saved = v.incomeCents - v.spentCents;
      const steps = [
        { key: "income", label: t("saved.income"), value: v.incomeCents, shown: v.incomeCents },
        { key: "spent", label: t("saved.spent"), value: -v.spentCents, shown: -v.spentCents },
        { key: "saved", label: t("saved.left"), value: 0, total: true, shown: saved },
      ];
      return (
        <ChartFrame title={t("saved.title")} readable>
          <Waterfall
            height={180}
            steps={steps.map(({ shown, ...s }) => ({ ...s, display: money(shown) }))}
          />
        </ChartFrame>
      );
    }
    case "goal":
      return (
        <ChartFrame title={t("goal.title")} summary={percent(v.ratio)}>
          <LiquidGauge value={v.ratio} size={176} className="mx-auto">
            <span className="text-display tnum">{percent(v.ratio)}</span>
          </LiquidGauge>
        </ChartFrame>
      );
    case "balance":
      return (
        <ChartFrame
          title={t("balance.title")}
          summary={
            <>
              <SeriesSummary values={v.values} currency={currency} intlLocale={intlLocale} />{" "}
              {t.rich("balance.line", { amount: () => money(v.thresholdCents) })}
            </>
          }
        >
          <Sparkline values={v.values} threshold={v.thresholdCents} height={140} tone="warn" />
          <p className="mt-2 text-caption text-ink-3">
            {t.rich("balance.line", { amount: () => money(v.thresholdCents) })}
          </p>
        </ChartFrame>
      );
    case "charges": {
      const day = new Intl.DateTimeFormat(intlLocale, {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      });
      const rows = v.charges.map((c, i) => ({
        key: `${c.date}:${i}`,
        label: day.format(new Date(`${c.date}T00:00:00Z`)),
        cents: c.cents,
      }));
      return (
        <ChartFrame
          title={t("charges.title")}
          showTitle
          table={{
            columns: [t("table.date"), t("table.amount")],
            rows: rows.map((r) => ({ key: r.key, cells: [r.label, money(r.cents, false)] })),
          }}
        >
          <Bars
            height={150}
            categories={rows}
            series={[{ key: "charge", label: t("charges.title"), tone: "hub" }]}
            values={rows.map((r) => [r.cents])}
            highlight={rows.length - 1}
          />
        </ChartFrame>
      );
    }
    case "review": {
      const done = v.total > 0 ? Math.max(0, 1 - v.pending / v.total) : 0;
      return (
        <ChartFrame title={t("review.title")} summary={t("review.done", { pct: percent(done) })}>
          <ProgressRing value={done} size={176} thickness={14} className="mx-auto">
            <span className="px-8 text-callout text-ink-2">
              <span className="block text-title text-ink-1 tnum">{percent(done)}</span>
              {t("review.label")}
            </span>
          </ProgressRing>
        </ChartFrame>
      );
    }
    case "drift":
      return (
        <ChartFrame
          title={t("drift.title")}
          showTitle
          table={{
            columns: [t("table.what"), t("drift.now"), t("drift.target")],
            rows: v.lines.map((l) => ({
              key: l.group,
              cells: [
                t(`drift.groups.${l.group}`),
                percent(l.currentBps / 10_000),
                percent(l.targetBps / 10_000),
              ],
            })),
          }}
        >
          <ul className="m-0 list-none space-y-4 p-0">
            {v.lines.map((l) => (
              <li key={l.group}>
                <p className="mb-1 flex justify-between gap-3 text-subhead">
                  <span className="text-ink-1">{t(`drift.groups.${l.group}`)}</span>
                  <span className="text-ink-2 tnum">
                    {t("drift.of", {
                      now: percent(l.currentBps / 10_000),
                      target: percent(l.targetBps / 10_000),
                    })}
                  </span>
                </p>
                <Bullet
                  value={l.currentBps}
                  target={l.targetBps}
                  max={10_000}
                  tone={l.off ? "warn" : "hub"}
                />
              </li>
            ))}
          </ul>
        </ChartFrame>
      );
  }
}
