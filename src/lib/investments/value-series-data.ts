import "server-only";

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
  const today = new Date(now).toISOString().slice(0, 10);
  const [ctx, portfolio] = await Promise.all([loadPortfolioContext(userId), getPortfolio(userId)]);
  const { home, ledger, txns } = ctx;
  const valueCents = portfolio.totals.valueCents;
  if (txns.length === 0) return { homeCurrency: home, status: "empty", valueCents, ranges: [] };

  const pricing = pricingListings(txns);
  const listings = [...new Set(pricing.values())]
    .map((id) => ledger.listings.get(id))
    .filter((l) => l !== undefined)
    .map((l) => ({ id: l.id, currency: l.quoteCurrency }));
  const firstMs = Math.min(...txns.map((t) => t.executedAt));
  const years = Math.max(1, (now - firstMs) / (365.25 * 86_400_000));
  const series = await loadHomeSeries(listings, home, { years, today });
  const prices = new Map(
    [...pricing].map(([sec, listingId]) => [sec, series.get(listingId)?.price ?? []]),
  );

  const points = buildValueSeries({
    txns,
    dayOf: (t) => {
      const listing = t.listingId === null ? undefined : ledger.listings.get(t.listingId);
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
