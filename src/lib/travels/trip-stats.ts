/**
 * A trip's figures for the Travels screen: what it cost in the home currency,
 * how long it was and what each day cost. Pure, so it is tested directly.
 */

import { type TripDates, tripDays } from "./aggregate";
import type { Travel } from "./detect";

/** Cents in the home currency, or null when there is no rate for `currency`. */
export type ToHome = (cents: number, currency: string) => number | null;

export interface DaySpend {
  /** "YYYY-MM-DD": the day, or the first day of the week in a long trip. */
  day: string;
  cents: number;
}

export interface TripStats {
  /** Money spent in the home currency. Payments with no rate are left out. */
  spentCents: number;
  /** Currencies left out of `spentCents`, in alphabetical order. */
  unconverted: string[];
  /** The same spending per currency it was paid in. */
  spentByCurrency: Record<string, number>;
  /** Calendar days, counting the first and the last. */
  days: number;
  /** `spentCents` over `days`. */
  perDayCents: number;
  /** One entry per day with no gaps, or per week in a trip over a month. */
  daily: DaySpend[];
}

/**
 * Every payment was in a currency with no rate: the spending isn't known, and
 * zero would be wrong. Zero with nothing left out is a measured zero.
 */
export const spendUnknown = (stats: Pick<TripStats, "spentCents" | "unconverted">) =>
  stats.unconverted.length > 0 && stats.spentCents === 0;

const DAY_MS = 86_400_000;
/** The most bars that stay readable; longer trips are summed by week. */
const MAX_DAYS = 31;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function tripStats(
  trip: TripDates & Pick<Travel, "transactions">,
  toHome: ToHome,
): TripStats {
  const days = tripDays(trip);
  const step = days > MAX_DAYS ? 7 : 1;
  const first = Date.parse(isoDay(trip.startDate.getTime()));
  const daily = Array.from({ length: Math.ceil(days / step) }, (_, i) => ({
    day: isoDay(first + i * step * DAY_MS),
    cents: 0,
  }));
  const spentByCurrency: Record<string, number> = {};
  const unconverted = new Set<string>();
  let spentCents = 0;
  for (const tx of trip.transactions) {
    if (tx.amountCents >= 0) continue;
    const ccy = tx.currency.toUpperCase();
    spentByCurrency[ccy] = (spentByCurrency[ccy] ?? 0) - tx.amountCents;
    const home = toHome(-tx.amountCents, ccy);
    if (home === null) {
      unconverted.add(ccy);
      continue;
    }
    spentCents += home;
    const bar = daily[Math.floor((tx.bookingDate.getTime() - first) / DAY_MS / step)];
    if (bar) bar.cents += home;
  }
  return {
    spentCents,
    unconverted: [...unconverted].sort(),
    spentByCurrency,
    days,
    perDayCents: Math.round(spentCents / days),
    daily,
  };
}

export interface TripTotals {
  spentCents: number;
  /** Days on any trip. One spent on two (a stop on the way) counts once. */
  daysAway: number;
  perDayCents: number;
  /** Currencies some trip left out, in alphabetical order. */
  unconverted: string[];
}

/** Every trip together. */
export function tripTotals(
  trips: readonly { trip: TripDates; stats: Pick<TripStats, "spentCents" | "unconverted"> }[],
): TripTotals {
  const away = new Set<number>();
  for (const { trip } of trips) {
    const first = Date.parse(isoDay(trip.startDate.getTime())) / DAY_MS;
    for (let i = 0; i < tripDays(trip); i++) away.add(first + i);
  }
  const spentCents = trips.reduce((s, { stats }) => s + stats.spentCents, 0);
  return {
    spentCents,
    daysAway: away.size,
    perDayCents: away.size > 0 ? Math.round(spentCents / away.size) : 0,
    unconverted: [...new Set(trips.flatMap(({ stats }) => stats.unconverted))].sort(),
  };
}

export interface PlaceSpend {
  key: string;
  countryCode: string;
  /** Set for trips inside the home country. */
  region: string | null;
  trips: number;
  days: number;
  spentCents: number;
  /** Currencies left out of `spentCents`, as in `TripStats`. */
  unconverted: string[];
}

/** Trips summed by where they went (a country, or a region at home), dearest first. */
export function spendByPlace(
  trips: readonly { trip: Pick<Travel, "countryCode" | "region">; stats: TripStats }[],
): PlaceSpend[] {
  const by = new Map<string, PlaceSpend>();
  for (const { trip, stats } of trips) {
    const key = trip.region ? `${trip.countryCode}:${trip.region}` : trip.countryCode;
    const p = by.get(key) ?? {
      key,
      countryCode: trip.countryCode,
      region: trip.region,
      trips: 0,
      days: 0,
      spentCents: 0,
      unconverted: [],
    };
    p.trips += 1;
    p.days += stats.days;
    p.spentCents += stats.spentCents;
    p.unconverted = [...new Set([...p.unconverted, ...stats.unconverted])].sort();
    by.set(key, p);
  }
  return [...by.values()].sort((a, b) => b.spentCents - a.spentCents);
}

/** Twelve whole months ending this month, or at the last trip when that was before. */
export function timelineRange(
  trips: readonly TripDates[],
  now: Date,
): { from: string; to: string; current: boolean } {
  const month = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const start = (m: number) => Date.UTC(Math.floor(m / 12), m % 12, 1);
  const last = Math.max(...trips.map((t) => month(t.endDate)));
  const current = last > month(now) - 12;
  const end = current ? month(now) : last;
  return { from: isoDay(start(end - 11)), to: isoDay(start(end + 1) - DAY_MS), current };
}
