"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

/** ECB reference rates: units of each currency per one EUR (`EUR` is 1). */
export type RateMap = Record<string, number>;

interface CurrencyState {
  /** Currently displayed currency (ISO 4217). */
  displayCurrency: string;
  /** Every ECB rate, EUR-based. Empty until loaded: nothing converts yet. */
  rates: RateMap;
  /** Whether the rates are being fetched. */
  fetching: boolean;
  /** Set the displayed currency, loading the rates if they aren't yet. */
  setDisplayCurrency: (currency: string) => Promise<void>;
  /** Fetch the rates once per page load (a no-op once they're in). */
  loadRates: () => Promise<void>;
}

export const useCurrencyStore = create<CurrencyState>()(
  persist(
    (set, get) => ({
      displayCurrency: "EUR",
      rates: {},
      fetching: false,

      async setDisplayCurrency(currency: string) {
        set({ displayCurrency: currency });
        await get().loadRates();
      },

      async loadRates() {
        const { rates, fetching } = get();
        if (fetching || Object.keys(rates).length > 1) return;
        set({ fetching: true });
        try {
          const res = await fetch("/api/exchange-rate");
          if (!res.ok) throw new Error("rate fetch failed");
          const data = (await res.json()) as { rates?: RateMap };
          set({ rates: { ...data.rates, EUR: 1 }, fetching: false });
        } catch {
          // Keep amounts in their own currency on error; don't crash the UI.
          set({ fetching: false });
        }
      },
    }),
    {
      name: "coin-currency-display",
      // Only persist the selection, not the rates (re-fetched on next load).
      partialize: (s) => ({ displayCurrency: s.displayCurrency }),
    },
  ),
);

/**
 * `cents` in `from` expressed in `to`, crossing through EUR (the ECB only
 * publishes EUR-based rates). Null when either rate is unknown.
 */
export function convertCents(
  cents: number,
  from: string,
  to: string,
  rates: RateMap,
): number | null {
  const f = from.toUpperCase();
  const t = to.toUpperCase();
  if (f === t) return cents;
  const fromRate = f === "EUR" ? 1 : rates[f];
  const toRate = t === "EUR" ? 1 : rates[t];
  if (!fromRate || !toRate) return null;
  return (cents * toRate) / fromRate;
}

export interface ConvertFmtOptions {
  /** Intl sign display: "always" renders +€x for positives. Default "auto". */
  signDisplay?: "auto" | "always" | "exceptZero" | "never";
  /** Round to whole units (KPI-style "€1,495" instead of "€1,495.00"). */
  round?: boolean;
}

export function formatCents(
  cents: number,
  currency: string,
  intlLocale: string,
  opts?: ConvertFmtOptions,
): string {
  return new Intl.NumberFormat(intlLocale, {
    style: "currency",
    currency,
    signDisplay: opts?.signDisplay ?? "auto",
    ...(opts?.round ? { maximumFractionDigits: 0 } : {}),
  }).format(cents / 100);
}

/**
 * Hook: returns a formatter bound to the current display-currency selection.
 * `fmt(cents, fromCurrency, opts?)` converts a stored amount to the selected
 * display currency (live ECB rate) and formats it for the given locale.
 * Components using it re-render automatically when the user flips the EUR/USD
 * toggle.
 */
export function useConvertedFmt(
  intlLocale: string,
): (cents: number, fromCurrency: string, opts?: ConvertFmtOptions) => string {
  const displayCurrency = useCurrencyStore((s) => s.displayCurrency);
  const rates = useCurrencyStore((s) => s.rates);
  return (cents, fromCurrency, opts) =>
    convertAndFormat(cents, fromCurrency, intlLocale, displayCurrency, rates, opts);
}

/**
 * Convert a cents value from its own currency to the selected display
 * currency, then format it. While the rates are unknown (still loading, or
 * offline) the amount is shown in its own currency rather than mislabelled.
 *
 * @param cents  Raw amount in the smallest unit (e.g. EUR cents).
 * @param fromCurrency  ISO code of the stored currency (e.g. "EUR").
 * @param intlLocale  BCP 47 locale string used for number formatting.
 */
export function convertAndFormat(
  cents: number,
  fromCurrency: string,
  intlLocale: string,
  displayCurrency: string,
  rates: RateMap,
  opts?: ConvertFmtOptions,
): string {
  const converted = convertCents(cents, fromCurrency, displayCurrency, rates);
  return converted === null
    ? formatCents(cents, fromCurrency.toUpperCase(), intlLocale, opts)
    : formatCents(converted, displayCurrency, intlLocale, opts);
}
