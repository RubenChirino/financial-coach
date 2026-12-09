"use client";

import { Money } from "@/components/money/money";
import { convertCents, useCurrencyStore } from "@/lib/currency/store";
import { cn } from "@/lib/utils";

/**
 * An amount converted from its stored currency to the selected display
 * currency at the live ECB rate, honouring privacy. Now a thin wrapper over
 * the kit's <Money>; kept so existing callers don't change.
 *
 * @param cents        Amount in the smallest unit (e.g. euro-cents).
 * @param currency     ISO 4217 code of the stored currency (e.g. "EUR").
 * @param intlLocale   BCP 47 locale (e.g. "es-ES", "en-GB") for formatting.
 * @param signDisplay  Intl sign display; "always" renders +€x for positives.
 * @param round        Round to whole units (KPI-style "€1,495").
 */
export function ConvertedAmount({
  cents,
  currency,
  intlLocale,
  signDisplay,
  round,
  className,
}: {
  cents: number;
  currency: string;
  intlLocale: string;
  signDisplay?: "auto" | "always" | "exceptZero" | "never";
  round?: boolean;
  className?: string;
}) {
  return (
    <Money
      cents={cents}
      currency={currency}
      intlLocale={intlLocale}
      signDisplay={signDisplay}
      round={round}
      className={className}
    />
  );
}

/**
 * An account's balance in the account's own currency (what the bank shows),
 * with its value in the selected display currency underneath when the two
 * differ: "$1,200.00" over "≈ €1,104.00".
 */
export function AccountBalance({
  cents,
  currency,
  intlLocale,
  className,
  hintClassName,
}: {
  cents: number;
  currency: string;
  intlLocale: string;
  className?: string;
  hintClassName?: string;
}) {
  const displayCurrency = useCurrencyStore((s) => s.displayCurrency);
  const rates = useCurrencyStore((s) => s.rates);
  const ccy = currency.toUpperCase();
  // Only when it differs and both rates are known, so the hint is never a
  // copy of the balance in the same currency.
  const showHint =
    ccy !== displayCurrency && convertCents(cents, ccy, displayCurrency, rates) !== null;
  return (
    <span className={cn("inline-flex flex-col items-end", className)}>
      <Money cents={cents} currency={ccy} intlLocale={intlLocale} convert={false} />
      {showHint ? (
        <Money
          cents={cents}
          currency={ccy}
          intlLocale={intlLocale}
          prefix="≈ "
          className={cn("text-caption font-normal text-ink-3", hintClassName)}
        />
      ) : null}
    </span>
  );
}
