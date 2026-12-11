"use client";

import { useLocale } from "next-intl";
import { useMemo } from "react";
import { ACCOUNT_CURRENCIES } from "./codes";

/** "USD — US Dollar" for each currency the app can convert, in the UI language. */
export function useCurrencyOptions(): { code: string; label: string }[] {
  const locale = useLocale();
  return useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale], { type: "currency" });
    } catch {
      names = null;
    }
    return ACCOUNT_CURRENCIES.map((code) => {
      const name = names?.of(code);
      return { code, label: name && name !== code ? `${code} — ${name}` : code };
    });
  }, [locale]);
}
