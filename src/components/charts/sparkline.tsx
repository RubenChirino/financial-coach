import { AreaLine } from "./area-line";
import { type Tone, trendTone } from "./tone";

/**
 * A small trend line for list rows and tiles. Decorative: the figures it
 * summarises are always shown next to it. `tone="auto"` is mint when the
 * series ends at or above its start and coral when below.
 */
export function Sparkline({
  values,
  tone = "auto",
  height = 32,
  threshold,
  className,
}: {
  values: readonly number[];
  tone?: Tone | "auto";
  height?: number;
  threshold?: number;
  className?: string;
}) {
  return (
    <AreaLine
      values={values}
      tone={tone === "auto" ? trendTone(values) : tone}
      height={height}
      threshold={threshold}
      endDot={false}
      animate={false}
      strokeWidth={1.5}
      className={className}
    />
  );
}
