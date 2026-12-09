"use client";

import { Money } from "@/components/money/money";

/**
 * Predictions-page amount: converts to the selected display currency and
 * keeps the page's visual sign conventions ("+", "−") and suffixes ("/mo")
 * around the number, inside the privacy blur.
 */
export function PredAmount({
  cents,
  currency,
  intlLocale,
  prefix = "",
  suffix = "",
  className,
}: {
  cents: number;
  currency: string;
  intlLocale: string;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  return (
    <Money
      cents={cents}
      currency={currency}
      intlLocale={intlLocale}
      prefix={prefix}
      suffix={suffix}
      className={className}
    />
  );
}
