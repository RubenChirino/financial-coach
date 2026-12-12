import { calendarWeeks } from "@/lib/charts/calendar";
import { cn } from "@/lib/utils";

const GAIN = ["bg-gain/25", "bg-gain/45", "bg-gain/70", "bg-gain"] as const;
const LOSS = ["bg-loss/25", "bg-loss/45", "bg-loss/70", "bg-loss"] as const;
const HUB = ["bg-hub-accent/25", "bg-hub-accent/45", "bg-hub-accent/70", "bg-hub-accent"] as const;

/** Cell colour for a level: −4..−1 coral, 1..4 mint (or the hub accent), 0 empty. */
export function heatmapCellClass(level: number, positive: "gain" | "hub" = "gain"): string {
  if (level === 0) return "bg-glass-2";
  const i = Math.min(Math.abs(Math.round(level)), 4) - 1;
  return (level > 0 ? (positive === "gain" ? GAIN : HUB) : LOSS)[i] as string;
}

/**
 * A calendar of days, one column per week, coloured by a signed level
 * (`levelOf` from `@/lib/charts/bins`): saved days mint, overspent coral.
 * Month and weekday labels come from Intl in `intlLocale`.
 */
export function CalendarHeatmap({
  from,
  to,
  levels,
  intlLocale,
  weekStartsOn = 1,
  positive = "gain",
  selected,
  className,
}: {
  from: string;
  to: string;
  levels: Readonly<Record<string, number>>;
  intlLocale: string;
  weekStartsOn?: 0 | 1;
  positive?: "gain" | "hub";
  /** Days to outline, e.g. the ones filtering the list below. */
  selected?: ReadonlySet<string>;
  className?: string;
}) {
  const { weeks, months } = calendarWeeks(from, to, weekStartsOn);
  const monthFmt = new Intl.DateTimeFormat(intlLocale, { month: "short", timeZone: "UTC" });
  const dayFmt = new Intl.DateTimeFormat(intlLocale, { weekday: "narrow", timeZone: "UTC" });
  // 2026-01-04 is a Sunday and 2026-01-05 a Monday: row 0 is whichever starts the week.
  const dayLabel = (row: number) => dayFmt.format(Date.UTC(2026, 0, 4 + weekStartsOn + row));
  return (
    <div className={cn("flex gap-1.5", className)}>
      <div className="grid shrink-0 grid-rows-7 gap-0.75 pt-5 text-micro text-ink-3">
        {Array.from({ length: 7 }, (_, row) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed weekday rows
          <span key={row} className="flex h-3 items-center leading-none">
            {row % 2 === 0 ? dayLabel(row) : ""}
          </span>
        ))}
      </div>
      {/* A right-to-left scroller (visual only; the drawing is aria-hidden)
          opens on the latest weeks when the range is wider than the screen;
          the auto end margin keeps a range that fits aligned left. */}
      <div className="flex min-w-0 flex-1 overflow-x-auto pb-1 [direction:rtl] [scrollbar-width:none]">
        <div className="me-auto shrink-0 [direction:ltr]">
          <div className="relative h-5">
            {months.map((m) => (
              <span
                key={`${m.year}-${m.month}`}
                className="absolute top-0 text-caption text-ink-3"
                style={{ left: `calc(${m.week} * 0.9375rem)` }}
              >
                {monthFmt.format(Date.UTC(m.year, m.month, 1))}
              </span>
            ))}
          </div>
          <div className="grid grid-flow-col grid-rows-7 gap-0.75">
            {weeks.flatMap((week, w) =>
              week.map((day, d) =>
                day === null ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: empty slots have no date
                  <span key={`${w}-${d}`} className="size-3" />
                ) : (
                  <span
                    key={day}
                    data-day={day}
                    className={cn(
                      "size-3 rounded-xs",
                      heatmapCellClass(levels[day] ?? 0, positive),
                      selected?.has(day) && "ring-2 ring-ink-1 ring-offset-1 ring-offset-abyss",
                    )}
                  />
                ),
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
