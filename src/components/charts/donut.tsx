import type { ReactNode } from "react";
import { arcPath, donutAngles } from "@/lib/charts/arc";
import { cn } from "@/lib/utils";
import { Legend } from "./legend";
import { type Tone, toneVar } from "./tone";

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  tone: Tone;
  /** The figure shown in the legend, usually a `Money`. */
  display?: ReactNode;
}

/**
 * Shares of a whole with gaps between segments, and an optional legend with
 * each share as a percentage. Feed it `topNWithOther` so it never shows more
 * than about six slices.
 */
export function Donut({
  segments,
  intlLocale,
  size = 160,
  thickness = 16,
  center,
  legend = true,
  className,
}: {
  segments: readonly DonutSegment[];
  intlLocale: string;
  size?: number;
  thickness?: number;
  center?: ReactNode;
  legend?: boolean;
  className?: string;
}) {
  const angles = donutAngles(segments.map((s) => s.value));
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  const inner = 50 - (thickness / size) * 100;
  const pct = new Intl.NumberFormat(intlLocale, { style: "percent", maximumFractionDigits: 0 });
  return (
    <div className={cn("flex flex-wrap items-center gap-6", className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" className="size-full" aria-hidden="true" focusable="false">
          <circle
            cx={50}
            cy={50}
            r={(50 + inner) / 2}
            fill="none"
            stroke="var(--glass-2)"
            strokeWidth={50 - inner}
          />
          {segments.map((s, i) => {
            const a = angles[i];
            return a && a.a1 > a.a0 ? (
              <path key={s.key} d={arcPath(50, 50, inner, 50, a.a0, a.a1)} fill={toneVar(s.tone)} />
            ) : null;
          })}
        </svg>
        {center ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            {center}
          </div>
        ) : null}
      </div>
      {legend ? (
        <Legend
          layout="list"
          className="min-w-44 flex-1"
          items={segments.map((s) => ({
            key: s.key,
            label: s.label,
            tone: s.tone,
            value: s.display,
            share: total > 0 ? pct.format(Math.max(0, s.value) / total) : undefined,
          }))}
        />
      ) : null}
    </div>
  );
}
