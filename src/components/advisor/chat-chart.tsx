"use client";

import { useTranslations } from "next-intl";
import { AreaLine } from "@/components/charts/area-line";
import { BarList } from "@/components/charts/bar-list";
import { type BarSeries, Bars } from "@/components/charts/bars";
import { Bullet } from "@/components/charts/bullet";
import { ChartFrame, type ChartTable } from "@/components/charts/chart-frame";
import { Money } from "@/components/money/money";
import type { ChartShape, ChatChartPayload } from "@/lib/advisor/chart-spec";
import { cn } from "@/lib/utils";

const card = "w-full max-w-[85%] rounded-card bg-nest px-4 py-3";

/** Where a chart is about to appear, while its data loads. */
export function ChatChartSkeleton({ label }: { label: string }) {
  return (
    <div className={cn(card, "animate-pulse")} role="status" aria-label={label}>
      <div className="mb-3 h-3 w-1/3 rounded-xs bg-stroke" />
      <div className="flex h-28 items-end gap-2">
        {[40, 70, 55, 85, 60, 75].map((h) => (
          <div key={h} className="flex-1 rounded-xs bg-stroke" style={{ height: `${h}%` }} />
        ))}
      </div>
    </div>
  );
}

/**
 * A chart the coach showed under its reply: the user's own figures, built on
 * the server, drawn with the app's chart kit and readable as a table.
 */
export function ChatChart({ chart, intlLocale }: { chart: ChatChartPayload; intlLocale: string }) {
  const t = useTranslations("advisor.chat.charts");
  if (chart.refused) return null;
  // A category trend asked for without a category still gets a title.
  const title =
    chart.spec.kind !== "category_trend"
      ? t(`title.${chart.spec.kind}`)
      : chart.spec.category
        ? t("title.category_trend", { category: chart.spec.category })
        : t("title.category_trend_none");
  const money = (cents: number) => (
    <Money cents={cents} currency={chart.currency} intlLocale={intlLocale} round />
  );
  const month = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { month: "short", timeZone: "UTC" }).format(
      new Date(`${key}-01T00:00:00Z`),
    );

  return (
    <div className={card}>
      {/* The frame's own caption says the same to a screen reader. */}
      <div
        aria-hidden="true"
        className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3"
      >
        <span className="text-subhead font-semibold text-ink-1">{title}</span>
        {chart.redrawn ? <span className="text-caption text-ink-3">{t("asOfToday")}</span> : null}
      </div>
      <ChartFrame
        title={chart.redrawn ? `${title} · ${t("asOfToday")}` : title}
        empty={chart.shape === null}
        emptyText={{
          description: chart.spec.kind === "category_trend" ? t("noCategory") : t("empty"),
        }}
        table={chart.shape ? tableOf(chart.shape, { money, month, t }) : undefined}
      >
        {chart.shape ? <ShapeView shape={chart.shape} money={money} month={month} t={t} /> : null}
      </ChartFrame>
      {chart.unconverted.length > 0 ? (
        <p className="mt-2 text-caption text-ink-3">{t("partial")}</p>
      ) : null}
      {chart.estimated ? <p className="mt-2 text-caption text-ink-3">{t("estimated")}</p> : null}
    </div>
  );
}

type Fmt = {
  money: (cents: number) => React.ReactNode;
  month: (key: string) => string;
  t: ReturnType<typeof useTranslations<"advisor.chat.charts">>;
};

const SERIES: Record<"in" | "out" | "spent", BarSeries["tone"]> = {
  in: "gain",
  out: "loss",
  spent: "brand",
};

function ShapeView({ shape, money, month, t }: { shape: ChartShape } & Fmt) {
  switch (shape.type) {
    // Lengths and heights are amounts: privacy mode hides them with the figures.
    case "bars":
      return (
        <div className="sensitive-shape">
          <Bars
            categories={shape.months.map((m) => ({ key: m, label: month(m) }))}
            series={shape.series.map((s) => ({ key: s, label: t(`series.${s}`), tone: SERIES[s] }))}
            values={shape.values}
            projectedFrom={shape.projectedFrom}
            height={140}
            legend={shape.series.length > 1}
          />
        </div>
      );
    case "list":
      return (
        <BarList items={shape.items.map((i) => ({ ...i, display: money(i.value) }))} tone="brand" />
      );
    case "bullets":
      return (
        <ul className="space-y-3">
          {shape.items.map((i) => (
            <li key={i.key}>
              <div className="mb-1 flex justify-between gap-3 text-caption">
                <span className="truncate text-ink-1">{i.label}</span>
                <span className="shrink-0 tabular-nums text-ink-2">
                  {money(i.value)} / {money(i.target)}
                </span>
              </div>
              <Bullet value={i.value} target={i.target} className="sensitive-shape" />
            </li>
          ))}
        </ul>
      );
    case "line":
      return (
        <div className="sensitive-shape">
          <AreaLine values={shape.points.map((p) => p.value)} height={120} endDot />
        </div>
      );
  }
}

function tableOf(shape: ChartShape, { money, month, t }: Fmt): ChartTable {
  switch (shape.type) {
    case "bars":
      return {
        columns: [t("table.month"), ...shape.series.map((s) => t(`series.${s}`))],
        rows: shape.months.map((m, i) => ({
          key: m,
          cells: [
            shape.projectedFrom !== undefined && i >= shape.projectedFrom
              ? t("table.projected", { month: month(m) })
              : month(m),
            ...(shape.values[i] ?? []).map((v) => money(v)),
          ],
        })),
      };
    case "list":
      return {
        columns: [t("table.item"), t("table.amount")],
        rows: shape.items.map((i) => ({ key: i.key, cells: [i.label, money(i.value)] })),
      };
    case "bullets":
      return {
        columns: [t("table.item"), t("table.amount"), t("table.target")],
        rows: shape.items.map((i) => ({
          key: i.key,
          cells: [i.label, money(i.value), money(i.target)],
        })),
      };
    case "line":
      return {
        columns: [t("table.date"), t("table.amount")],
        rows: shape.points.map((p) => ({ key: p.date, cells: [p.date, money(p.value)] })),
      };
  }
}
