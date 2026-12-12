import { areaPath, linePath, type Point } from "@/lib/charts/path";
import { PLOT_WIDTH, plotY } from "@/lib/charts/plot";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

/**
 * This month's running total against last month's, day by day: a solid line
 * up to today over a dashed one for the whole month before. Both share one
 * scale from zero, and day 1 is on the left whatever each month's length.
 */
export function PaceLines({
  current,
  previous,
  days,
  tone = "hub",
  height = 96,
  className,
}: {
  /** Running total per day, from day 1 up to today. */
  current: readonly number[];
  previous: readonly number[];
  /** Days in the current month: the right edge, unless last month was longer. */
  days: number;
  tone?: Tone;
  height?: number;
  className?: string;
}) {
  const span = Math.max(days, previous.length, current.length, 2);
  const top = Math.max(1, ...current, ...previous);
  const y = plotY({ height, domain: [0, top], padTop: 6, padBottom: 2 });
  const points = (values: readonly number[]): Point[] =>
    values.map((v, i) => [(i / (span - 1)) * PLOT_WIDTH, y(v)]);
  const now = points(current);
  const end = now[now.length - 1];
  const color = toneVar(tone);
  return (
    <div className={cn("relative w-full", className)} style={{ height }}>
      <svg
        viewBox={`0 0 ${PLOT_WIDTH} ${height}`}
        preserveAspectRatio="none"
        className="absolute inset-0 size-full overflow-visible"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d={linePath(points(previous))}
          fill="none"
          stroke="var(--ink-3)"
          strokeWidth={1.5}
          strokeDasharray="4 5"
          vectorEffect="non-scaling-stroke"
        />
        {now.length > 1 ? (
          <g className="animate-reveal-x">
            <path d={areaPath(now, height)} fill={color} fillOpacity={0.14} />
            <path
              d={linePath(now)}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ) : null}
      </svg>
      {end ? (
        <span
          className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full ring-2 ring-abyss"
          style={{ left: `${(end[0] / PLOT_WIDTH) * 100}%`, top: end[1], background: color }}
        />
      ) : null}
    </div>
  );
}
