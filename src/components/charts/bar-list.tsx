import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

export interface BarListItem {
  key: string;
  label: ReactNode;
  value: number;
  /** The figure shown on the right, usually a `Money`. */
  display?: ReactNode;
  tone?: Tone;
  href?: string;
  /** Small text under the label. */
  sub?: ReactNode;
}

/**
 * Ranked horizontal bars: top merchants, cost per subscription, impact per
 * opportunity. Label and figure sit above each bar, so long names never get
 * squeezed on a phone. With negative values the bars grow either side of a
 * centre line.
 */
export function BarList({
  items,
  tone = "hub",
  max,
  animate = true,
  className,
}: {
  items: readonly BarListItem[];
  tone?: Tone;
  /** Scale end; defaults to the largest value. */
  max?: number;
  animate?: boolean;
  className?: string;
}) {
  const diverging = items.some((i) => i.value < 0);
  const top = max ?? Math.max(1e-9, ...items.map((i) => Math.abs(i.value)));
  return (
    <ul className={cn("m-0 list-none space-y-3 p-0", className)}>
      {items.map((item) => {
        const share = Math.min(Math.abs(item.value) / top, 1);
        const color = toneVar(item.tone ?? tone);
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-subhead">
              <span className="min-w-0 truncate text-ink-1">{item.label}</span>
              {item.display !== undefined ? (
                <span className="shrink-0 font-semibold text-ink-1 tnum">{item.display}</span>
              ) : null}
            </div>
            {item.sub ? <div className="text-caption text-ink-3">{item.sub}</div> : null}
            <div className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-glass-2">
              {diverging ? (
                <span className="absolute inset-y-0 left-1/2 w-px bg-stroke-strong" />
              ) : null}
              <span
                // Its length is an amount: hidden in privacy mode, like the figure.
                className={cn(
                  "sensitive-shape absolute inset-y-0 rounded-full",
                  animate && "animate-grow-x",
                  diverging && item.value < 0 ? "origin-right" : "origin-left",
                )}
                style={
                  diverging
                    ? item.value < 0
                      ? { right: "50%", width: `${share * 50}%`, background: color }
                      : { left: "50%", width: `${share * 50}%`, background: color }
                    : { left: 0, width: `${share * 100}%`, background: color }
                }
              />
            </div>
          </>
        );
        return (
          <li key={item.key}>
            {item.href ? (
              <Link
                href={item.href}
                className="-mx-2 block rounded-control px-2 py-1 transition-colors hover:bg-glass-2 focus-visible:outline-2 focus-visible:outline-brand"
              >
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}
