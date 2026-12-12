import type { ReactNode } from "react";
import { stackRows } from "@/lib/charts/stack";
import { cn } from "@/lib/utils";
import { Legend } from "./legend";
import { type Tone, toneVar } from "./tone";

export interface BarSeries {
  key: string;
  label: string;
  tone: Tone;
}

/** Bottom and height of the bar from `a` to `b`, as % of a lo..hi range. */
function place(a: number, b: number, lo: number, hi: number) {
  const span = hi - lo || 1;
  const p = (v: number) => ((v - lo) / span) * 100;
  return { bottom: p(Math.min(a, b)), height: Math.abs(p(b) - p(a)) };
}

/** Stripes of the colour over a paler one: the same hue, but clearly not a fact. */
const hatch = (color: string) =>
  `repeating-linear-gradient(-45deg, ${color} 0 3px, color-mix(in srgb, ${color} 40%, transparent) 3px 6px)`;

/**
 * Columns per category: side by side (`grouped`) or on top of each other
 * (`stacked`). Negative values hang below a zero line, so income above and
 * spending below make a diverging chart with no extra options. Values are
 * `values[category][series]`.
 */
export function Bars({
  categories,
  series,
  values,
  mode = "grouped",
  height = 160,
  highlight = null,
  target,
  projectedFrom,
  ranges,
  labelEvery,
  legend,
  animate = true,
  className,
}: {
  categories: readonly { key: string; label: ReactNode }[];
  series: readonly BarSeries[];
  values: readonly (readonly number[])[];
  mode?: "grouped" | "stacked";
  height?: number;
  /** Emphasise one category (e.g. this month); the others are dimmed. */
  highlight?: number | null;
  /** A dashed line across every bar at this value, e.g. the budget. */
  target?: number;
  /** From this category on the bars are estimates, drawn hatched. */
  projectedFrom?: number;
  /** A likely range around a bar, as `ranges[category][series]`: a whisker. Grouped mode only. */
  ranges?: readonly (readonly (readonly [number, number] | null)[])[];
  /** Label every nth category; defaults to about a dozen labels. */
  labelEvery?: number;
  /** Defaults to on when there is more than one series. */
  legend?: boolean;
  animate?: boolean;
  className?: string;
}) {
  const rows = categories.map((_, c) => series.map((_, s) => values[c]?.[s] ?? 0));
  const stacked = mode === "stacked" ? stackRows(rows) : null;
  const all = rows.flat();
  // Both ends of every whisker and the target line sit inside the plot, for
  // signed bars too.
  const rangeEnds = ranges?.flat().flatMap((r) => (r ? [r[0], r[1]] : [])) ?? [];
  const lo = Math.min(stacked ? stacked.min : Math.min(0, ...all), target ?? 0, ...rangeEnds);
  const hi = Math.max(stacked ? stacked.max : Math.max(0, ...all), target ?? 0, ...rangeEnds);
  const flat = lo === hi;
  const zero = place(0, 0, lo, flat ? 1 : hi).bottom;
  const every = labelEvery ?? Math.max(1, Math.ceil(categories.length / 12));
  // Every nth, and the last one unless it would run into the one before it.
  const last = categories.length - 1;
  const labelled = (i: number) => i % every === 0 || (i === last && last % every >= every / 2);

  const estimated = (i: number) => projectedFrom !== undefined && i >= projectedFrom;

  const bar = (key: string, a: number, b: number, tone: Tone, estimate: boolean) => {
    const { bottom, height: h } = place(a, b, lo, flat ? 1 : hi);
    return (
      <span
        key={key}
        className={cn(
          // Privacy hides the length, which is an amount; the axis stays.
          "sensitive-shape absolute inset-x-0 rounded-xs",
          b >= a ? "origin-bottom" : "origin-top",
          animate && "animate-grow-y",
        )}
        style={{
          bottom: `${bottom}%`,
          height: `${h}%`,
          background: estimate ? hatch(toneVar(tone)) : toneVar(tone),
        }}
      />
    );
  };
  const whisker = ([from, to]: readonly [number, number]) => {
    const { bottom, height: h } = place(from, to, lo, flat ? 1 : hi);
    return (
      <span
        data-range=""
        className="sensitive-shape absolute inset-x-[20%] border-y-2 border-ink-1 before:absolute before:inset-y-0 before:left-1/2 before:w-0.5 before:-translate-x-1/2 before:bg-ink-1"
        style={{ bottom: `${bottom}%`, height: `${h}%` }}
      />
    );
  };

  return (
    <div className={cn("w-full", className)}>
      <div className="relative flex w-full gap-1 md:gap-2" style={{ height }}>
        {lo < 0 ? (
          <span
            data-zero-line=""
            // Where it sits is the ratio of the amounts above and below it.
            className="sensitive-shape pointer-events-none absolute inset-x-0 h-px bg-stroke-strong"
            style={{ bottom: `${zero}%` }}
          />
        ) : null}
        {categories.map((c, ci) => (
          <div
            key={c.key}
            className={cn(
              "flex min-w-0 flex-1 justify-center gap-0.5 transition-opacity duration-(--dur-2)",
              highlight !== null && highlight !== ci && "opacity-45",
            )}
          >
            {stacked ? (
              <div className="relative h-full w-full max-w-6">
                {series.map((s, si) => {
                  const [a, b] = stacked.segments[ci]?.[si] ?? [0, 0];
                  return a === b ? null : bar(s.key, a, b, s.tone, estimated(ci));
                })}
              </div>
            ) : (
              series.map((s, si) => {
                const range = ranges?.[ci]?.[si];
                return (
                  <div key={s.key} className="relative h-full w-full max-w-5 min-w-0">
                    {bar(s.key, 0, rows[ci]?.[si] ?? 0, s.tone, estimated(ci))}
                    {range ? whisker(range) : null}
                  </div>
                );
              })
            )}
          </div>
        ))}
        {target !== undefined ? (
          <span
            data-target=""
            className="sensitive-shape pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-ink-2"
            style={{ bottom: `${place(target, target, lo, flat ? 1 : hi).bottom}%` }}
          />
        ) : null}
      </div>
      <div className="mt-1.5 flex w-full gap-1 md:gap-2">
        {categories.map((c, ci) => (
          <span
            key={c.key}
            className={cn(
              "min-w-0 flex-1 text-center text-caption text-ink-3",
              // With gaps between labels, one may be wider than its bar.
              every > 1 ? "flex justify-center whitespace-nowrap" : "truncate",
              highlight === ci && "font-semibold text-ink-1",
            )}
          >
            {labelled(ci) ? c.label : null}
          </span>
        ))}
      </div>
      {(legend ?? series.length > 1) ? (
        <Legend
          className="mt-3"
          items={series.map((s) => ({ key: s.key, label: s.label, tone: s.tone }))}
        />
      ) : null}
    </div>
  );
}
