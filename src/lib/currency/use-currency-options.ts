"use client";

import { useLocale } from "next-intl";
import { useMemo, useSyncExternalStore } from "react";
import { ACCOUNT_CURRENCIES } from "./codes";

export type CurrencyOption = { code: string; label: string };

/**
 * "USD — US Dollar" for each of `codes` in `locale`, or just "USD" when
 * `withNames` is false or the runtime has no name for the code.
 */
export function currencyOptions(
  codes: readonly string[],
  locale: string,
  withNames: boolean,
): CurrencyOption[] {
  let names: Intl.DisplayNames | null = null;
  if (withNames) {
    try {
      names = new Intl.DisplayNames([locale], { type: "currency" });
    } catch {
      names = null;
    }
  }
  return codes.map((code) => {
    const name = names?.of(code);
    return { code, label: name && name !== code ? `${code} — ${name}` : code };
  });
}

const subscribe = () => () => {};

/**
 * "USD — US Dollar" for each of `codes` (by default, the ones the app can
 * convert), in the UI language.
 *
 * The names come from the runtime's ICU data, and Node's and each browser's
 * differ (Node names the newer codes such as SLE or ZWG, some browsers
 * don't). So the server render and hydration show codes only, and their text
 * matches; React then re-renders with the browser's names. A form mounted
 * after hydration (a dialog) gets the names on its first render.
 */
export function useCurrencyOptions(
  codes: readonly string[] = ACCOUNT_CURRENCIES,
): CurrencyOption[] {
  const locale = useLocale();
  const withNames = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return useMemo(() => currencyOptions(codes, locale, withNames), [locale, codes, withNames]);
}
