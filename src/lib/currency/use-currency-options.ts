"use client";

import { useLocale } from "next-intl";
import { useMemo } from "react";
import { ACCOUNT_CURRENCIES } from "./codes";

/**
 * "USD — US Dollar" for each of `codes` (by default, the ones the app can
 * convert), in the UI language.
 */
export function useCurrencyOptions(
  codes: readonly string[] = ACCOUNT_CURRENCIES,
): { code: string; label: string }[] {
  const locale = useLocale();
  return useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale], { type: "currency" });
    } catch {
      names = null;
    }
    return codes.map((code) => {
      const name = names?.of(code);
      return { code, label: name && name !== code ? `${code} — ${name}` : code };
    });
  }, [locale, codes]);
}
