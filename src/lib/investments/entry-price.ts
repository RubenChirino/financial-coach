import "server-only";

import { addDays, exchangeInfo, localDay, snapToSession, zonedToUtc } from "./exchanges";
import type { LedgerListing } from "./ledger";
import { getBars, upsertBars } from "./market-store";
import { ProviderError } from "./providers/http";
import type { IntradayBar, IntradayInterval, MarketDataProvider } from "./providers/market-data";
import type { PriceSource } from "./types";

/**
 * The price a market order placed at an instant would have filled at, for
 * buys and sells recorded without a typed price.
 *
 *  - Out of hours, the instant moves to the next session's open (a weekday
 *    without a bar is a holiday, so the open of the next bar's day).
 *  - Intraday bars give the price at that time when the provider plan has
 *    them; otherwise the daily bar: its open for an order at the open, its
 *    close for an order during the session.
 *  - Raw (unadjusted) bars are on the as-executed basis, so a buy from before
 *    a split stays at the price actually paid.
 * The dialog shows the result, and the user can override time and price.
 */

const FUTURE_TOLERANCE_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
/** A holiday stretch never runs longer than this. */
const MAX_GAP_DAYS = 10;

export type EntryPriceError =
  /** The instant is in the future. */
  | "future"
  /** The next session after the instant hasn't opened yet. */
  | "not_yet_traded"
  /** No bar around that day, from storage or the provider. */
  | "no_price";

export interface EntryPrice {
  executedAt: number;
  requestedAt: number;
  snapped: boolean;
  day: string;
  price: number;
  currency: string;
  source: Exclude<PriceSource, "user">;
  /** Bar interval the price came from, for the dialog's explanation. */
  basis: "1m" | "5m" | "1h" | "open" | "close" | "quote";
}

export type EntryPriceResult =
  | { ok: true; value: EntryPrice }
  | { ok: false; error: EntryPriceError };

function intervalFor(ageMs: number): IntradayInterval | null {
  if (ageMs <= 100 * DAY_MS) return "1m";
  if (ageMs <= 500 * DAY_MS) return "5m";
  if (ageMs <= 730 * DAY_MS) return "1h";
  return null;
}

const INTERVAL_MS: Record<IntradayInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "1h": 3_600_000,
};

/** The bar containing `t`, or the first one after it (a gap in trading). */
export function barAt(
  bars: readonly IntradayBar[],
  t: number,
  intervalMs: number,
): IntradayBar | null {
  for (const bar of bars) if (bar.at + intervalMs > t) return bar;
  return null;
}

async function intradayPrice(
  listing: LedgerListing,
  provider: MarketDataProvider,
  t: number,
  now: number,
): Promise<{ price: number; at: number; basis: IntradayInterval } | null> {
  const interval = intervalFor(now - t);
  if (!interval) return null;
  const step = INTERVAL_MS[interval];
  try {
    const bars = await provider.intraday(
      listing.symbol,
      interval,
      t - step,
      Math.min(now, t + 2 * 3_600_000),
    );
    const bar = barAt(bars, t, step);
    if (!bar || !(bar.open > 0)) return null;
    // Same exchange-local day only: never a bar from the next morning.
    if (localDay(bar.at, listing.timezone) !== localDay(t, listing.timezone)) return null;
    return { price: bar.open * listing.priceScale, at: Math.max(t, bar.at), basis: interval };
  } catch (err) {
    // Plans without intraday data answer 403: fall back to daily bars.
    if (err instanceof ProviderError) return null;
    throw err;
  }
}

async function dailyBarFrom(
  listing: LedgerListing,
  provider: MarketDataProvider | null,
  day: string,
  today: string,
) {
  const range = { fromDay: day, toDay: addDays(day, MAX_GAP_DAYS) };
  let [bar] = await getBars(listing.id, range);
  if (!bar && provider) {
    try {
      const fetched = await provider.dailyBars(
        listing.symbol,
        addDays(day, -3),
        range.toDay < today ? range.toDay : today,
      );
      await upsertBars(listing.id, fetched, { scale: listing.priceScale });
      [bar] = await getBars(listing.id, range);
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
    }
  }
  return bar ?? null;
}

export async function resolveEntryPrice(
  listing: LedgerListing,
  requestedAt: number,
  options: { provider?: MarketDataProvider | null; now?: number } = {},
): Promise<EntryPriceResult> {
  const now = options.now ?? Date.now();
  const provider = options.provider ?? null;
  if (requestedAt > now + FUTURE_TOLERANCE_MS) return { ok: false, error: "future" };

  const snap = snapToSession(listing.exchange, requestedAt);
  if (snap.atMs > now) return { ok: false, error: "not_yet_traded" };
  const tz = listing.timezone;
  const today = localDay(now, tz);
  const base = { requestedAt, currency: listing.quoteCurrency };

  if (provider) {
    const intraday = await intradayPrice(listing, provider, snap.atMs, now);
    if (intraday) {
      return {
        ok: true,
        value: {
          ...base,
          executedAt: intraday.at,
          snapped: snap.snapped,
          day: snap.day,
          price: intraday.price,
          source: "intraday",
          basis: intraday.basis,
        },
      };
    }
  }

  const bar = await dailyBarFrom(listing, provider, snap.day, today);
  if (!bar) {
    // Today, before the daily bar exists: the delayed quote is the best price.
    const quoteFresh =
      listing.lastPrice !== null &&
      listing.lastPriceAt !== null &&
      localDay(listing.lastPriceAt.getTime(), tz) === snap.day;
    if (snap.day === today && quoteFresh) {
      return {
        ok: true,
        value: {
          ...base,
          executedAt: snap.atMs,
          snapped: snap.snapped,
          day: snap.day,
          price: listing.lastPrice as number,
          source: "intraday",
          basis: "quote",
        },
      };
    }
    return { ok: false, error: "no_price" };
  }

  // A holiday moved the fill to the next trading day's open.
  const holiday = bar.day !== snap.day;
  const open = exchangeInfo(listing.exchange)?.open;
  const atOpen = snap.snapped || holiday;
  return {
    ok: true,
    value: {
      ...base,
      executedAt: holiday && open ? zonedToUtc(bar.day, open, tz) : snap.atMs,
      snapped: atOpen,
      day: bar.day,
      price: atOpen ? (bar.open ?? bar.close) : bar.close,
      source: bar.source === "manual" ? "manual_bar" : "daily",
      basis: atOpen && bar.open !== null ? "open" : "close",
    },
  };
}
