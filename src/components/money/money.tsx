"use client";

import { useTranslations } from "next-intl";
import { convertCents, useCurrencyStore } from "@/lib/currency/store";
import { type MoneyParts, moneyParts } from "@/lib/format/money-parts";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { cn } from "@/lib/utils";

export interface MoneyValueOptions {
  cents: number;
  /** The currency the amount is stored in. */
  currency: string;
  intlLocale: string;
  /** Show it in the display currency the user picked (default), or as stored. */
  convert?: boolean;
  signDisplay?: "auto" | "always" | "exceptZero" | "never";
  /** Whole units only ("€1,495"). */
  round?: boolean;
}

/**
 * The amount as it will be shown: converted to the selected display currency
 * at the live rate when asked and when the rate is known (otherwise left in
 * its own currency rather than mislabelled), then split into parts.
 */
export function useMoneyParts({
  cents,
  currency,
  intlLocale,
  convert = true,
  signDisplay,
  round,
}: MoneyValueOptions): MoneyParts {
  const displayCurrency = useCurrencyStore((s) => s.displayCurrency);
  const rates = useCurrencyStore((s) => s.rates);
  const stored = currency.toUpperCase();
  const converted = convert ? convertCents(cents, stored, displayCurrency, rates) : null;
  const [value, ccy] = converted === null ? [cents, stored] : [converted, displayCurrency];
  return moneyParts(Math.round(value), ccy, intlLocale, {
    signDisplay,
    fractionDigits: round ? 0 : undefined,
  });
}

export function joinParts(p: MoneyParts): string {
  return p.lead + p.major + p.minor + p.trail;
}

/**
 * Every amount in the app: follows the EUR/USD display toggle and the privacy
 * switch (blurred, and read out as "Amount hidden"), with tabular digits.
 * `minor` draws the decimals and a trailing currency small: 1.044,30 €.
 */
export function Money({
  minor = false,
  prefix,
  suffix,
  className,
  ...value
}: MoneyValueOptions & {
  minor?: boolean;
  /** Text kept inside the blur, e.g. "≈ " or "/mo". */
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const t = useTranslations("common.a11y");
  const parts = useMoneyParts(value);
  const [hidden] = usePrivacy();
  return (
    <>
      <span
        className={cn("sensitive figure", hidden && "balance-hidden", className)}
        aria-hidden={hidden || undefined}
      >
        {prefix}
        {minor ? (
          <>
            {parts.lead}
            {parts.major}
            <span className="money-minor">
              {parts.minor}
              {parts.trail}
            </span>
          </>
        ) : (
          joinParts(parts)
        )}
        {suffix}
      </span>
      {hidden ? <span className="sr-only">{t("hiddenAmount")}</span> : null}
    </>
  );
}
