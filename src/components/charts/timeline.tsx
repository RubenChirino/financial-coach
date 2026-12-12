import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { assignLanes } from "@/lib/charts/lanes";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

const DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export interface TimelineItem {
  key: string;
  label: string;
  /** "YYYY-MM-DD", inclusive. */
  start: string;
  end: string;
  tone: Tone;
  href?: string;
  /** False for a link that only changes this page: it stays where it is. */
  scroll?: boolean;
  /** Replaces the history entry, for a link that opens a panel on this page. */
  replace?: boolean;
}

/** Months between ticks, tried in order until the labels have room. */
const TICK_STEPS = [1, 2, 3, 6, 12, 24, 60, 120, 240];

/**
 * Month ticks from the month after `t0` up to `end` (both in ms). A long
 * range gets fewer, on round months: every quarter, every January. When more
 * than a year is shown, January reads as its year.
 */
function monthTicks(t0: number, end: number, intlLocale: string) {
  const start = new Date(t0);
  const first = start.getUTCFullYear() * 12 + start.getUTCMonth() + 1;
  const months: number[] = [];
  const ms = (m: number) => Date.UTC(Math.floor(m / 12), m % 12, 1);
  for (let m = first; ms(m) < end; m++) months.push(m);
  const on = (step: number) => months.filter((m) => m % step === 0);
  const step =
    TICK_STEPS.find((s) => on(s).length <= (s === 1 ? 12 : 8)) ??
    (TICK_STEPS[TICK_STEPS.length - 1] as number);
  const fmt = new Intl.DateTimeFormat(intlLocale, { month: "short", timeZone: "UTC" });
  const asYear = months.length > 12;
  return on(step).map((m) => ({
    ms: ms(m),
    label: asYear && m % 12 === 0 ? String(m / 12) : fmt.format(ms(m)),
  }));
}

function Item({
  href,
  scroll,
  replace,
  className,
  style,
  children,
}: {
  href?: string;
  scroll?: boolean;
  replace?: boolean;
  className: string;
  style: CSSProperties;
  children: ReactNode;
}) {
  return href ? (
    <Link
      href={href}
      scroll={scroll}
      replace={replace}
      className={cn(className, "focus-visible:outline-2 focus-visible:outline-ink-1")}
      style={style}
    >
      {children}
    </Link>
  ) : (
    <span className={className} style={style}>
      {children}
    </span>
  );
}

/**
 * One item in the `rows` layout. The bar keeps its dates; the name goes
 * where there is room: after the bar, before it, or inside a bar that spans
 * most of the range. Each spot is bounded, so a name never leaves the chart.
 */
function TimelineRow({
  item,
  left,
  right,
  top,
}: {
  item: TimelineItem;
  left: number;
  right: number;
  top: string;
}) {
  const width = right - left;
  const place = right <= 70 ? "after" : left >= 30 ? "before" : "inside";
  const labelStyle: CSSProperties =
    place === "after"
      ? {
          // Past the bar, which is at least 0.75rem wide.
          left: `calc(max(${right}%, ${left}% + 0.75rem) + 0.5rem)`,
          maxWidth: `calc(${100 - right}% - 0.5rem)`,
        }
      : place === "before"
        ? { right: `calc(${100 - left}% + 0.5rem)`, maxWidth: `calc(${left}% - 0.5rem)` }
        : { left: `calc(${left}% + 0.5rem)`, maxWidth: `calc(${width}% - 1rem)` };
  return (
    <Item
      href={item.href}
      scroll={item.scroll}
      replace={item.replace}
      className={cn("absolute inset-x-0 h-6", item.href && "hover:[&>span:last-child]:underline")}
      style={{ top }}
    >
      <span
        className={cn("absolute rounded-full", place === "inside" ? "inset-y-0" : "top-1.5 h-3")}
        style={{
          left: `${left}%`,
          width: `max(0.75rem, ${width}%)`,
          background: toneVar(item.tone),
        }}
      />
      <span
        className={cn(
          "absolute inset-y-0 flex items-center text-caption font-semibold whitespace-nowrap",
          place === "inside" ? "text-abyss" : "text-ink-1",
          place === "before" && "justify-end",
        )}
        style={labelStyle}
      >
        <span className="truncate">{item.label}</span>
      </span>
    </Item>
  );
}

/**
 * Trips (or renewals) as bars along a date range. `rows` (default) gives each
 * item its own row with its name beside the bar, which stays readable when a
 * five-day trip is a sliver of a year. `lanes` packs items into as few rows
 * as overlaps allow, names inside the bars: for many long items. Month ticks
 * come from Intl in `intlLocale`, thinned out on long ranges, and `today`
 * gets a marker.
 */
export function Timeline({
  items,
  from,
  to,
  today,
  todayLabel,
  intlLocale,
  layout = "rows",
  className,
}: {
  items: readonly TimelineItem[];
  from: string;
  to: string;
  today?: string;
  todayLabel?: string;
  intlLocale: string;
  layout?: "rows" | "lanes";
  className?: string;
}) {
  const t0 = day(from);
  const span = day(to) + DAY - t0;
  const at = (ms: number) => Math.min(Math.max(((ms - t0) / span) * 100, 0), 100);
  const visible = items.filter((i) => day(i.end) >= t0 && day(i.start) < t0 + span);
  const rows = layout === "rows";
  const placed = rows
    ? [...visible]
        .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
        .map((item, lane) => ({ item, lane }))
    : assignLanes(visible).lanes;
  const laneCount = Math.max(1, ...placed.map((p) => p.lane + 1));
  const ticks = monthTicks(t0, t0 + span, intlLocale).map((t) => ({
    key: t.ms,
    left: at(t.ms),
    label: t.label,
  }));

  return (
    <div className={cn("@container w-full", className)}>
      <div className="relative" style={{ height: `${laneCount * 2}rem` }}>
        {ticks.map((t) => (
          <span
            key={t.key}
            className="absolute inset-y-0 w-px bg-chart-grid"
            style={{ left: `${t.left}%` }}
          />
        ))}
        {placed.map(({ item, lane }) => {
          const left = at(day(item.start));
          const right = at(day(item.end) + DAY);
          const top = `${lane * 2 + 0.25}rem`;
          const color = toneVar(item.tone);
          if (rows) {
            return <TimelineRow key={item.key} item={item} left={left} right={right} top={top} />;
          }
          return (
            <Item
              key={item.key}
              href={item.href}
              scroll={item.scroll}
              className="absolute flex h-6 items-center overflow-hidden rounded-full px-2 text-caption font-semibold whitespace-nowrap text-abyss hover:brightness-110"
              style={{
                top,
                left: `${left}%`,
                width: `max(0.5rem, ${right - left}%)`,
                background: color,
              }}
            >
              <span className="truncate">{item.label}</span>
            </Item>
          );
        })}
        {today && day(today) >= t0 && day(today) < t0 + span ? (
          <span
            className="pointer-events-none absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-brand"
            style={{ left: `${at(day(today) + DAY / 2)}%` }}
            title={todayLabel}
          />
        ) : null}
      </div>
      <div className="relative mt-1.5 h-4">
        {/* A label this close to the edge would hang off it; its line is enough. */}
        {ticks.map((t, i) =>
          t.left > 93 ? null : (
            <span
              key={t.key}
              className={cn(
                "absolute top-0 pl-1 text-caption text-ink-3",
                // Many months on a phone: every other one, or they run together.
                ticks.length > 6 && i % 2 === 1 && "@max-[28rem]:hidden",
              )}
              style={{ left: `${t.left}%` }}
            >
              {t.label}
            </span>
          ),
        )}
      </div>
    </div>
  );
}
