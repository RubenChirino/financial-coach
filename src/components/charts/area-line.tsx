import { useId } from "react";
import { areaPath, bandPath, linePath, monotonePath } from "@/lib/charts/path";
import {
  PLOT_WIDTH,
  type PlotFrame,
  plotXPercent,
  plotY,
  toPoints,
  toSegments,
} from "@/lib/charts/plot";
import { paddedDomain } from "@/lib/charts/scale";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

export interface AreaLineProps {
  values: readonly number[];
  /** A dashed second line on the same scale, e.g. money put in. */
  compare?: readonly (number | null)[];
  /**
   * A shaded range around the line, e.g. a forecast's likely spread. With a
   * band the line is drawn straight, like the band, so it stays inside it.
   */
  band?: { lower: readonly number[]; upper: readonly number[] };
  /** A dotted horizontal reference, e.g. a low-balance threshold. */
  threshold?: number;
  tone?: Tone;
  height?: number;
  fill?: boolean;
  /** A pulsing dot on the latest value. */
  endDot?: boolean;
  /** Draw the line in from the left on first paint. */
  animate?: boolean;
  /** Fix the vertical scale, e.g. to keep it steady while switching ranges. */
  domain?: readonly [number, number];
  /** Show a cursor on this point (the hero chart's scrub). */
  activeIndex?: number | null;
  strokeWidth?: number;
  className?: string;
}

/**
 * Room kept on the right for the end dot, so a card's rounded, clipped edge
 * never cuts it in half. Pointer maths must subtract it too.
 */
export const END_DOT_INSET = 6;

export function areaLineDomain({
  values,
  compare,
  band,
  threshold,
}: Pick<AreaLineProps, "values" | "compare" | "band" | "threshold">): [number, number] {
  const all = [
    ...values,
    ...(compare ?? []).filter((v): v is number => v !== null),
    ...(band ? [...band.lower, ...band.upper] : []),
    ...(threshold === undefined ? [] : [threshold]),
  ];
  return paddedDomain(all, { pad: 0.1 });
}

/**
 * Full-bleed line with a soft fill and no axes: the shape of the money, not
 * a spreadsheet. Renders nothing with fewer than two points; wrap it in a
 * `ChartFrame` with `empty` for the "not enough data" state.
 */
export function AreaLine({
  values,
  compare,
  band,
  threshold,
  tone = "hub",
  height = 160,
  fill = true,
  endDot = true,
  animate = true,
  domain,
  activeIndex = null,
  strokeWidth = 2,
  className,
}: AreaLineProps) {
  const gradient = useId();
  if (values.length < 2) return null;
  const frame: PlotFrame = {
    height,
    domain: domain ?? areaLineDomain({ values, compare, band, threshold }),
  };
  const y = plotY(frame);
  const points = toPoints(values, frame);
  const color = toneVar(tone);
  const n = values.length;
  const active = activeIndex !== null && activeIndex >= 0 && activeIndex < n ? activeIndex : null;
  const marker = active ?? n - 1;
  const markerY = (points[marker] as readonly [number, number])[1];

  const showDot = endDot || active !== null;
  return (
    <div className={cn("relative w-full", className)} style={{ height }}>
      <div className="absolute inset-y-0 left-0" style={{ right: showDot ? END_DOT_INSET : 0 }}>
        <svg
          viewBox={`0 0 ${PLOT_WIDTH} ${height}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity={0.3} />
              <stop offset="1" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          {threshold === undefined ? null : (
            <line
              x1={0}
              x2={PLOT_WIDTH}
              y1={y(threshold)}
              y2={y(threshold)}
              stroke="var(--ink-3)"
              strokeWidth={1}
              strokeDasharray="2 5"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <g className={animate ? "animate-reveal-x" : undefined}>
            {band ? (
              <path
                d={bandPath(toPoints(band.upper, frame), toPoints(band.lower, frame))}
                fill="var(--chart-band)"
              />
            ) : null}
            {fill ? <path d={areaPath(points, height)} fill={`url(#${gradient})`} /> : null}
            {toSegments(compare ?? [], frame).map((seg) => (
              <path
                key={seg[0]?.[0]}
                d={monotonePath(seg)}
                fill="none"
                stroke="var(--ink-3)"
                strokeWidth={1.5}
                strokeDasharray="4 5"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path
              d={band ? linePath(points) : monotonePath(points)}
              fill="none"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        </svg>
        {active !== null ? (
          <span
            className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-stroke-strong"
            style={{ left: `${plotXPercent(active, n)}%` }}
          />
        ) : null}
        {showDot ? (
          <span
            className="pointer-events-none absolute size-2.5 -translate-1/2"
            style={{ left: `${plotXPercent(marker, n)}%`, top: markerY }}
          >
            {active === null ? (
              <span
                className="absolute inset-0 animate-pulse-dot rounded-full"
                style={{ background: color }}
              />
            ) : null}
            <span
              className="absolute inset-0 rounded-full ring-2 ring-abyss"
              style={{ background: color }}
            />
          </span>
        ) : null}
      </div>
    </div>
  );
}
