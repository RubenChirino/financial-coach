import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

/**
 * A ring that fills clockwise from 12 o'clock: transactions reviewed, a bank
 * consent's days left. `value` is a ratio, clamped to 0–1. Decorative: say
 * the figure in `children` or next to it.
 */
export function ProgressRing({
  value,
  size = 56,
  thickness = 6,
  tone = "hub",
  className,
  children,
}: {
  value: number;
  size?: number;
  thickness?: number;
  tone?: Tone;
  className?: string;
  children?: ReactNode;
}) {
  const ratio = Math.min(Math.max(value, 0), 1);
  const r = 50 - (thickness / size) * 50;
  const stroke = (thickness / size) * 100;
  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }}>
      <svg
        viewBox="0 0 100 100"
        className="size-full -rotate-90"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx={50} cy={50} r={r} fill="none" stroke="var(--glass-3)" strokeWidth={stroke} />
        {ratio > 0 ? (
          <circle
            cx={50}
            cy={50}
            r={r}
            fill="none"
            stroke={toneVar(tone)}
            strokeWidth={stroke}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${ratio * 100} 100`}
            className="transition-[stroke-dasharray] duration-(--dur-4) ease-tide"
          />
        ) : null}
      </svg>
      {children ? (
        <div className="absolute inset-0 flex items-center justify-center text-center">
          {children}
        </div>
      ) : null}
    </div>
  );
}
