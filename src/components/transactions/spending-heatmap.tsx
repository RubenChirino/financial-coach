"use client";

import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  startTransition,
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";
import { CalendarHeatmap, heatmapCellClass } from "@/components/charts/calendar-heatmap";
import { Money } from "@/components/money/money";
import { Badge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/icon-button";
import { levelOf, quantileThresholds } from "@/lib/charts/bins";
import { useConvertedFmt } from "@/lib/currency/store";
import { capitalize } from "@/lib/format/month";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import {
  MAX_DATES,
  type TransactionQuery,
  toggleDate,
  transactionsHref,
} from "@/lib/transactions/filters";
import type { SpendingHeatmap as HeatmapData, HeatmapMonth } from "@/lib/transactions/heatmap";
import { cn } from "@/lib/utils";

/** Four shades of spending, as many as the palette has. */
const LEVELS = 4;

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayOf = (year: number, month: number, day: number) => iso(Date.UTC(year, month, day));

/** Where an arrow key moves from `day`, or null for any other key. */
const NO_LEVELS: Readonly<Record<string, number>> = {};

export function moveDay(day: string, key: string, first: string, last: string): string | null {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key];
  if (step === undefined) return null;
  const next = iso(Date.parse(`${day}T00:00:00Z`) + step * 86_400_000);
  return next < first || next > last ? day : next;
}

/**
 * The year's spending, day by day. Closed it is a strip of the whole year;
 * open, one calendar per month whose days filter the list below. The picked
 * days live in the URL.
 */
export function SpendingHeatmap({
  data,
  query,
  intlLocale,
}: {
  data: HeatmapData;
  query: TransactionQuery;
  intlLocale: string;
}) {
  const t = useTranslations("transactions");
  const router = useRouter();
  const [selected, setSelected] = useOptimistic<readonly string[]>(query.dates);
  const [changingYear, startYear] = useTransition();
  // Only the first render decides: clearing the days must not close it.
  const [openAtStart] = useState(query.heatmapYear !== undefined || query.dates.length > 0);

  const today = iso(Date.now());
  const first = dayOf(data.year, 0, 1);
  const yearEnd = dayOf(data.year, 11, 31);
  const last = yearEnd < today ? yearEnd : today;

  const thresholds = quantileThresholds(
    data.months.flatMap((m) => m.days.map((d) => d.spentCents)),
    LEVELS,
  );
  const levels: Record<string, number> = {};
  for (const m of data.months) {
    for (const d of m.days) {
      levels[dayOf(data.year, m.month, d.day)] = -levelOf(d.spentCents, thresholds);
    }
  }

  // Privacy hides how much each day cost, so every day takes the same colour.
  const [hidden] = usePrivacy();
  const shown = hidden ? NO_LEVELS : levels;

  const years = [...data.availableYears, data.year, new Date().getUTCFullYear()];
  const go = (dates: readonly string[]) =>
    startTransition(() => {
      setSelected(dates);
      // Keep the year on screen: without it the calendar returns to the latest.
      router.replace(
        transactionsHref({ ...query, q: "", heatmapYear: data.year, dates: [...dates] }),
        {
          scroll: false,
        },
      );
    });
  // The picked days go with their year: on another one they couldn't be seen
  // or taken off, and would still narrow the list.
  const goYear = (year: number) =>
    startYear(() => {
      setSelected([]);
      // Pushed, unlike a day: Back brings the year and its picked days back.
      router.push(transactionsHref({ ...query, q: "", heatmapYear: year, dates: [] }), {
        scroll: false,
      });
    });

  return (
    <details open={openAtStart} className="group surface-group text-ink-1">
      <summary className="flex cursor-pointer list-none flex-col gap-3 rounded-group px-5 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <h2 className="text-headline">{t("heatmapTitle")}</h2>
            <span className="block text-subhead text-ink-2">{t("heatmapSubtitle")}</span>
          </span>
          {selected.length > 0 ? (
            <Badge tone="brand">{t("heatmapSelectedCount", { count: selected.length })}</Badge>
          ) : null}
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-ink-3 transition-transform duration-(--dur-2) group-open:rotate-180"
          />
        </span>
        <span aria-hidden className="block group-open:hidden">
          <CalendarHeatmap
            from={first}
            to={last}
            levels={shown}
            intlLocale={intlLocale}
            selected={new Set(selected)}
          />
        </span>
      </summary>

      <div className="px-5 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <IconButton
              label={t("heatmapPrevYear")}
              variant="plain"
              size="sm"
              disabled={changingYear || data.year <= Math.min(...years)}
              onClick={() => goYear(data.year - 1)}
            >
              <ChevronLeft aria-hidden />
            </IconButton>
            <span className="figure min-w-12 text-center text-callout font-semibold">
              {data.year}
            </span>
            <IconButton
              label={t("heatmapNextYear")}
              variant="plain"
              size="sm"
              disabled={changingYear || data.year >= Math.max(...years)}
              onClick={() => goYear(data.year + 1)}
            >
              <ChevronRight aria-hidden />
            </IconButton>
          </div>
          <span aria-hidden className="flex items-center gap-1.5 text-caption text-ink-3">
            {t("heatmapLess")}
            {Array.from({ length: LEVELS + 1 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed scale
              <span key={i} className={cn("size-3 rounded-xs", heatmapCellClass(-i))} />
            ))}
            {t("heatmapMore")}
          </span>
        </div>
        <Months
          data={data}
          levels={shown}
          selected={selected}
          first={first}
          last={last}
          today={today}
          intlLocale={intlLocale}
          // A pick now would be a navigation to the old year, and win over the new one.
          onToggle={(day) => {
            if (!changingYear) go(toggleDate(selected, day));
          }}
        />
        <p role="status" className="mt-3 text-caption text-ink-3 empty:hidden">
          {selected.length >= MAX_DATES ? t("heatmapFull", { count: MAX_DATES }) : null}
        </p>
        {data.unconverted.length > 0 ? (
          <p className="mt-3 text-caption text-ink-3">
            {t("totalsUnconverted", { currencies: data.unconverted.join(", ") })}
          </p>
        ) : null}
      </div>
    </details>
  );
}

/** The grid's own padding, kept beside the month it opens on. */
const GRID_INSET = 4;

function Months({
  data,
  levels,
  selected,
  first,
  last,
  today,
  intlLocale,
  onToggle,
}: {
  data: HeatmapData;
  levels: Readonly<Record<string, number>>;
  selected: readonly string[];
  first: string;
  last: string;
  today: string;
  intlLocale: string;
  onToggle: (day: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  // One Tab stop for the whole year; arrow keys move between days.
  const [active, setActive] = useState<string | null>(null);
  const inYear = (day: string | undefined | null) => !!day && day >= first && day <= last;
  const current = inYear(active)
    ? (active as string)
    : (selected.find((d) => inYear(d)) ?? (last < first ? first : last));

  // Phones show the months side by side: open on the one that matters.
  const month = Number(current.slice(5, 7));
  useEffect(() => {
    const el = grid.current;
    const details = el?.closest("details");
    if (!el || !details) return;
    const show = () => {
      const card = el.children[month - 1] as HTMLElement | undefined;
      if (details.open && card) el.scrollLeft = card.offsetLeft - GRID_INSET;
    };
    show();
    details.addEventListener("toggle", show);
    return () => details.removeEventListener("toggle", show);
  }, [month]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const from = (e.target as HTMLElement).dataset.day;
    const next = from ? moveDay(from, e.key, first, last) : null;
    if (!next) return;
    e.preventDefault();
    setActive(next);
    grid.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus();
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the day buttons inside; the buttons carry the semantics.
    <div
      ref={grid}
      onKeyDown={onKeyDown}
      className="relative mt-4 grid auto-cols-[min(80%,17rem)] grid-flow-col gap-6 overflow-x-auto p-1 [scrollbar-width:none] sm:grid-flow-row sm:grid-cols-2 sm:overflow-visible md:grid-cols-3 lg:grid-cols-4"
    >
      {data.months.map((m) => (
        <MonthGrid
          key={m.month}
          data={data}
          month={m}
          levels={levels}
          selected={selected}
          current={current}
          today={today}
          intlLocale={intlLocale}
          onToggle={(day) => {
            setActive(day);
            onToggle(day);
          }}
        />
      ))}
    </div>
  );
}

function MonthGrid({
  data: { year, currency },
  month: m,
  levels,
  selected,
  current,
  today,
  intlLocale,
  onToggle,
}: {
  data: HeatmapData;
  month: HeatmapMonth;
  levels: Readonly<Record<string, number>>;
  selected: readonly string[];
  current: string;
  today: string;
  intlLocale: string;
  onToggle: (day: string) => void;
}) {
  const t = useTranslations("transactions");
  const tA11y = useTranslations("common.a11y");
  const fmt = useConvertedFmt(intlLocale);
  const [hidden] = usePrivacy();
  const amount = (cents: number) => (hidden ? tA11y("hiddenAmount") : fmt(cents, currency));
  const intl = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale, { ...o, timeZone: "UTC" });
  const weekday = intl({ weekday: "narrow" });
  const full = intl({ day: "numeric", month: "long", year: "numeric" });
  const name = capitalize(intl({ month: "long" }).format(Date.UTC(year, m.month, 1)), intlLocale);
  const lead = (new Date(Date.UTC(year, m.month, 1)).getUTCDay() + 6) % 7;

  return (
    <section aria-label={`${name} ${year}`}>
      <div className="mb-2 flex h-6 items-center justify-between gap-2">
        <h3 className="text-callout font-semibold">{name}</h3>
        {m.partial ? (
          <Badge size="sm" title={t("heatmapPartialHint")}>
            {t("heatmapPartial")}
          </Badge>
        ) : m.netCents !== 0 ? (
          <Badge tone={m.netCents > 0 ? "gain" : "loss"} size="sm">
            {t(m.netCents > 0 ? "heatmapSaved" : "heatmapOverspent")}
            <Money cents={Math.abs(m.netCents)} currency={currency} intlLocale={intlLocale} round />
          </Badge>
        ) : null}
      </div>
      <div aria-hidden className="mb-1 grid grid-cols-7 gap-1 text-center text-micro text-ink-3">
        {Array.from({ length: 7 }, (_, i) => (
          // 2026-01-05 is a Monday.
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed weekday columns
          <span key={i}>{weekday.format(Date.UTC(2026, 0, 5 + i))}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {m.days.map((d) => {
          const day = dayOf(year, m.month, d.day);
          const level = levels[day] ?? 0;
          const cell = cn(
            "flex aspect-square items-center justify-center rounded-chip text-micro tnum",
            d.day === 1 && START[lead],
          );
          if (day > today) {
            return (
              <span key={day} aria-hidden className={cn(cell, "text-ink-4")}>
                {d.day}
              </span>
            );
          }
          const date = full.format(Date.parse(day));
          const moved = [
            d.spentCents > 0 && t("heatmapSpent", { amount: amount(d.spentCents) }),
            d.receivedCents > 0 && t("heatmapReceived", { amount: amount(d.receivedCents) }),
            d.partial && t("heatmapPartialHint"),
          ].filter(Boolean);
          const label = `${date}: ${moved.length > 0 ? moved.join(", ") : t("heatmapNoActivity")}`;
          const on = selected.includes(day);
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              title={label}
              aria-label={label}
              aria-pressed={on}
              aria-current={day === today ? "date" : undefined}
              tabIndex={day === current ? 0 : -1}
              onClick={() => onToggle(day)}
              className={cn(
                cell,
                "cursor-pointer font-semibold transition-[scale] duration-(--dur-1) hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
                heatmapCellClass(level),
                d.partial && "underline decoration-dotted underline-offset-2",
                level <= -3 ? "text-abyss" : "text-ink-2",
                day === today && !on && "ring-1 ring-brand",
                on && "ring-2 ring-ink-1",
              )}
            >
              {d.day}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The column day 1 starts in, Monday first. */
const START = [
  "col-start-1",
  "col-start-2",
  "col-start-3",
  "col-start-4",
  "col-start-5",
  "col-start-6",
  "col-start-7",
] as const;
