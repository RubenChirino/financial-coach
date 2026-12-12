import { ProviderError } from "./http";
import type { MarketDataProvider, ProviderUsage } from "./market-data";

/**
 * A call budget for one refresh run, so a run never spends the provider's
 * daily quota down to nothing (EODHD Free allows 20 calls a day; a spent
 * quota answers 402 to every later request, page opens included).
 *
 * The budget is what the provider says is left today (`usage()`, free of
 * charge), minus a reserve kept for page opens and the price job. Every call
 * is charged before it is made; one the budget can't cover fails with
 * `rate_limited`, which callers already treat as "stop for now". When the
 * provider can't report usage, there is no budget and calls go through as
 * before: the provider's own 402 is the limit then.
 */

/** Calls each method costs, as EODHD publishes them; quotes cost one per symbol. */
export const CALL_COST = {
  dailyBars: 1,
  splits: 1,
  dividends: 1,
  search: 1,
  intraday: 5,
} as const;

/** Share of the daily limit left untouched for interactive use. */
export const RESERVE_SHARE = 0.1;
/** Never fewer calls than this in reserve (Free: 2 of 20). */
export const MIN_RESERVE = 2;
/**
 * A daily limit at or under this is a small plan (EODHD Free: 20). There,
 * delayed quotes would spend the day on a few symbols, so none are fetched
 * (holdings are valued at the last close), daily bars are fetched only once
 * a new session has closed, and the rest of the universe is refreshed in
 * rotation, stalest first (`refresh.ts`).
 */
export const SMALL_PLAN_LIMIT = 1_000;

export class CallBudget {
  private spent = 0;

  constructor(
    private remaining: number,
    /** The provider's daily limit; null when unknown. */
    readonly dailyLimit: number | null = null,
  ) {}

  /** A plan too small for quotes and daily refreshes of everything. */
  get smallPlan(): boolean {
    return this.dailyLimit !== null && this.dailyLimit <= SMALL_PLAN_LIMIT;
  }

  get left(): number {
    return this.remaining;
  }

  get used(): number {
    return this.spent;
  }

  canAfford(cost: number): boolean {
    return cost <= this.remaining;
  }

  /** Charges `cost` calls, or throws `rate_limited` without charging anything. */
  take(cost: number, what: string): void {
    if (cost > this.remaining) {
      throw new ProviderError(
        "rate_limited",
        `the day's market data budget is spent (needed ${cost} for ${what}, ${this.remaining} left)`,
      );
    }
    this.remaining -= cost;
    this.spent += cost;
  }
}

/**
 * Calls a run may spend, from the provider's usage: today's allowance plus
 * extra calls, minus what was spent today (a counter dated another day has
 * reset) and the reserve. Null when usage is unknown.
 */
export function callsAvailable(usage: ProviderUsage | null, todayUtc: string): number | null {
  if (!usage || usage.dailyLimit <= 0) return null;
  const used = usage.day === null || usage.day === todayUtc ? usage.used : 0;
  const reserve = Math.max(MIN_RESERVE, Math.ceil(usage.dailyLimit * RESERVE_SHARE));
  return Math.max(0, usage.dailyLimit + usage.extra - used - reserve);
}

const budgets = new WeakMap<MarketDataProvider, CallBudget>();

/** The budget a provider from `withBudget` charges; null for a plain provider. */
export function budgetOf(provider: MarketDataProvider): CallBudget | null {
  return budgets.get(provider) ?? null;
}

/** `provider` with every call charged to `budget` first (a refused call rejects). */
export function withBudget(provider: MarketDataProvider, budget: CallBudget): MarketDataProvider {
  const wrapped: MarketDataProvider = {
    id: provider.id,
    usage: provider.usage
      ? () => (provider.usage as () => Promise<ProviderUsage | null>)()
      : undefined,
    async dailyBars(symbol, fromDay, toDay) {
      budget.take(CALL_COST.dailyBars, `${symbol} history`);
      return provider.dailyBars(symbol, fromDay, toDay);
    },
    async intraday(symbol, interval, fromMs, toMs) {
      budget.take(CALL_COST.intraday, `${symbol} intraday`);
      return provider.intraday(symbol, interval, fromMs, toMs);
    },
    async quotes(symbols) {
      const distinct = [...new Set(symbols)];
      budget.take(distinct.length, "quotes");
      return provider.quotes(distinct);
    },
    async splits(symbol, fromDay) {
      budget.take(CALL_COST.splits, `${symbol} splits`);
      return provider.splits(symbol, fromDay);
    },
    async dividends(symbol, fromDay) {
      budget.take(CALL_COST.dividends, `${symbol} dividends`);
      return provider.dividends(symbol, fromDay);
    },
    async search(query) {
      budget.take(CALL_COST.search, "search");
      return provider.search(query);
    },
  };
  budgets.set(wrapped, budget);
  return wrapped;
}

export interface BudgetedProvider {
  provider: MarketDataProvider;
  /** Null when the provider doesn't report usage: no budget applies. */
  budget: CallBudget | null;
}

/**
 * The provider for one run, wrapped in today's budget when usage is known.
 * A provider that already charges a budget is returned as it is, so nested
 * refreshes share one budget.
 */
export async function budgeted(
  provider: MarketDataProvider,
  now: number,
): Promise<BudgetedProvider> {
  const existing = budgetOf(provider);
  if (existing) return { provider, budget: existing };
  let usage: ProviderUsage | null = null;
  try {
    usage = provider.usage ? await provider.usage() : null;
  } catch {
    // Usage is a courtesy: without it the provider's own limit applies.
    usage = null;
  }
  const available = callsAvailable(usage, new Date(now).toISOString().slice(0, 10));
  if (available === null) return { provider, budget: null };
  const budget = new CallBudget(available, usage?.dailyLimit ?? null);
  return { provider: withBudget(provider, budget), budget };
}

/**
 * Refresh order for universe listings: the core sleeves' anchors first, then
 * optional tilts and satellites together (so the stalest of them goes next and
 * neither kind starves the other on a small plan), and a second listing of a
 * security after every first one (it adds a venue, not new information).
 */
export function refreshRank(item: {
  sleeve: string | null;
  held: boolean;
  secondary?: boolean;
  /** A regional, factor or bond-duration fund a plan may add but never needs. */
  tilt?: boolean;
}): number {
  if (item.held) return 0;
  if (item.secondary) return 5;
  if (item.tilt) return 4;
  if (item.sleeve === "core_equity" || item.sleeve === "fixed_income") return 1;
  if (item.sleeve === "real_assets") return 2;
  // Data proxies (indices, US-domiciled ETFs) feed the market lines and beta.
  if (item.sleeve === null) return 3;
  return 4;
}
