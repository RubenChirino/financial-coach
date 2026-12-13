import "server-only";

import { inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { investListings } from "@/db/schema";
import { syncFxRates } from "../fx";
import { budgeted, refreshRank } from "../providers/budget";
import { redact } from "../providers/http";
import type { MarketDataProvider } from "../providers/market-data";
import {
  asksDividends,
  hasFeed,
  isFatal,
  issueFor,
  LEAN_ACTIONS_MAX_AGE_MS,
  type RefreshIssue,
  refreshListing,
} from "../refresh";
import { VIX_SYMBOL } from "../review/market";
import { loadUniverse, type UniverseListing } from "./inputs";

/**
 * Refreshes every recommendable listing (and the VIX) within the day's call
 * budget, in rotation: holdings, then the oldest price first, so a small plan
 * (EODHD Free, ~18 usable calls a day) brings a different slice up to date
 * each day and nothing waits forever. At the same age core sleeves go first
 * and second listings of a security last; ordering by sleeve before age would
 * spend every day on the core and never reach a satellite. The analysis and the scheduler's history job both
 * call it; each step is skipped while fresh.
 */

export interface UniverseRefresh {
  /** Nothing stopped it: every listing was fresh or refreshed. */
  complete: boolean;
  issues: RefreshIssue[];
  /** Listings something new was stored for, also when it stopped early. */
  stored: ReadonlySet<number>;
}

/** Marks every listing after the first of its security (held, then home currency, then symbol). */
export function secondaryListings(items: readonly UniverseListing[], home: string): Set<number> {
  const bySecurity = new Map<number, UniverseListing[]>();
  for (const u of items) bySecurity.set(u.securityId, [...(bySecurity.get(u.securityId) ?? []), u]);
  const out = new Set<number>();
  for (const group of bySecurity.values()) {
    const sorted = [...group].sort(
      (a, b) =>
        Number(b.held) - Number(a.held) ||
        Number(b.quoteCurrency === home) - Number(a.quoteCurrency === home) ||
        a.symbol.localeCompare(b.symbol),
    );
    for (const u of sorted.slice(1)) out.add(u.listingId);
  }
  return out;
}

/**
 * Refresh order: holdings, then the oldest price first (none at all first);
 * at the same age by `refreshRank`, then symbol.
 */
export function rotationOrder(items: readonly UniverseListing[], home: string): UniverseListing[] {
  const secondary = secondaryListings(items, home);
  const rank = (i: UniverseListing) => refreshRank({ ...i, secondary: secondary.has(i.listingId) });
  return [...items].sort(
    (a, b) =>
      Number(b.held) - Number(a.held) ||
      (a.priceDay ?? "").localeCompare(b.priceDay ?? "") ||
      rank(a) - rank(b) ||
      a.symbol.localeCompare(b.symbol),
  );
}

export async function refreshUniverse(
  base: MarketDataProvider,
  opts: { now: number; home: string; held?: ReadonlySet<number> },
): Promise<UniverseRefresh> {
  const { provider, budget } = await budgeted(base, opts.now);
  const lean = budget?.smallPlan ?? false;
  const today = new Date(opts.now).toISOString().slice(0, 10);
  const { universe } = await loadUniverse(opts.home, opts.held ?? new Set(), today);
  const wanted = rotationOrder(
    universe.filter((u) => u.blocked === null || u.symbol === VIX_SYMBOL),
    opts.home,
  );
  const issues: RefreshIssue[] = [];
  const stored = new Set<number>();
  try {
    await syncFxRates(new Set([opts.home, ...wanted.map((u) => u.quoteCurrency)]));
  } catch (err) {
    console.warn("[investments] FX sync failed:", redact(String(err)));
  }
  if (wanted.length === 0) return { complete: true, issues, stored };
  const rows = await db
    .select()
    .from(investListings)
    .where(
      inArray(
        investListings.id,
        wanted.map((u) => u.listingId),
      ),
    );
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const item of wanted) {
    const listing = byId.get(item.listingId);
    if (!listing || !hasFeed(listing)) continue;
    try {
      await refreshListing(listing, provider, {
        now: opts.now,
        lean,
        dividends: asksDividends(lean, item.distribution),
        actionsMaxAgeMs: lean && !item.held ? LEAN_ACTIONS_MAX_AGE_MS : undefined,
        onStored: () => stored.add(listing.id),
      });
    } catch (err) {
      issues.push(issueFor(listing.symbol, err));
      if (isFatal(err)) return { complete: false, issues, stored };
    }
  }
  return { complete: true, issues, stored };
}
