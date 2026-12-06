import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { type InvestListing, investListings, investTransactions, users } from "@/db/schema";
import { marketData } from "./config";
import { addDays } from "./exchanges";
import { syncFxRates } from "./fx";
import { latestBarDay, saveQuote, upsertBars, upsertCorporateActions } from "./market-store";
import { ProviderError, type ProviderErrorCode, redact } from "./providers/http";
import type { MarketDataProvider } from "./providers/market-data";

/**
 * Brings the market cache up to date for what a user holds: FX first, then
 * daily history, corporate actions and delayed quotes per listing. Every
 * step is skipped while its data is fresh, so calling this on page open is
 * cheap. The scheduler (later) calls the same functions.
 */

const HISTORY_YEARS = 5;
/** Re-fetch the last few days: providers revise recent bars. */
const OVERLAP_DAYS = 5;
const HISTORY_MAX_AGE_MS = 12 * 3_600_000;
const ACTIONS_MAX_AGE_MS = 7 * 86_400_000;
const QUOTE_MAX_AGE_MS = 10 * 60_000;

/** Exchanges with no provider feed (cash holdings): priced by rule, never fetched. */
const NO_FEED_EXCHANGES: ReadonlySet<string> = new Set(["CASH"]);
/** Currency pairs and spot metals: no splits or dividends to ask the provider for. */
const NO_CORPORATE_ACTIONS: ReadonlySet<string> = new Set(["FOREX"]);

export interface RefreshIssue {
  symbol: string;
  code: ProviderErrorCode | "unknown";
}

export interface RefreshResult {
  mode: "provider" | "manual";
  listings: number;
  issues: RefreshIssue[];
  /** Whether anything new was stored (bars, actions, quotes or FX rates). */
  changed: boolean;
}

function todayUtc(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function isStale(fetchedAt: Date | null, maxAgeMs: number, now: number): boolean {
  return fetchedAt === null || now - fetchedAt.getTime() > maxAgeMs;
}

export function issueFor(symbol: string, err: unknown): RefreshIssue {
  const code = err instanceof ProviderError ? err.code : "unknown";
  if (!(err instanceof ProviderError)) {
    console.error("[investments] refresh failed:", redact(String(err)));
  }
  return { symbol, code };
}

/** Errors that will fail every following call too: stop instead of hammering. */
export function isFatal(err: unknown): boolean {
  return (
    err instanceof ProviderError &&
    (err.code === "unauthorized" || err.code === "rate_limited" || err.code === "not_configured")
  );
}

async function markInvalid(listingId: number, reason: string): Promise<void> {
  await db
    .update(investListings)
    .set({ status: "invalid", statusReason: reason.slice(0, 200), updatedAt: new Date() })
    .where(eq(investListings.id, listingId));
}

export function hasFeed(listing: Pick<InvestListing, "exchange" | "status">): boolean {
  return listing.status !== "invalid" && !NO_FEED_EXCHANGES.has(listing.exchange);
}

/** Daily history and corporate actions for one listing, when stale (or `force`). */
export async function refreshListing(
  listing: InvestListing,
  provider: MarketDataProvider,
  options: { now?: number; force?: boolean } = {},
): Promise<boolean> {
  const now = options.now ?? Date.now();
  const today = todayUtc(now);
  let fetched = false;
  try {
    if (options.force || isStale(listing.historyFetchedAt, HISTORY_MAX_AGE_MS, now)) {
      fetched = true;
      const last = await latestBarDay(listing.id);
      const from = last ? addDays(last, -OVERLAP_DAYS) : addDays(today, -365 * HISTORY_YEARS);
      const bars = await provider.dailyBars(listing.symbol, from, today);
      if (bars.length === 0 && !last) {
        throw new ProviderError("not_found", "the provider has no price history");
      }
      await upsertBars(listing.id, bars, { scale: listing.priceScale });
    }
    if (
      !NO_CORPORATE_ACTIONS.has(listing.exchange) &&
      (options.force || isStale(listing.actionsFetchedAt, ACTIONS_MAX_AGE_MS, now))
    ) {
      fetched = true;
      const splits = await provider.splits(listing.symbol);
      const dividends = await provider.dividends(
        listing.symbol,
        addDays(today, -365 * HISTORY_YEARS),
      );
      await upsertCorporateActions(listing.id, splits, dividends);
    }
    return fetched;
  } catch (err) {
    if (err instanceof ProviderError && err.code === "not_found") {
      await markInvalid(listing.id, err.message);
    }
    throw err;
  }
}

/** Delayed quotes for the listings whose quote is older than a few minutes. */
export async function refreshQuotes(
  listings: readonly InvestListing[],
  provider: MarketDataProvider,
  now: number = Date.now(),
): Promise<number> {
  const due = listings.filter(
    (l) => hasFeed(l) && isStale(l.quoteFetchedAt, QUOTE_MAX_AGE_MS, now),
  );
  if (due.length === 0) return 0;
  const quotes = await provider.quotes(due.map((l) => l.symbol));
  let saved = 0;
  for (const listing of due) {
    const quote = quotes.get(listing.symbol);
    if (quote) {
      await saveQuote(listing.id, quote, listing.priceScale);
      saved += 1;
    }
  }
  return saved;
}

async function heldListings(userId: number): Promise<InvestListing[]> {
  const rows = await db
    .selectDistinct({ listing: investListings })
    .from(investTransactions)
    .innerJoin(investListings, eq(investTransactions.listingId, investListings.id))
    .where(eq(investTransactions.userId, userId));
  return rows.map((r) => r.listing);
}

async function homeCurrency(userId: number): Promise<string> {
  const [row] = await db
    .select({ currency: users.currency })
    .from(users)
    .where(eq(users.id, userId));
  return row?.currency ?? "EUR";
}

async function runRefresh(
  userId: number,
  provider: MarketDataProvider | null,
  now: number,
): Promise<RefreshResult> {
  const listings = await heldListings(userId);
  const issues: RefreshIssue[] = [];
  let changed = false;

  const currencies = new Set([await homeCurrency(userId), ...listings.map((l) => l.quoteCurrency)]);
  try {
    if ((await syncFxRates(currencies)) > 0) changed = true;
  } catch (err) {
    issues.push(issueFor("FX", err));
  }

  if (!provider) return { mode: "manual", listings: listings.length, issues, changed };

  const invalidated = new Set<number>();
  for (const listing of listings.filter(hasFeed)) {
    try {
      if (await refreshListing(listing, provider, { now })) changed = true;
    } catch (err) {
      issues.push(issueFor(listing.symbol, err));
      if (err instanceof ProviderError && err.code === "not_found") {
        invalidated.add(listing.id);
        changed = true;
      }
      if (isFatal(err)) return { mode: "provider", listings: listings.length, issues, changed };
    }
  }
  try {
    const saved = await refreshQuotes(
      listings.filter((l) => !invalidated.has(l.id)),
      provider,
      now,
    );
    if (saved > 0) changed = true;
  } catch (err) {
    // Plans without delayed quotes still value holdings at the last close.
    issues.push(issueFor("quotes", err));
  }
  return { mode: "provider", listings: listings.length, issues, changed };
}

const inFlight = new Map<number, Promise<RefreshResult>>();

/** Refreshes what the user holds. Concurrent calls for one user share one run. */
export function refreshForUser(
  userId: number,
  options: { provider?: MarketDataProvider | null; now?: number } = {},
): Promise<RefreshResult> {
  const running = inFlight.get(userId);
  if (running) return running;
  const provider = options.provider === undefined ? marketData() : options.provider;
  const run = runRefresh(userId, provider, options.now ?? Date.now()).finally(() => {
    inFlight.delete(userId);
  });
  inFlight.set(userId, run);
  return run;
}
