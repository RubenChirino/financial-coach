import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

/**
 * Spent against a budget: the bar is what's spent, the tall tick is the
 * budget, and the short dashed tick is where spending should be by today.
 * `tone="auto"` is coral over budget, amber ahead of pace, mint otherwise.
 */
export function Bullet({
  value,
  target,
  pace,
  max,
  tone = "auto",
  animate = true,
  className,
}: {
  value: number;
  target: number;
  /** Where the value should be by now, if spending evenly. */
  pace?: number;
  max?: number;
  tone?: Tone | "auto";
  animate?: boolean;
  className?: string;
}) {
  const top = max ?? (Math.max(value, target, pace ?? 0) * 1.08 || 1);
  const at = (v: number) => `${Math.min(Math.max(v / top, 0), 1) * 100}%`;
  const resolved: Tone =
    tone !== "auto"
      ? tone
      : value > target
        ? "loss"
        : pace !== undefined && value > pace
          ? "warn"
          : "gain";
  return (
    <div className={cn("relative h-4 w-full", className)}>
      <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-glass-2">
        <span
          className={cn(
            // Privacy hides the fill and the target: together they are a ratio.
            "sensitive-shape absolute inset-y-0 left-0 origin-left rounded-full",
            animate && "animate-grow-x",
          )}
          style={{ width: at(value), background: toneVar(resolved) }}
        />
      </div>
      {pace !== undefined ? (
        <span
          className="sensitive-shape absolute top-0.5 bottom-0.5 w-0 -translate-x-1/2 border-l-2 border-dashed border-ink-3"
          style={{ left: at(pace) }}
        />
      ) : null}
      <span
        className="sensitive-shape absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-ink-1"
        style={{ left: at(target) }}
      />
    </div>
  );
}
