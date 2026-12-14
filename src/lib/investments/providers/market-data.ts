/**
 * Provider-neutral market data shapes. Prices are in the provider's units;
 * the market store applies the listing's `price_scale` on ingest.
 */

export interface DailyBar {
  /** Exchange-local trading day, "YYYY-MM-DD". */
  day: string;
  open: number | null;
  high: number | null;
  low: number | null;
  /** Raw close as traded (not adjusted for later splits or dividends). */
  close: number;
  volume: number | null;
}

export interface IntradayBar {
  /** Bar start, UTC epoch ms. */
  at: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export type IntradayInterval = "1m" | "5m" | "1h";

export interface Quote {
  symbol: string;
  price: number;
  /** Provider timestamp of the price, UTC epoch ms. */
  at: number;
  previousClose: number | null;
}

export interface SplitEvent {
  exDate: string;
  /** "4/1" → numerator 4 (new units), denominator 1 (old units). */
  numerator: number;
  denominator: number;
}

export interface DividendEvent {
  exDate: string;
  /** Cash per unit as paid at the time, not adjusted for later splits. */
  amountPerUnit: number;
  currency: string | null;
  payDate: string | null;
}

export interface SymbolMatch {
  /** Provider symbol in `CODE.EXCHANGE` form. */
  symbol: string;
  code: string;
  exchange: string;
  name: string;
  /** Provider's instrument type ("Common Stock", "ETF", "FUND", "INDEX"…). */
  type: string;
  country: string | null;
  currency: string | null;
  isin: string | null;
}

/** The provider's own count of today's calls (EODHD `/api/user`). */
export interface ProviderUsage {
  /** Calls spent on `day`; null when the provider didn't say. */
  used: number | null;
  /** Calls allowed per day. */
  dailyLimit: number;
  /** Extra purchased calls left, spent after the daily allowance. */
  extra: number;
  /** The day `used` counts (the provider's day, UTC); null when unknown. */
  day: string | null;
}

/** Symbols one quotes request carries (EODHD accepts more; small batches fail less). */
export const QUOTES_PER_REQUEST = 15;

export interface MarketDataProvider {
  readonly id: string;
  /**
   * Names the account whose daily calls are spent, without revealing its key:
   * runs on the same account share one count (`budget.ts`).
   */
  readonly account?: string;
  /** Today's usage, when the provider reports it (free of charge). Null when it can't tell. */
  usage?(): Promise<ProviderUsage | null>;
  /** Daily bars between two exchange-local days (inclusive), ascending. */
  dailyBars(symbol: string, fromDay: string, toDay?: string): Promise<DailyBar[]>;
  /** Intraday bars between two instants, ascending. Empty when the plan or market has none. */
  intraday(
    symbol: string,
    interval: IntradayInterval,
    fromMs: number,
    toMs: number,
  ): Promise<IntradayBar[]>;
  /** Latest (delayed) quotes, keyed by symbol. Symbols without data are absent. */
  quotes(symbols: readonly string[]): Promise<Map<string, Quote>>;
  splits(symbol: string, fromDay?: string): Promise<SplitEvent[]>;
  dividends(symbol: string, fromDay?: string): Promise<DividendEvent[]>;
  search(query: string): Promise<SymbolMatch[]>;
}
