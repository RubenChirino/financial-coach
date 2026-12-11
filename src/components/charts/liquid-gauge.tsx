import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

/** A wave across 200 units (four periods), filled down to the bottom. */
function wavePath(level: number, amplitude: number): string {
  const period = 50;
  let d = `M0,${level.toFixed(2)}`;
  for (let x = 0, up = true; x < 200; x += period / 2, up = !up) {
    const peak = level + (up ? -amplitude : amplitude);
    d += `Q${x + period / 4},${peak.toFixed(2)},${x + period / 2},${level.toFixed(2)}`;
  }
  return `${d}L200,100L0,100Z`;
}

/**
 * The Tides signature gauge: a round vessel filling with water, for budgets
 * left, goals reached and the emergency fund. `value` is a ratio, clamped to
 * 0–1. The water moves gently and settles flat when it is empty or full, or
 * when motion is reduced. Decorative: show the figure in `children`.
 */
export function LiquidGauge({
  value,
  marker,
  size = 128,
  tone = "hub",
  className,
  children,
}: {
  value: number;
  /** A dashed line across the vessel at this ratio, e.g. what should be left by today. */
  marker?: number;
  size?: number;
  tone?: Tone;
  className?: string;
  children?: ReactNode;
}) {
  const clip = useId();
  const ratio = Math.min(Math.max(value, 0), 1);
  // A sliver of water stays visible above zero, so 2 % doesn't look empty.
  const level = ratio === 0 ? 100 : 98 - ratio * 96;
  const amplitude = 3 * Math.min(1, ratio * 8, (1 - ratio) * 8);
  const color = toneVar(tone);
  const mark = marker === undefined ? null : 98 - Math.min(Math.max(marker, 0), 1) * 96;
  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="size-full" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={clip}>
            <circle cx={50} cy={50} r={46} />
          </clipPath>
        </defs>
        <circle cx={50} cy={50} r={46} fill="var(--glass-2)" />
        <g clipPath={`url(#${clip})`}>
          <path
            d={wavePath(level, amplitude)}
            fill={color}
            fillOpacity={0.3}
            className="animate-wave-slow [transform-box:fill-box]"
            style={{ animationDirection: "reverse" }}
          />
          <path
            d={wavePath(level + 1.5, amplitude * 0.8)}
            fill={color}
            fillOpacity={0.6}
            className="animate-wave [transform-box:fill-box]"
          />
          {mark !== null ? (
            <line
              data-marker=""
              x1={0}
              x2={100}
              y1={mark}
              y2={mark}
              stroke="var(--ink-1)"
              strokeOpacity={0.7}
              strokeWidth={1.25}
              strokeDasharray="3 3"
            />
          ) : null}
        </g>
        <circle
          cx={50}
          cy={50}
          r={48.5}
          fill="none"
          stroke={color}
          strokeOpacity={0.45}
          strokeWidth={1.5}
        />
      </svg>
      {children ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center text-ink-1 [text-shadow:0_1px_8px_var(--abyss)]">
          {children}
        </div>
      ) : null}
    </div>
  );
}
