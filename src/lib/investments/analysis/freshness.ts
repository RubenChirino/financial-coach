import { addDays } from "../exchanges";

/**
 * How current the analysis' market data is. Pure.
 *
 * An instrument whose latest price is more than a week old has numbers that
 * describe another market: the analysis leaves it out of the candidates
 * instead of reasoning on it, and says how many it left out. Instruments the
 * user holds are never left out.
 */

/**
 * Calendar days a price may be old and still count as current: a week, so a
 * small plan's rotation (`analysis/universe-refresh.ts`) keeps the universe
 * usable. The statistics span months and years; a few days' lag barely moves
 * them, while a month-old price would.
 */
export const MAX_DATA_AGE_DAYS = 7;
/** Stale symbols listed in a run's record (the count is always complete). */
const MAX_LISTED = 20;

/** Whole calendar days from `priceDay` to `today`; null without a price. */
export function dataAgeDays(priceDay: string | null, today: string): number | null {
  if (!priceDay) return null;
  let days = 0;
  // Bounded walk: no price is trusted over a year old anyway.
  for (let d = priceDay; d < today && days <= 366; d = addDays(d, 1)) days += 1;
  return days;
}

export function isFresh(priceDay: string | null, today: string): boolean {
  const age = dataAgeDays(priceDay, today);
  return age !== null && age <= MAX_DATA_AGE_DAYS;
}

export interface DataCompleteness {
  /** Recommendable instruments the run looked at. */
  total: number;
  /** Of those, how many have a current price. */
  fresh: number;
  /** Symbols without a current price (at most 20 listed). */
  stale: string[];
}

export function completeness(
  items: readonly { symbol: string; blocked: unknown; priceDay: string | null }[],
  today: string,
): DataCompleteness {
  const recommendable = items.filter((i) => i.blocked === null);
  const stale = recommendable.filter((i) => !isFresh(i.priceDay, today)).map((i) => i.symbol);
  return {
    total: recommendable.length,
    fresh: recommendable.length - stale.length,
    stale: stale.sort().slice(0, MAX_LISTED),
  };
}

/** One line for the prompt's MARKET block. */
export function completenessLine(c: DataCompleteness): string | null {
  if (c.total === 0) return null;
  const left = c.total - c.fresh;
  const tail = left > 0 ? `; the ${left} without one are left out of CANDIDATES` : "";
  return `data: ${c.fresh} of ${c.total} instruments have a price from the last ${MAX_DATA_AGE_DAYS} days${tail}`;
}
