import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AreaLine } from "@/components/charts/area-line";
import { BarList } from "@/components/charts/bar-list";
import { Bars } from "@/components/charts/bars";
import { ChartFrame } from "@/components/charts/chart-frame";
import { PaceLines } from "@/components/charts/pace-lines";
import { paceTable } from "@/components/charts/pace-table";
import { SeriesSummary } from "@/components/charts/series-summary";
import { Waterfall } from "@/components/charts/waterfall";
import { ChangeLine } from "@/components/money/change-line";
import { Delta } from "@/components/money/delta";
import { Money } from "@/components/money/money";
import { capitalize, monthLabel, monthName } from "@/lib/format/month";
import { monthSteps, paceAgainst } from "@/lib/home/month";
import type { MonthlyRecap } from "@/lib/recap/data";
import { KeyItem, Slide } from "./story-parts";
import type { StorySlide } from "./story-viewer";

interface SlideProps {
  recap: MonthlyRecap;
  currency: string;
  intlLocale: string;
}

/**
 * The recap's slides in order. One whose figures can't be worked out in full
 * (a currency with no rate, no month before, an unknown balance) is left out.
 */
export function recapSlides(props: SlideProps): StorySlide[] {
  const { recap: r } = props;
  const slides: [string, boolean, ReactNode][] = [
    ["saved", r.savedCents !== null, <SavedSlide key="saved" {...props} />],
    ["top", r.top.length > 0, <TopSlide key="top" {...props} />],
    ["pace", paceOf(r) !== null, <PaceSlide key="pace" {...props} />],
    ["netWorth", r.netWorth !== null, <NetWorthSlide key="netWorth" {...props} />],
    ["day", r.biggestDay !== null, <DaySlide key="day" {...props} />],
    ["subscriptions", r.subscriptions !== null, <SubscriptionsSlide key="subs" {...props} />],
  ];
  return slides.flatMap(([key, shown, content]) => (shown ? [{ key, content }] : []));
}

/** Both months are over, so their final totals are compared. */
const paceOf = (r: MonthlyRecap) =>
  paceAgainst(r.pace.current, r.pace.previous, { wholeMonths: true });

function useMoney({ currency, intlLocale }: SlideProps) {
  return (cents: number, round = true) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );
}

function SavedSlide(props: SlideProps) {
  const { recap: r } = props;
  const t = useTranslations("recap");
  const money = useMoney(props);
  const saved = r.savedCents ?? 0;
  const steps = monthSteps({
    incomeCents: r.incomeCents,
    spentCents: r.spentCents,
    categories: r.categories.map((c) => ({ ...c, label: c.name })),
    labels: { income: t("saved.income"), rest: t("saved.rest"), saved: t("saved.left") },
  });
  return (
    <Slide
      label={t("label", { month: monthLabel(r.month, props.intlLocale) })}
      headline={t.rich(saved >= 0 ? "saved.positive" : "saved.negative", {
        amount: () => money(Math.abs(saved)),
      })}
      note={t.rich("saved.note", {
        income: () => money(r.incomeCents),
        spent: () => money(r.spentCents),
      })}
    >
      <ChartFrame title={t("saved.chart")} readable>
        <Waterfall
          height={180}
          steps={steps.map((s) => ({ ...s, display: money(s.total ? saved : s.value) }))}
        />
      </ChartFrame>
    </Slide>
  );
}

function TopSlide(props: SlideProps) {
  const { recap: r, intlLocale } = props;
  const t = useTranslations("recap");
  const money = useMoney(props);
  return (
    <Slide
      label={t("top.label")}
      headline={t("top.headline", { name: r.top[0]?.name ?? "" })}
      note={r.top.some((c) => c.beforeCents !== null) ? t("top.note") : undefined}
    >
      <ChartFrame title={t("top.label")} readable>
        <BarList
          items={r.top.map((c, i) => ({
            key: c.key,
            label: c.name,
            value: c.spentCents,
            tone: i + 1,
            display: (
              <span className="inline-flex items-baseline gap-2">
                {c.beforeCents === null ? null : c.beforeCents === 0 ? (
                  <span className="text-caption font-normal text-ink-3">{t("top.new")}</span>
                ) : (
                  <Delta
                    ratio={(c.spentCents - c.beforeCents) / c.beforeCents}
                    intlLocale={intlLocale}
                    digits={0}
                    cost
                  />
                )}
                {money(c.spentCents)}
              </span>
            ),
          }))}
        />
      </ChartFrame>
    </Slide>
  );
}

function PaceSlide(props: SlideProps) {
  const { recap: r, intlLocale } = props;
  const t = useTranslations("recap");
  const money = useMoney(props);
  const p = paceOf(r);
  if (!p) return null;
  const way = p.diffCents === 0 ? "same" : p.diffCents < 0 ? "less" : "more";
  const now = capitalize(monthName(r.month, intlLocale), intlLocale);
  const before = capitalize(monthName(r.pace.previous.month, intlLocale), intlLocale);
  return (
    <Slide
      label={t("pace.label")}
      headline={t.rich(`pace.${way}`, { amount: () => money(Math.abs(p.diffCents)) })}
      note={t.rich("pace.note", {
        now: () => money(p.spentCents),
        before: () => money(p.previousCents),
      })}
    >
      <ChartFrame
        title={t("pace.label")}
        table={paceTable({
          columns: [t("day.day"), now, before],
          current: r.pace.current.cumulative,
          previous: r.pace.previous.cumulative,
          money,
        })}
      >
        <PaceLines
          current={r.pace.current.cumulative}
          previous={r.pace.previous.cumulative}
          days={r.pace.current.daysInMonth}
          height={160}
        />
        <ul className="m-0 mt-3 flex list-none gap-4 p-0 text-caption text-ink-3">
          <KeyItem mark={<span className="h-0.5 w-4 rounded-full bg-hub-accent" />}>{now}</KeyItem>
          <KeyItem mark={<span className="w-4 border-t-2 border-dashed border-ink-3" />}>
            {before}
          </KeyItem>
        </ul>
      </ChartFrame>
    </Slide>
  );
}

function NetWorthSlide(props: SlideProps) {
  const { recap: r, currency, intlLocale } = props;
  const t = useTranslations("recap");
  const money = useMoney(props);
  if (!r.netWorth) return null;
  const { startCents, endCents, values } = r.netWorth;
  const diff = endCents - startCents;
  const way = diff === 0 ? "same" : diff > 0 ? "up" : "down";
  return (
    <Slide
      label={t("netWorth.label")}
      headline={t.rich(`netWorth.${way}`, { amount: () => money(endCents) })}
    >
      <div className="flex flex-col gap-4">
        <ChangeLine
          cents={diff}
          currency={currency}
          ratio={startCents > 0 ? diff / startCents : null}
          intlLocale={intlLocale}
          period={capitalize(monthName(r.month, intlLocale), intlLocale)}
        />
        <ChartFrame
          title={t("netWorth.label")}
          summary={<SeriesSummary values={values} currency={currency} intlLocale={intlLocale} />}
        >
          <AreaLine values={values} height={160} />
        </ChartFrame>
      </div>
    </Slide>
  );
}

function DaySlide(props: SlideProps) {
  const { recap: r, intlLocale } = props;
  const t = useTranslations("recap");
  const money = useMoney(props);
  if (!r.biggestDay) return null;
  const { day, cents, daily } = r.biggestDay;
  const date = new Intl.DateTimeFormat(intlLocale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${r.month}-${String(day).padStart(2, "0")}T00:00:00Z`));
  const days = daily.map((value, i) => ({ key: String(i + 1), label: i + 1, value }));
  return (
    <Slide
      label={t("day.label")}
      headline={t.rich("day.headline", {
        date: capitalize(date, intlLocale),
        amount: () => money(cents),
      })}
    >
      <ChartFrame
        title={t("day.chart")}
        table={{
          columns: [t("day.day"), t("day.amount")],
          rows: days
            .filter((d) => d.value > 0)
            .map((d) => ({ key: d.key, cells: [d.label, money(d.value)] })),
        }}
      >
        <Bars
          height={160}
          categories={days}
          series={[{ key: "spent", label: t("day.chart"), tone: "hub" }]}
          values={daily.map((v) => [v])}
          highlight={day - 1}
          labelEvery={5}
        />
      </ChartFrame>
    </Slide>
  );
}

function SubscriptionsSlide(props: SlideProps) {
  const { recap: r } = props;
  const t = useTranslations("recap");
  const money = useMoney(props);
  if (!r.subscriptions) return null;
  const { count, monthlyCents, yearlyCents, top } = r.subscriptions;
  return (
    <Slide
      label={t("subscriptions.label")}
      headline={t.rich("subscriptions.headline", { count, amount: () => money(monthlyCents) })}
      note={t.rich("subscriptions.note", { amount: () => money(yearlyCents) })}
    >
      <ChartFrame title={t("subscriptions.label")} readable>
        <BarList
          items={top.map((s) => ({
            key: s.key,
            label: s.name,
            value: s.cents,
            display: money(s.cents, false),
          }))}
        />
      </ChartFrame>
    </Slide>
  );
}
