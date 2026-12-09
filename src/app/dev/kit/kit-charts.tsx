"use client";

import type { ReactNode } from "react";
import { BarList } from "@/components/charts/bar-list";
import { Bars } from "@/components/charts/bars";
import { Bullet } from "@/components/charts/bullet";
import { CalendarHeatmap } from "@/components/charts/calendar-heatmap";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Donut } from "@/components/charts/donut";
import { FanChart } from "@/components/charts/fan-chart";
import type { HeroSeries, RangeKey } from "@/components/charts/hero-chart";
import { LiquidGauge } from "@/components/charts/liquid-gauge";
import { ProgressRing } from "@/components/charts/progress-ring";
import { Sankey } from "@/components/charts/sankey";
import { SeriesSummary } from "@/components/charts/series-summary";
import { Sparkline } from "@/components/charts/sparkline";
import { Timeline } from "@/components/charts/timeline";
import { Treemap } from "@/components/charts/treemap";
import { Waterfall } from "@/components/charts/waterfall";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import { levelOf, quantileThresholds } from "@/lib/charts/bins";
import { topNWithOther } from "@/lib/charts/top-n";

// Fictional data only, from a seeded generator so server and browser agree.
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648;
  };
}

const TODAY = Date.UTC(2026, 11, 9);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

/** A random walk ending at `end`, one point per day. */
function walk(days: number, end: number, drift: number, seed: number) {
  const rnd = seeded(seed);
  const out: { date: string; value: number }[] = [];
  let v = end;
  for (let i = 0; i < days; i++) {
    out.unshift({ date: iso(TODAY - i * DAY), value: Math.round(v) });
    v = v / (1 + drift + (rnd() - 0.5) * 0.02);
  }
  return out;
}

export function heroRanges(end: number): Partial<Record<RangeKey, HeroSeries>> {
  const all = walk(900, end, 0.0006, 7);
  const ytd = Math.round((TODAY - Date.UTC(2026, 0, 1)) / DAY) + 1;
  // "Money put in": a steadier line under the value.
  const range = (points: { date: string; value: number }[]): HeroSeries => {
    const a = (points[0]?.value ?? 0) * 0.94;
    const b = (points[points.length - 1]?.value ?? 0) * 0.86;
    const step = (b - a) / Math.max(1, points.length - 1);
    return { points, compare: points.map((_, i) => Math.round(a + step * i)) };
  };
  return {
    "1W": range(all.slice(-7)),
    "1M": range(all.slice(-30)),
    "3M": range(all.slice(-90)),
    YTD: range(all.slice(-ytd)),
    "1Y": range(all.slice(-365)),
    ALL: range(all.filter((_, i) => i % 7 === 0 || i === all.length - 1)),
  };
}

function Tile({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <GlassCard className={wide ? "space-y-3 md:col-span-2" : "space-y-3"}>
      <h3 className="text-headline">{title}</h3>
      {children}
    </GlassCard>
  );
}

export function KitCharts({ intlLocale }: { intlLocale: string }) {
  const money = { currency: "EUR", intlLocale };
  const m = (cents: number) => <Money cents={cents} {...money} />;

  const months = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const flow = [
    [312_000, -248_000],
    [298_000, -276_500],
    [305_000, -231_200],
    [341_000, -299_800],
    [318_000, -262_100],
    [322_000, -188_400],
  ];

  const categories = topNWithOther(
    [
      { key: "rent", label: "Rent", value: 95_000 },
      { key: "food", label: "Groceries", value: 38_420 },
      { key: "eat", label: "Eating out", value: 21_310 },
      { key: "travel", label: "Transport", value: 12_800 },
      { key: "subs", label: "Subscriptions", value: 6_450 },
      { key: "gifts", label: "Gifts", value: 4_200 },
      { key: "health", label: "Health", value: 3_100 },
      { key: "other", label: "Fees", value: 900 },
    ],
    5,
    "Other",
  );

  const rnd = seeded(11);
  const dayNet = Array.from({ length: 183 }, (_, i) => {
    const r = rnd();
    return { day: iso(TODAY - (182 - i) * DAY), v: r < 0.25 ? 0 : Math.round((r - 0.62) * 12_000) };
  });
  const thresholds = quantileThresholds(
    dayNet.map((d) => d.v),
    4,
  );
  const levels = Object.fromEntries(dayNet.map((d) => [d.day, levelOf(d.v, thresholds)]));

  const waterfallSteps = [
    { key: "in", label: "In", value: 322_000 },
    { key: "rent", label: "Rent", value: -95_000 },
    { key: "food", label: "Food", value: -59_730 },
    { key: "rest", label: "Rest", value: -33_670 },
    { key: "saved", label: "Saved", value: 0, total: true },
  ];
  const flowLinks = [
    { source: "salary", target: "spent", value: 170_000 },
    { source: "salary", target: "saved", value: 90_000 },
    { source: "salary", target: "invested", value: 30_000 },
    { source: "side", target: "spent", value: 18_400 },
    { source: "side", target: "saved", value: 13_600 },
    { source: "spent", target: "rent", value: 95_000 },
    { source: "spent", target: "food", value: 59_730 },
    { source: "spent", target: "rest", value: 33_670 },
  ];
  const flowName: Record<string, string> = {
    salary: "Salary",
    side: "Freelance",
    spent: "Spent",
    saved: "Saved",
    invested: "Invested",
    rent: "Rent",
    food: "Food",
    rest: "Everything else",
  };
  const savedDays = dayNet.filter((d) => d.v > 0).length;
  const overDays = dayNet.filter((d) => d.v < 0).length;

  const sparkA = walk(30, 842_015, 0.002, 3).map((p) => p.value);
  const sparkB = walk(30, 628_120, -0.001, 5).map((p) => p.value);

  const years = Array.from({ length: 21 }, (_, i) => i);
  const p50 = years.map((y) => Math.round(1_204_430 * 1.055 ** y + 30_000 * y * 12));
  const spread = (y: number, k: number) => Math.round(p50[y]! * (1 + k * Math.sqrt(y) * 0.11));

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <Tile title="Income and spending" wide>
        <ChartFrame
          title="Income and spending, last 6 months"
          table={{
            columns: ["Month", "In", "Out"],
            rows: months.map((mo, i) => ({
              key: mo,
              cells: [mo, m(flow[i]![0]!), m(flow[i]![1]!)],
            })),
          }}
        >
          <Bars
            categories={months.map((mo) => ({ key: mo, label: mo }))}
            series={[
              { key: "in", label: "Income", tone: "gain" },
              { key: "out", label: "Spending", tone: "loss" },
            ]}
            values={flow}
            highlight={5}
          />
        </ChartFrame>
      </Tile>

      <Tile title="Where December went">
        <ChartFrame
          title="December waterfall"
          table={{
            columns: ["Step", "Amount"],
            rows: waterfallSteps.map((st) => ({
              key: st.key,
              cells: [st.label, m(st.total ? 133_600 : st.value)],
            })),
          }}
        >
          <Waterfall
            steps={waterfallSteps.map((st) =>
              st.key === "in" || st.total
                ? { ...st, display: m(st.total ? 133_600 : st.value) }
                : st,
            )}
          />
        </ChartFrame>
      </Tile>

      <Tile title="Spending by category">
        <ChartFrame title="Spending by category" readable>
          <Donut
            intlLocale={intlLocale}
            size={140}
            segments={categories.map((c) => ({ ...c, display: m(c.value) }))}
            center={
              <>
                <span className="text-caption text-ink-3">Spent</span>
                <span className="text-headline figure">{m(182_180)}</span>
              </>
            }
          />
        </ChartFrame>
      </Tile>

      <Tile title="Budgets">
        <div className="space-y-4">
          {[
            { label: "Groceries", value: 38_420, target: 45_000, pace: 26_100 },
            { label: "Eating out", value: 21_310, target: 18_000, pace: 10_440 },
            { label: "Transport", value: 9_800, target: 15_000, pace: 8_700 },
          ].map((b) => (
            <div key={b.label} className="space-y-1">
              <div className="flex justify-between text-subhead">
                <span className="text-ink-2">{b.label}</span>
                <span className="text-ink-1 tnum">
                  {m(b.value)} <span className="text-ink-3">/ {m(b.target)}</span>
                </span>
              </div>
              <Bullet value={b.value} target={b.target} pace={b.pace} />
            </div>
          ))}
        </div>
      </Tile>

      <Tile title="Gauges">
        <div className="flex flex-wrap items-center justify-around gap-4">
          <LiquidGauge value={0.7}>
            <span className="text-title figure">70%</span>
            <span className="text-caption">left</span>
          </LiquidGauge>
          <LiquidGauge value={0.18} tone="warn" size={96}>
            <span className="text-headline figure">18%</span>
          </LiquidGauge>
          <LiquidGauge value={1} tone="gain" size={96}>
            <span className="text-headline figure">Done</span>
          </LiquidGauge>
          <ProgressRing value={0.82}>
            <span className="text-caption font-semibold">82%</span>
          </ProgressRing>
        </div>
      </Tile>

      <Tile title="Top merchants">
        <ChartFrame title="Top merchants" readable>
          <BarList
            items={[
              {
                key: "a",
                label: "Mercado Central",
                value: 21_440,
                display: m(21_440),
                sub: "14 payments",
              },
              {
                key: "b",
                label: "Café Norte",
                value: 9_870,
                display: m(9_870),
                sub: "22 payments",
              },
              { key: "c", label: "Rail pass", value: 6_400, display: m(6_400), href: "/dev/kit" },
              { key: "d", label: "Streaming", value: 1_799, display: m(1_799) },
            ]}
          />
        </ChartFrame>
      </Tile>

      <Tile title="Saved or overspent, by day" wide>
        <ChartFrame
          title="Daily heatmap"
          summary={`Over the last six months: ${savedDays} days saved, ${overDays} days overspent, ${dayNet.length - savedDays - overDays} days with no spending.`}
        >
          <CalendarHeatmap
            from={iso(TODAY - 182 * DAY)}
            to={iso(TODAY)}
            levels={levels}
            intlLocale={intlLocale}
            selected={new Set([iso(TODAY - 3 * DAY)])}
          />
        </ChartFrame>
      </Tile>

      <Tile title="Money flow" wide>
        <ChartFrame
          title="Money flow in December"
          table={{
            columns: ["From", "To", "Amount"],
            rows: flowLinks.map((l) => ({
              key: `${l.source}>${l.target}`,
              cells: [flowName[l.source], flowName[l.target], m(l.value)],
            })),
          }}
        >
          <Sankey
            nodes={[
              { id: "salary", column: 0, label: "Salary", tone: "gain", display: m(290_000) },
              { id: "side", column: 0, label: "Freelance", tone: 6, display: m(32_000) },
              { id: "spent", column: 1, label: "Spent", tone: "loss", display: m(188_400) },
              { id: "saved", column: 1, label: "Saved", tone: "brand", display: m(103_600) },
              { id: "invested", column: 1, label: "Invested", tone: 2, display: m(30_000) },
              { id: "rent", column: 2, label: "Rent", tone: 3, display: m(95_000) },
              { id: "food", column: 2, label: "Food", tone: 4, display: m(59_730) },
              { id: "rest", column: 2, label: "Everything else", tone: 8, display: m(33_670) },
            ]}
            links={flowLinks}
          />
        </ChartFrame>
      </Tile>

      <Tile title="Holdings">
        <ChartFrame title="Holdings by value" readable>
          <Treemap
            items={[
              {
                key: "iwda",
                label: "MSCI World",
                value: 628_120,
                tone: 1,
                display: m(628_120),
                href: "/dev/kit",
              },
              { key: "xau", label: "Gold", value: 186_255, tone: 4, display: m(186_255) },
              { key: "nvda", label: "NVIDIA", value: 27_640, tone: 2, display: m(27_640) },
              { key: "emim", label: "Emerging", value: 96_400, tone: 6, display: m(96_400) },
              { key: "cash", label: "Cash", value: 52_015, tone: 8, display: m(52_015) },
              { key: "aapl", label: "Apple", value: 14_000, tone: 5 },
            ]}
          />
        </ChartFrame>
      </Tile>

      <Tile title="Projection, 20 years">
        <ChartFrame
          title="Projected portfolio value"
          summary={
            <>
              In 2046 the median outcome is {m(p50[20]!)}, likely between {m(spread(20, -1.3))} and{" "}
              {m(spread(20, 1.3))}. Target {m(10_000_000)}.
            </>
          }
        >
          <FanChart
            p50={p50}
            p10={years.map((y) => spread(y, -1.3))}
            p90={years.map((y) => spread(y, 1.3))}
            p25={years.map((y) => spread(y, -0.6))}
            p75={years.map((y) => spread(y, 0.6))}
            target={10_000_000}
            targetLabel="Target €100k"
            startLabel="2026"
            endLabel="2046"
          />
        </ChartFrame>
      </Tile>

      <Tile title="Trips" wide>
        <ChartFrame title="Trips this year" readable>
          <Timeline
            intlLocale={intlLocale}
            from="2026-01-01"
            to="2026-12-31"
            today="2026-12-09"
            todayLabel="Today"
            items={[
              { key: "a", label: "Lisbon", start: "2026-02-12", end: "2026-02-16", tone: 1 },
              {
                key: "b",
                label: "Tokyo",
                start: "2026-04-02",
                end: "2026-04-19",
                tone: 2,
                href: "/dev/kit",
              },
              { key: "c", label: "Work: Berlin", start: "2026-04-14", end: "2026-04-17", tone: 8 },
              { key: "d", label: "Mallorca", start: "2026-07-20", end: "2026-08-02", tone: 4 },
              { key: "e", label: "Paris", start: "2026-12-18", end: "2026-12-23", tone: 3 },
            ]}
          />
        </ChartFrame>
      </Tile>

      <Tile title="Sparklines">
        <div className="space-y-3">
          {[
            { name: "Trade Republic", v: sparkA },
            { name: "MSCI World", v: sparkB },
          ].map((row) => (
            <div key={row.name} className="flex items-center gap-3">
              <span className="w-32 truncate text-subhead text-ink-2">{row.name}</span>
              <Sparkline values={row.v} className="flex-1" />
              <span className="text-subhead tnum">{m(row.v[row.v.length - 1]!)}</span>
            </div>
          ))}
          <p className="sr-only">
            <SeriesSummary values={sparkA} {...money} />
          </p>
        </div>
      </Tile>
    </div>
  );
}
