"use client";

import { useTranslations } from "next-intl";
import { convertCents, type RateMap, useCurrencyStore } from "@/lib/currency/store";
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
 * The amount as it will be shown: converted to `displayCurrency` at `rates`
 * when asked and when the rate is known (otherwise left in its own currency
 * rather than mislabelled), then split into parts. The converted value goes
 * to Intl unrounded, so it is rounded once, to the precision shown.
 */
export function moneyValueParts(
  { cents, currency, intlLocale, convert = true, signDisplay, round }: MoneyValueOptions,
  displayCurrency: string,
  rates: RateMap,
): MoneyParts {
  const stored = currency.toUpperCase();
  const converted = convert ? convertCents(cents, stored, displayCurrency, rates) : null;
  const [value, ccy] = converted === null ? [cents, stored] : [converted, displayCurrency];
  return moneyParts(value, ccy, intlLocale, {
    signDisplay,
    fractionDigits: round ? 0 : undefined,
  });
}

/** `moneyValueParts` with the display currency and rates the user has now. */
export function useMoneyParts(options: MoneyValueOptions): MoneyParts {
  const displayCurrency = useCurrencyStore((s) => s.displayCurrency);
  const rates = useCurrencyStore((s) => s.rates);
  return moneyValueParts(options, displayCurrency, rates);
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
