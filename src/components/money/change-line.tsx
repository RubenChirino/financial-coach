"use client";

import { deltaDirection } from "@/lib/format/percent";
import { cn } from "@/lib/utils";
import { Delta } from "./delta";
import { Money } from "./money";

/**
 * The line under a hero figure: "+112,30 € ▲ 8,90 % today". The amount is
 * signed and coloured with the change; the period words come from the page.
 */
export function ChangeLine({
  cents,
  currency,
  ratio,
  intlLocale,
  period,
  className,
}: {
  /** The change in money, signed. */
  cents: number;
  currency: string;
  /** The change as a ratio, or null when it can't be worked out (a zero baseline). */
  ratio: number | null;
  intlLocale: string;
  /** "today", "this month", "since you started". */
  period?: string;
  className?: string;
}) {
  // The percentage decides the colour; with none, the amount's own sign does.
  const dir =
    ratio !== null ? deltaDirection(ratio, 2) : cents > 0 ? "up" : cents < 0 ? "down" : "flat";
  return (
    <span className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 text-callout", className)}>
      <Money
        cents={cents}
        currency={currency}
        intlLocale={intlLocale}
        signDisplay="exceptZero"
        className={cn(
          "font-semibold",
          dir === "up" && "text-gain",
          dir === "down" && "text-loss",
          dir === "flat" && "text-ink-2",
        )}
      />
      <Delta ratio={ratio} intlLocale={intlLocale} digits={2} />
      {period ? <span className="text-ink-3">{period}</span> : null}
    </span>
  );
}
