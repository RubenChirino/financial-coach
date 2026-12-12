import "server-only";

import { toTodayBasis } from "./adjust";
import { localDay } from "./exchanges";
import { getPortfolio, loadPortfolioContext } from "./portfolio";
import { loadHomeSeries } from "./series";
import {
  buildValueSeries,
  pricingListings,
  type RangeSeries,
  seriesByRange,
  type ValuePoint,
} from "./value-series";

/**
 * The portfolio value chart's data: one series per range, rebuilt from the
 * ledger, stored closes and FX on every read. Nothing here calls the network.
 */

export type ValueSeriesStatus =
  /** No transactions yet. */
  | "empty"
  /** Transactions, but no stored prices for any holding (manual mode, or none fetched yet). */
  | "no_prices"
  /** Some days are missing because a holding had no price yet; they are left out. */
  | "partial"
  /**
   * A transaction in another currency has no rate for its day (the home
   * currency changed since), so its cost can't be stated in the home
   * currency: no series rather than one mixing currencies.
   */
  | "missing_fx"
  | "ok";

export interface PortfolioValueSeries {
  homeCurrency: string;
  status: ValueSeriesStatus;
  /** Today's value, the same number as the portfolio's total. */
  valueCents: number | null;
  ranges: RangeSeries[];
}

function statusOf(points: readonly ValuePoint[]): ValueSeriesStatus {
  if (points.length === 0) return "empty";
  const valued = points.filter((p) => p.valueCents !== null).length;
  if (valued === 0) return "no_prices";
  return valued === points.length ? "ok" : "partial";
}

export async function getPortfolioValueSeries(
  userId: number,
  opts: { now?: number; maxPoints?: number } = {},
): Promise<PortfolioValueSeries> {
  const now = opts.now ?? Date.now();
  // One read of the ledger for the history and today's total: a buy saved
  // between two reads would be in one of them only, and look like a gain.
  const ctx = await loadPortfolioContext(userId);
  const portfolio = await getPortfolio(userId, ctx);
  const { home, ledger, txns } = ctx;
  const valueCents = portfolio.totals.valueCents;
  if (txns.length === 0) return { homeCurrency: home, status: "empty", valueCents, ranges: [] };
  const unconvertible = ledger.rows.some((r) =>
    [r.grossCents, r.feesCents, r.withholdingCents].some((c) => ctx.convertStrict(c, r) === null),
  );
  if (unconvertible) return { homeCurrency: home, status: "missing_fx", valueCents, ranges: [] };

  // Transactions fall on exchange-local days, so the series runs to the
  // latest of those "todays": a buy already on tomorrow in Tokyo is kept.
  let today = new Date(now).toISOString().slice(0, 10);
  for (const l of ledger.listings.values()) {
    const local = localDay(now, l.timezone);
    if (local > today) today = local;
  }

  const pricing = pricingListings(txns);
  const listings = [...new Set(pricing.values())]
    .map((id) => ledger.listings.get(id))
    .filter((l) => l !== undefined)
    .map((l) => ({ id: l.id, currency: l.quoteCurrency }));
  const firstMs = Math.min(...txns.map((t) => t.executedAt));
  const years = Math.max(1, (now - firstMs) / (365.25 * 86_400_000));
  const series = await loadHomeSeries(listings, home, { years, today });
  const prices = new Map(
    [...pricing].map(([sec, listingId]) => [
      sec,
      // Units are in today's split basis; so must the closes be.
      toTodayBasis(series.get(listingId)?.price ?? [], ledger.splits.get(listingId) ?? []),
    ]),
  );

  const points = buildValueSeries({
    txns,
    // One zone per security, its pricing listing's: with each trade's own, a
    // sell in New York a minute after a buy in Tokyo would fall a day before it.
    dayOf: (t) => {
      const listingId = pricing.get(t.securityId) ?? t.listingId;
      const listing = listingId === null ? undefined : ledger.listings.get(listingId);
      return localDay(t.executedAt, listing?.timezone ?? "UTC");
    },
    prices,
    today,
    todayValueCents: valueCents,
  });
  return {
    homeCurrency: home,
    status: statusOf(points),
    valueCents,
    ranges: seriesByRange(points, today, opts.maxPoints),
  };
}
