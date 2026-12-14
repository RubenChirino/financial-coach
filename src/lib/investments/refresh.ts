import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  type InvestListing,
  investListings,
  investSecurities,
  investTransactions,
  users,
} from "@/db/schema";
import { marketData } from "./config";
import { addDays, isWeekday } from "./exchanges";
import { syncFxRates } from "./fx";
import { latestBarDay, saveQuote, upsertBars, upsertCorporateActions } from "./market-store";
import { budgeted, budgetOf } from "./providers/budget";
import { ProviderError, type ProviderErrorCode, redact } from "./providers/http";
import { type MarketDataProvider, QUOTES_PER_REQUEST } from "./providers/market-data";
import type { Distribution } from "./types";

/**
 * Brings the market cache up to date for what a user holds: FX first, then
 * daily history, corporate actions and delayed quotes per listing. Every
 * step is skipped while its data is fresh, so calling this on page open is
 * cheap. The scheduler calls the same functions.
 *
 * On a small plan (`providers/budget.ts`) refreshes are lean: no delayed
 * quotes, a daily bar only once a new session has closed, and corporate
 * actions monthly, without dividends for accumulating funds (they pay none).
 */

const HISTORY_YEARS = 5;
/** Re-fetch the last few days: providers revise recent bars. */
const OVERLAP_DAYS = 5;
const HISTORY_MAX_AGE_MS = 12 * 3_600_000;
const ACTIONS_MAX_AGE_MS = 7 * 86_400_000;
/** Corporate actions of listings nobody holds, on a small plan. */
export const LEAN_ACTIONS_MAX_AGE_MS = 30 * 86_400_000;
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

/** The last weekday before `today`: the newest session whose bar is surely published. */
export function lastClosedWeekday(today: string): string {
  let d = addDays(today, -1);
  while (!isWeekday(d)) d = addDays(d, -1);
  return d;
}

/** Accumulating funds pay no dividends: on a small plan that call is skipped. */
export function asksDividends(lean: boolean, distribution: Distribution | null): boolean {
  return !(lean && distribution === "acc");
}

export interface RefreshListingOptions {
  now?: number;
  force?: boolean;
  /** Fetch bars only when a newer session has closed than the last stored one. */
  lean?: boolean;
  /** Ask for dividends with the splits (false for accumulating funds on a small plan). */
  dividends?: boolean;
  actionsMaxAgeMs?: number;
  /** Called as soon as something is stored, so a later failure can't hide it. */
  onStored?: () => void;
}

/** Fetches daily bars when due; true when it asked the provider. */
async function refreshBars(
  listing: InvestListing,
  provider: MarketDataProvider,
  options: RefreshListingOptions,
  now: number,
): Promise<boolean> {
  if (!options.force && !isStale(listing.historyFetchedAt, HISTORY_MAX_AGE_MS, now)) return false;
  const today = todayUtc(now);
  const last = await latestBarDay(listing.id);
  // Lean: the newest closed session is stored, so a fetch would bring nothing new,
  // unless its bar can't be real: the provider may have corrected it.
  if (!options.force && options.lean) {
    const usable = await latestBarDay(listing.id, { usable: true });
    if (usable && usable >= lastClosedWeekday(today)) return false;
  }
  const from = last ? addDays(last, -OVERLAP_DAYS) : addDays(today, -365 * HISTORY_YEARS);
  const bars = await provider.dailyBars(listing.symbol, from, today);
  if (bars.length === 0 && !last) {
    throw new ProviderError("not_found", "the provider has no price history");
  }
  await upsertBars(listing.id, bars, { scale: listing.priceScale });
  options.onStored?.();
  return true;
}

/** Fetches splits and dividends when due; true when it asked the provider. */
async function refreshActions(
  listing: InvestListing,
  provider: MarketDataProvider,
  options: RefreshListingOptions,
  now: number,
): Promise<boolean> {
  if (NO_CORPORATE_ACTIONS.has(listing.exchange)) return false;
  const maxAge = options.actionsMaxAgeMs ?? ACTIONS_MAX_AGE_MS;
  if (!options.force && !isStale(listing.actionsFetchedAt, maxAge, now)) return false;
  const splits = await provider.splits(listing.symbol);
  const dividends =
    options.dividends === false
      ? []
      : await provider.dividends(listing.symbol, addDays(todayUtc(now), -365 * HISTORY_YEARS));
  await upsertCorporateActions(listing.id, splits, dividends);
  options.onStored?.();
  return true;
}

/** Daily history and corporate actions for one listing, when stale (or `force`). */
export async function refreshListing(
  listing: InvestListing,
  provider: MarketDataProvider,
  options: RefreshListingOptions = {},
): Promise<boolean> {
  const now = options.now ?? Date.now();
  try {
    const bars = await refreshBars(listing, provider, options, now);
    const actions = await refreshActions(listing, provider, options, now);
    return bars || actions;
  } catch (err) {
    if (err instanceof ProviderError && err.code === "not_found") {
      await markInvalid(listing.id, err.message);
    }
    throw err;
  }
}

/**
 * Delayed quotes for the listings whose quote is older than a few minutes,
 * oldest first and one request at a time: each is stored before the next, and
 * a budget that can't cover them all still pays for the first ones before it
 * throws. `onStored` is called as soon as a quote is saved, so a later
 * failure can't hide it.
 */
export async function refreshQuotes(
  listings: readonly InvestListing[],
  provider: MarketDataProvider,
  now: number = Date.now(),
  onStored?: () => void,
): Promise<void> {
  const budget = budgetOf(provider);
  // A small plan can't afford quotes: holdings are valued at the last close.
  if (budget?.smallPlan) return;
  const due = listings
    .filter((l) => hasFeed(l) && isStale(l.quoteFetchedAt, QUOTE_MAX_AGE_MS, now))
    .sort((a, b) => (a.quoteFetchedAt?.getTime() ?? 0) - (b.quoteFetchedAt?.getTime() ?? 0));
  for (let next = 0; next < due.length; ) {
    // With nothing left, ask for one anyway: the budget refuses it and says why.
    const affordable = Math.max(1, budget?.left ?? QUOTES_PER_REQUEST);
    const batch = due.slice(next, next + Math.min(QUOTES_PER_REQUEST, affordable));
    next += batch.length;
    const quotes = await provider.quotes(batch.map((l) => l.symbol));
    for (const listing of batch) {
      const quote = quotes.get(listing.symbol);
      if (!quote) continue;
      await saveQuote(listing.id, quote, listing.priceScale);
      onStored?.();
    }
  }
}

interface HeldListing {
  listing: InvestListing;
  distribution: Distribution | null;
}

async function heldListings(userId: number): Promise<HeldListing[]> {
  return db
    .selectDistinct({ listing: investListings, distribution: investSecurities.distribution })
    .from(investTransactions)
    .innerJoin(investListings, eq(investTransactions.listingId, investListings.id))
    .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id))
    .where(eq(investTransactions.userId, userId));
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
  base: MarketDataProvider | null,
  now: number,
  useReserve: boolean,
): Promise<RefreshResult> {
  const held = await heldListings(userId);
  const listings = held.map((h) => h.listing);
  const issues: RefreshIssue[] = [];
  let changed = false;

  const currencies = new Set([await homeCurrency(userId), ...listings.map((l) => l.quoteCurrency)]);
  try {
    if ((await syncFxRates(currencies)) > 0) changed = true;
  } catch (err) {
    issues.push(issueFor("FX", err));
  }

  if (!base) return { mode: "manual", listings: listings.length, issues, changed };

  const { provider, budget } = await budgeted(base, now, { useReserve });
  const lean = budget?.smallPlan ?? false;
  const invalidated = new Set<number>();
  for (const { listing, distribution } of held) {
    if (!hasFeed(listing)) continue;
    try {
      // Bars can be stored before the day's budget refuses the listing's other calls.
      await refreshListing(listing, provider, {
        now,
        lean,
        dividends: asksDividends(lean, distribution),
        onStored: () => {
          changed = true;
        },
      });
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
    await refreshQuotes(
      listings.filter((l) => !invalidated.has(l.id)),
      provider,
      now,
      () => {
        changed = true;
      },
    );
  } catch (err) {
    // Plans without delayed quotes still value holdings at the last close.
    issues.push(issueFor("quotes", err));
  }
  return { mode: "provider", listings: listings.length, issues, changed };
}

interface RunningRefresh {
  run: Promise<RefreshResult>;
  useReserve: boolean;
}

const inFlight = new Map<number, RunningRefresh>();

/**
 * Refreshes what the user holds. Concurrent calls for one user share one run.
 * `useReserve` is for page opens: they may spend the calls the day's budget
 * keeps from background runs. One that finds a background run under way waits
 * for it, and runs again with the reserve only if that one ran out of calls.
 * What the background run stored is reported even when the second run fails.
 */
export function refreshForUser(
  userId: number,
  options: { provider?: MarketDataProvider | null; now?: number; useReserve?: boolean } = {},
): Promise<RefreshResult> {
  const useReserve = options.useReserve ?? false;
  const running = inFlight.get(userId);
  if (running && (running.useReserve || !useReserve)) return running.run;
  const provider = options.provider === undefined ? marketData() : options.provider;
  const start = () => runRefresh(userId, provider, options.now ?? Date.now(), useReserve);
  const run = running ? retryWithReserve(running.run, start) : start();
  const entry: RunningRefresh = { run, useReserve };
  entry.run = run.finally(() => {
    // A page open may have queued its own run behind this one.
    if (inFlight.get(userId) === entry) inFlight.delete(userId);
  });
  inFlight.set(userId, entry);
  return entry.run;
}

async function retryWithReserve(
  background: Promise<RefreshResult>,
  start: () => Promise<RefreshResult>,
): Promise<RefreshResult> {
  const first = await background;
  if (!first.issues.some((i) => i.code === "rate_limited")) return first;
  try {
    const second = await start();
    return { ...second, changed: first.changed || second.changed };
  } catch (err) {
    if (!first.changed) throw err;
    return { ...first, issues: [...first.issues, issueFor("refresh", err)] };
  }
}
