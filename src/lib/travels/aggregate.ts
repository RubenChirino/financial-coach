/**
 * Detected trips summed per country, for the world map and the travel stat
 * tiles. Pure, so it is tested directly and can run on the client.
 */

import type { Travel } from "./detect";

export interface CountryVisits {
  countryCode: string;
  trips: number;
  /**
   * Money spent (outflows, positive cents) per currency, from each payment's
   * own currency: amounts in different currencies are never added together,
   * not even within one trip.
   */
  spentByCurrency: Record<string, number>;
  /** Calendar days spent there, counting each trip's first and last day. */
  days: number;
  /** End of the most recent trip, epoch ms. */
  lastVisited: number;
  /** Trips inside the home country (to another region). */
  domestic: boolean;
}

const DAY_MS = 86_400_000;

export type TripDates = Pick<Travel, "startDate" | "endDate">;

/** Calendar days of a trip, counting its first and its last. */
export function tripDays(t: TripDates): number {
  const start = Date.UTC(
    t.startDate.getUTCFullYear(),
    t.startDate.getUTCMonth(),
    t.startDate.getUTCDate(),
  );
  const end = Date.UTC(t.endDate.getUTCFullYear(), t.endDate.getUTCMonth(), t.endDate.getUTCDate());
  return Math.max(1, Math.round((end - start) / DAY_MS) + 1);
}

/** One entry per country, the most visited (by trips, then days) first. */
export function aggregateTravelsByCountry(
  travels: readonly Pick<
    Travel,
    "countryCode" | "region" | "startDate" | "endDate" | "transactions"
  >[],
): CountryVisits[] {
  const by = new Map<string, CountryVisits>();
  for (const t of travels) {
    const code = t.countryCode.toUpperCase();
    const c = by.get(code) ?? {
      countryCode: code,
      trips: 0,
      spentByCurrency: {},
      days: 0,
      lastVisited: t.endDate.getTime(),
      domestic: t.region !== null,
    };
    c.trips += 1;
    for (const tx of t.transactions) {
      if (tx.amountCents >= 0) continue;
      const ccy = tx.currency.toUpperCase();
      c.spentByCurrency[ccy] = (c.spentByCurrency[ccy] ?? 0) - tx.amountCents;
    }
    c.days += tripDays(t);
    c.lastVisited = Math.max(c.lastVisited, t.endDate.getTime());
    by.set(code, c);
  }
  return [...by.values()].sort((a, b) => b.trips - a.trips || b.days - a.days);
}
