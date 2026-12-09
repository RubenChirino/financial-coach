import { cn } from "@/lib/utils";

const TONES = {
  brand: "bg-brand",
  gain: "bg-gain",
  loss: "bg-loss",
  warn: "bg-warn",
  hub: "bg-hub-accent",
} as const;

/**
 * A thin horizontal bar. `value` is a ratio (0.85 = 85 %); it is clamped for
 * drawing but the accessible value says the real figure. Animates with a
 * transform only.
 */
export function Progress({
  value,
  label,
  valueText,
  tone = "brand",
  className,
}: {
  value: number;
  /** What the bar measures, for screen readers. */
  label: string;
  /** How to read the value out, e.g. "€850 of €1,000". Defaults to the percentage. */
  valueText?: string;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  const pct = Math.round(value * 100);
  const drawn = Math.min(Math.max(value, 0), 1);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={valueText}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-glass-3", className)}
    >
      <div
        className={cn(
          "h-full w-full origin-left rounded-full transition-transform duration-(--dur-4) ease-tide",
          TONES[tone],
        )}
        style={{ transform: `scaleX(${drawn})` }}
      />
    </div>
  );
}
