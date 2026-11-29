import "server-only";

import { adjustedCloses, type DividendLike, type SeriesPoint } from "./adjust";
import { addDays } from "./exchanges";
import { type FxTable, loadFxTable } from "./fx";
import { getBars, getCorporateActions, type ListingActions } from "./market-store";

/**
 * Daily series for the stats, in the home currency, rebuilt on every read
 * from raw closes (bars are stored as traded): split-adjusted for price
 * return, split- and dividend-adjusted for total return. A day without an
 * FX rate is left out, never filled.
 */

export interface SeriesListing {
  id: number;
  /** Currency of the stored bars. */
  currency: string;
}

export interface HomeSeries {
  price: SeriesPoint[];
  total: SeriesPoint[];
}

/** Converts a series day by day; days without a rate are dropped. */
export function toHome(
  series: readonly SeriesPoint[],
  from: string,
  home: string,
  fx: FxTable,
): SeriesPoint[] {
  if (from.toUpperCase() === home.toUpperCase()) return [...series];
  const out: SeriesPoint[] = [];
  for (const p of series) {
    const rate = fx.rate(from, home, p.day);
    if (rate) out.push({ day: p.day, value: p.value * rate.rate });
  }
  return out;
}

/** Dividends in the bars' currency; one paid in another currency is converted on its ex-date. */
export function dividendsInBarCurrency(
  actions: ListingActions,
  barCurrency: string,
  fx: FxTable,
): DividendLike[] {
  const out: DividendLike[] = [];
  for (const d of actions.dividends) {
    if (!d.currency || d.currency.toUpperCase() === barCurrency.toUpperCase()) {
      out.push({ exDate: d.exDate, amountPerUnit: d.amountPerUnit });
      continue;
    }
    const rate = fx.rate(d.currency, barCurrency, d.exDate);
    if (rate) out.push({ exDate: d.exDate, amountPerUnit: d.amountPerUnit * rate.rate });
  }
  return out;
}

export async function loadHomeSeries(
  listings: readonly SeriesListing[],
  home: string,
  opts: { years?: number; today?: string } = {},
): Promise<Map<number, HomeSeries>> {
  const out = new Map<number, HomeSeries>();
  if (listings.length === 0) return out;
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const fromDay = addDays(today, -Math.round((opts.years ?? 5) * 365.25) - 7);
  const actions = await getCorporateActions(listings.map((l) => l.id));
  const currencies = new Set<string>([home]);
  for (const l of listings) currencies.add(l.currency);
  for (const a of actions.values()) {
    for (const d of a.dividends) if (d.currency) currencies.add(d.currency);
  }
  const fx = await loadFxTable(currencies, fromDay);
  for (const l of listings) {
    const bars = await getBars(l.id, { fromDay });
    if (bars.length === 0) continue;
    const act = actions.get(l.id) ?? { splits: [], dividends: [] };
    const dividends = dividendsInBarCurrency(act, l.currency, fx);
    out.set(l.id, {
      price: toHome(adjustedCloses(bars, act.splits, null), l.currency, home, fx),
      total: toHome(adjustedCloses(bars, act.splits, dividends), l.currency, home, fx),
    });
  }
  return out;
}
