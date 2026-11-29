"use client";

import { useEffect } from "react";
import { useCurrencyStore } from "@/lib/currency/store";

/**
 * Invisible initializer that loads the ECB rates on mount, so amounts held in
 * any currency (a USD account, a GBP transaction) convert to the selected
 * display currency.
 *
 * Mount this once near the top of the layout.
 */
export function CurrencyInitializer() {
  const loadRates = useCurrencyStore((s) => s.loadRates);

  useEffect(() => {
    void loadRates();
  }, [loadRates]);

  return null;
}
