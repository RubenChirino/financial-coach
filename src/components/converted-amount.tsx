"use client";

import {
  convertAndFormat,
  convertCents,
  formatCents,
  useCurrencyStore,
} from "@/lib/currency/store";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { cn } from "@/lib/utils";

/**
 * Renders a monetary amount, converting from its stored currency to the
 * currently selected display currency using the live ECB rate. Honours privacy
 * mode (blur) like `PrivacyAmount`. Drop-in replacement for pre-formatted
 * amount strings on server-rendered pages: pass raw cents + stored currency.
 *
 * @param cents        Amount in the smallest unit (e.g. euro-cents).
 * @param currency     ISO 4217 code of the stored currency (e.g. "EUR").
 * @param intlLocale   BCP 47 locale (e.g. "es-ES", "en-US") for formatting.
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
  const displayCurrency = useCurrencyStore((s) => s.displayCurrency);
  const rates = useCurrencyStore((s) => s.rates);
  const [privacy] = usePrivacy();

  const formatted = convertAndFormat(cents, currency, intlLocale, displayCurrency, rates, {
    signDisplay,
    round,
  });

  return (
    <span
      className={cn("sensitive", privacy && "balance-hidden", className)}
      aria-hidden={privacy || undefined}
    >
      {formatted}
    </span>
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
  const [privacy] = usePrivacy();
  const ccy = currency.toUpperCase();
  const converted =
    ccy === displayCurrency ? null : convertCents(cents, ccy, displayCurrency, rates);

  return (
    <span className={cn("inline-flex flex-col items-end", className)}>
      <span
        className={cn("sensitive", privacy && "balance-hidden")}
        aria-hidden={privacy || undefined}
      >
        {formatCents(cents, ccy, intlLocale)}
      </span>
      {converted !== null ? (
        <span
          className={cn(
            "text-[11px] font-normal text-[color:var(--text-tertiary)]",
            privacy && "balance-hidden",
            hintClassName,
          )}
          aria-hidden={privacy || undefined}
        >
          ≈ {formatCents(converted, displayCurrency, intlLocale)}
        </span>
      ) : null}
    </span>
  );
}
