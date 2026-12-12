import type { ReactNode } from "react";
import { type WaterfallStep, waterfall } from "@/lib/charts/waterfall";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

const KIND_TONE: Record<"up" | "down" | "total", Tone> = { up: "gain", down: "loss", total: "hub" };

/**
 * Where the month's money went: income rises, each outgoing steps down, and
 * the totals (saved) run from zero, so the gap between in and out is visible.
 */
export function Waterfall({
  steps,
  height = 160,
  animate = true,
  className,
}: {
  /** `tone` overrides the colour, e.g. a total that ends below zero. */
  steps: readonly (WaterfallStep & { label: ReactNode; display?: ReactNode; tone?: Tone })[];
  height?: number;
  animate?: boolean;
  className?: string;
}) {
  const { bars, min, max } = waterfall(steps);
  const span = max - min || 1;
  const pct = (v: number) => ((v - min) / span) * 100;
  return (
    <div className={cn("w-full", className)}>
      <div className="relative flex w-full gap-1.5 md:gap-3" style={{ height }}>
        {min < 0 ? (
          <span
            data-zero-line=""
            // Where it sits is the ratio of the amounts above and below it.
            className="sensitive-shape pointer-events-none absolute inset-x-0 h-px bg-stroke-strong"
            style={{ bottom: `${pct(0)}%` }}
          />
        ) : null}
        {bars.map((b, i) => (
          <div key={b.key} className="relative h-full min-w-0 flex-1">
            <span
              className={cn(
                "sensitive-shape absolute inset-x-0 rounded-xs",
                b.kind === "down" ? "origin-top" : "origin-bottom",
                animate && "animate-grow-y",
              )}
              style={{
                bottom: `${pct(Math.min(b.start, b.end))}%`,
                height: `max(2px, ${Math.abs(pct(b.end) - pct(b.start))}%)`,
                background: toneVar(steps[i]?.tone ?? KIND_TONE[b.kind]),
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex w-full gap-1.5 md:gap-3">
        {steps.map((s) => (
          <div key={s.key} className="min-w-0 flex-1 text-center">
            <div className="truncate text-caption text-ink-3">{s.label}</div>
            {s.display !== undefined ? (
              <div className="truncate text-caption font-semibold text-ink-1 tnum">{s.display}</div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
