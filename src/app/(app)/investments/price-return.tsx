"use client";

import { useTranslations } from "next-intl";
import { fmtPct, pnlColor } from "./format";

interface Props {
  pct: number | null;
  currency: string;
  home: string;
  intlLocale: string;
  className?: string;
}

/**
 * A foreign holding's return in its own currency, without fees or currency
 * moves: the figure broker apps show, next to the real gain in `home`.
 * Nothing for holdings quoted in the home currency.
 */
export function PriceReturn({ pct, currency, home, intlLocale, className }: Props) {
  const t = useTranslations("investments.ui.portfolio");
  if (pct === null || currency === home) return null;
  return (
    <span
      className={`block tabular-nums text-[color:var(--text-tertiary)] ${className ?? ""}`}
      title={t("priceReturnHint", { currency, home })}
    >
      {t("inCurrency", { currency })}{" "}
      <span style={{ color: pnlColor(pct) }}>{fmtPct(pct, intlLocale)}</span>
    </span>
  );
}
