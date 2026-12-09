"use client";

import { useTranslations } from "next-intl";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { cn } from "@/lib/utils";
import { joinParts, type MoneyValueOptions, useMoneyParts } from "./money";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/** One digit as a column of 0–9 that slides to the right one (an odometer). */
function DigitColumn({ digit }: { digit: number }) {
  return (
    <span className="relative inline-block h-[1em] overflow-hidden leading-none">
      {/* Holds the width: digits are tabular, so every column is as wide as a 0. */}
      <span className="invisible">0</span>
      <span
        className="absolute inset-x-0 top-0 flex flex-col transition-[translate] duration-(--dur-tide) ease-spring"
        style={{ translate: `0 -${digit}em` }}
      >
        {DIGITS.map((d) => (
          <span key={d} className="block h-[1em] leading-none">
            {d}
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * The big figure at the top of a hub: "12.044,30 €" in the hero size, the
 * decimals small, digits that roll to a new value (still under reduced
 * motion). Screen readers get the plain amount once, not ten digits a column.
 */
export function HeroAmount({ className, ...value }: MoneyValueOptions & { className?: string }) {
  const t = useTranslations("common.a11y");
  const parts = useMoneyParts(value);
  const [hidden] = usePrivacy();
  // Key columns by their place from the right, so units stay units when the
  // number gains a digit and each column slides instead of remounting.
  const chars = [...parts.major];
  return (
    <span className={cn("figure flex w-fit items-baseline text-hero text-ink-1", className)}>
      <span className="sr-only">{hidden ? t("hiddenAmount") : joinParts(parts)}</span>
      <span
        aria-hidden
        className={cn("sensitive inline-flex items-baseline", hidden && "balance-hidden")}
      >
        {parts.lead ? <span>{parts.lead}</span> : null}
        {chars.map((ch, i) => {
          const place = chars.length - i;
          return /\d/.test(ch) ? (
            <DigitColumn key={`d${place}`} digit={Number(ch)} />
          ) : (
            <span key={`s${place}`}>{ch}</span>
          );
        })}
        <span className="money-minor">
          {parts.minor}
          {parts.trail}
        </span>
      </span>
    </span>
  );
}
