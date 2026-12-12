import { useId } from "react";
import { bandPath, linePath } from "@/lib/charts/path";
import { PLOT_WIDTH, type PlotFrame, plotY, toPoints } from "@/lib/charts/plot";
import { paddedDomain } from "@/lib/charts/scale";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

/**
 * A projection's likely range: the 10th–90th percentile band, an inner
 * 25th–75th band when given, and the median as a line, with an optional
 * dashed target. One value per period (usually a year), all the same length.
 * Everything is drawn in straight segments, so the percentiles keep their
 * order between samples and the median never leaves the band.
 */
export function FanChart({
  p10,
  p50,
  p90,
  p25,
  p75,
  target,
  targetLabel,
  startLabel,
  endLabel,
  tone = "hub",
  height = 200,
  className,
}: {
  p10: readonly number[];
  p50: readonly number[];
  p90: readonly number[];
  p25?: readonly number[];
  p75?: readonly number[];
  target?: number;
  targetLabel?: string;
  startLabel?: string;
  endLabel?: string;
  tone?: Tone;
  height?: number;
  className?: string;
}) {
  const gradient = useId();
  if (p50.length < 2) return null;
  const frame: PlotFrame = {
    height,
    domain: paddedDomain([...p10, ...p90, ...(target === undefined ? [] : [target])], {
      pad: 0.06,
      includeZero: true,
    }),
  };
  const y = plotY(frame);
  const color = toneVar(tone);
  return (
    <div className={cn("w-full", className)}>
      <div className="relative w-full" style={{ height }}>
        <svg
          viewBox={`0 0 ${PLOT_WIDTH} ${height}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor={color} stopOpacity={0.08} />
              <stop offset="1" stopColor={color} stopOpacity={0.22} />
            </linearGradient>
          </defs>
          <g className="animate-reveal-x">
            <path
              d={bandPath(toPoints(p90, frame), toPoints(p10, frame))}
              fill={`url(#${gradient})`}
            />
            {p25 && p75 ? (
              <path
                d={bandPath(toPoints(p75, frame), toPoints(p25, frame))}
                fill={color}
                fillOpacity={0.18}
              />
            ) : null}
            <path
              d={linePath(toPoints(p50, frame))}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
          {target === undefined ? null : (
            <line
              x1={0}
              x2={PLOT_WIDTH}
              y1={y(target)}
              y2={y(target)}
              stroke="var(--ink-2)"
              strokeWidth={1}
              strokeDasharray="5 5"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {target !== undefined && targetLabel ? (
          <span
            className="absolute right-0 -translate-y-full pb-1 text-caption font-semibold text-ink-2"
            style={{ top: y(target) }}
          >
            {targetLabel}
          </span>
        ) : null}
      </div>
      {startLabel || endLabel ? (
        <div className="mt-1.5 flex justify-between text-caption text-ink-3">
          <span>{startLabel}</span>
          <span>{endLabel}</span>
        </div>
      ) : null}
    </div>
  );
}
