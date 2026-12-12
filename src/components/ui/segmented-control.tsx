"use client";

import type { LucideIcon } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/utils";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** What a screen reader says instead of a terse label ("Past week" for "1W"). */
  spokenLabel?: string;
  Icon?: LucideIcon;
}

/**
 * Pick one of a few options in place: "Overview / Focus", "1W 1M 3M YTD 1Y
 * ALL", "Broker / Asset / Robo". Real radio inputs underneath, so the browser
 * gives it one Tab stop and arrow-key selection, and it posts in forms when
 * given a `name`.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  name,
  size = "md",
  disabled = false,
  className,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** What is being chosen, for screen readers. */
  label: string;
  /** Form field name; one is generated when left out. */
  name?: string;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
}) {
  const auto = useId();
  const group = name ?? auto;
  return (
    <fieldset
      disabled={disabled}
      className={cn(
        "m-0 inline-flex min-w-0 items-center gap-0.5 rounded-full border border-stroke bg-nest p-0.5 disabled:opacity-60",
        className,
      )}
    >
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="relative">
          <input
            type="radio"
            name={group}
            value={o.value}
            checked={o.value === value}
            onChange={() => onChange(o.value)}
            aria-label={o.spokenLabel}
            className="peer sr-only"
          />
          <span
            className={cn(
              "inline-flex cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold text-ink-2 transition-colors duration-(--dur-1) hover:text-ink-1 peer-checked:bg-glass-3 peer-checked:text-ink-1 peer-checked:shadow-glass peer-focus-visible:ring-2 peer-focus-visible:ring-brand [&_svg]:size-4",
              size === "md" ? "h-8 px-3.5 text-subhead" : "h-7 px-2.5 text-caption",
            )}
          >
            {o.Icon ? <o.Icon aria-hidden /> : null}
            {o.label}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
