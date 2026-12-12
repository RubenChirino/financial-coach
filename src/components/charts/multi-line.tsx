import type { ReactNode } from "react";
import { monotonePath, type Point } from "@/lib/charts/path";
import { PLOT_WIDTH, plotY } from "@/lib/charts/plot";
import { linearScale, paddedDomain } from "@/lib/charts/scale";
import { Legend } from "./legend";
import { type Tone, toneVar } from "./tone";

export interface LineSeries {
  key: string;
  label: ReactNode;
  tone: Tone;
  /** Dashed, for a benchmark or a "what if". */
  dashed?: boolean;
  /** `x` is a time in ms (or any shared axis), oldest first. */
  points: readonly { x: number; y: number }[];
}

/**
 * A few lines on one time axis, e.g. a plan's growth against a benchmark and
 * the user's own holdings. Lines may start on different days; each is drawn
 * from its first point. `reference` draws a dashed level, such as 1 for
 * "where the money started". No axes, a legend underneath. Renders nothing
 * without a series of two points; wrap it in a `ChartFrame` for the table.
 */
export function MultiLine({
  series,
  reference,
  height = 120,
  legend = true,
  className,
}: {
  series: readonly LineSeries[];
  reference?: number;
  height?: number;
  legend?: boolean;
  className?: string;
}) {
  const drawn = series.filter((s) => s.points.length >= 2);
  if (drawn.length === 0) return null;
  const all = drawn.flatMap((s) => s.points);
  const xs = all.map((p) => p.x);
  const x = linearScale([Math.min(...xs), Math.max(...xs)], [0, PLOT_WIDTH]);
  const ys = [...all.map((p) => p.y), ...(reference === undefined ? [] : [reference])];
  const y = plotY({ height, domain: paddedDomain(ys, { pad: 0.1 }) });
  const toPoint = (p: { x: number; y: number }): Point => [x(p.x), y(p.y)];
  return (
    <div className={className}>
      <svg
        viewBox={`0 0 ${PLOT_WIDTH} ${height}`}
        preserveAspectRatio="none"
        className="block w-full overflow-visible"
        style={{ height }}
        aria-hidden="true"
        focusable="false"
      >
        {reference === undefined ? null : (
          <line
            x1={0}
            x2={PLOT_WIDTH}
            y1={y(reference)}
            y2={y(reference)}
            stroke="var(--ink-3)"
            strokeWidth={1}
            strokeDasharray="2 5"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {drawn.map((s) => (
          <path
            key={s.key}
            d={monotonePath(s.points.map(toPoint))}
            fill="none"
            stroke={toneVar(s.tone)}
            strokeWidth={s.dashed ? 1.5 : 2}
            strokeDasharray={s.dashed ? "4 5" : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {legend ? (
        <Legend
          className="mt-3"
          items={drawn.map((s) => ({ key: s.key, label: s.label, tone: s.tone }))}
        />
      ) : null}
    </div>
  );
}
