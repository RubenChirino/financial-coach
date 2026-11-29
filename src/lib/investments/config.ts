import "server-only";

import { env } from "@/lib/env";
import { EodhdProvider } from "./providers/eodhd";
import type { MarketDataProvider } from "./providers/market-data";

/**
 * Whether the Investments tool exists in this installation: on in local mode,
 * off in hosted mode (AUTH_MODE=oauth) unless INVEST_ENABLED=on.
 */
export function investEnabled(): boolean {
  const e = env();
  if (e.INVEST_ENABLED) return e.INVEST_ENABLED === "on";
  return e.AUTH_MODE === "local";
}

function marketDataKey(): string | null {
  const key = env().EODHD_API_KEY?.trim();
  return key ? key : null;
}

let cached: MarketDataProvider | null | undefined;

/** The configured market data provider, or null in manual-price mode (no key). */
export function marketData(): MarketDataProvider | null {
  if (cached === undefined) {
    const key = marketDataKey();
    cached = key ? new EodhdProvider(key) : null;
  }
  return cached;
}
