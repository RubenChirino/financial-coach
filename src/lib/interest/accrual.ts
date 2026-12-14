/**
 * Estimated interest on a money account, from its daily balances and the
 * rates it had. Pure (no database), so it is tested directly and runs in
 * client components too.
 *
 * Rates are yearly AER (the figure banks quote, compounding included), so a
 * day earns `(1 + AER)^(1/365) − 1` of that day's balance. Only a positive
 * balance earns. Past days use the balance the app recorded, which never
 * includes this interest (it is an estimate, not money the app adds); days
 * ahead start from today's balance and let the interest compound, as it does
 * at the bank. Amounts are in the account's own currency, in cents.
 */

import { type BalancePoint, daysBetween, utcDay } from "@/lib/accounts/series";

/** A rate from `from` (UTC day, "YYYY-MM-DD") until the next period; null = none. */
export interface RatePeriod {
  from: string;
  rateBps: number | null;
}

/** One bar: what was earned up to today and what is still expected after it. */
export interface InterestBucket {
  /** "YYYY-MM" or "YYYY". */
  key: string;
  earnedCents: number;
  projectedCents: number;
}

export interface InterestView {
  currency: string;
  /** The rate in force now; null when it was cleared (the history stays). */
  rateBps: number | null;
  /** First day with both a rate and a known balance; earnings are counted from it. */
  since: string;
  /** True when a rate held before `since`, on days whose balance isn't known. */
  partial: boolean;
  /** From the later of `since`'s month and five months ago, to six months ahead. */
  months: InterestBucket[];
  /** From `since`'s year to next year. */
  years: InterestBucket[];
  totalEarnedCents: number;
  thisMonth: InterestBucket;
  /** Expected over the next 3, 6 and 12 whole months after this one. */
  next: { 3: number; 6: number; 12: number };
  /** True when some past balances were worked back from transactions. */
  approximate: boolean;
}

const DAY_MS = 86_400_000;
const MONTHS_BACK = 5;
const MONTHS_AHEAD = 6;
const PROJECT_MONTHS = 12;

/** A day's share of a yearly AER in basis points. */
export function dailyRate(rateBps: number): number {
  return (1 + rateBps / 10_000) ** (1 / 365) - 1;
}

/** About a month's interest on a balance: what a row shows next to the rate. */
export function monthlyEstimate(balanceCents: number, rateBps: number): number {
  if (balanceCents <= 0 || rateBps <= 0) return 0;
  return Math.round(balanceCents * ((1 + rateBps / 10_000) ** (1 / 12) - 1));
}

/** The rate on `day`: the last period starting on or before it. Periods oldest first. */
export function rateOn(periods: readonly RatePeriod[], day: string): number | null {
  let rate: number | null = null;
  for (const p of periods) {
    if (p.from > day) break;
    rate = p.rateBps;
  }
  return rate;
}

const monthOf = (day: string) => day.slice(0, 7);
const yearOf = (day: string) => day.slice(0, 4);

function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

function lastDayOfMonth(month: string): string {
  return utcDay(Date.parse(`${addMonths(month, 1)}-01T00:00:00Z`) - DAY_MS);
}

/**
 * Interest per day up to today, from the recorded balances. `points` are one
 * per day, oldest first (as `getAccountSeries` gives them); days before the
 * first rate earn nothing.
 */
export function earnedByDay(
  points: readonly BalancePoint[],
  periods: readonly RatePeriod[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of points) {
    const rate = rateOn(periods, p.date);
    if (rate === null || rate <= 0 || p.balanceCents <= 0) continue;
    out.set(p.date, p.balanceCents * dailyRate(rate));
  }
  return out;
}

/**
 * Interest per day after `today` up to `until`, starting from today's
 * balance and compounding daily at one rate.
 */
export function projectedByDay(
  balanceCents: number,
  rateBps: number | null,
  today: string,
  until: string,
): Map<string, number> {
  const out = new Map<string, number>();
  if (rateBps === null || rateBps <= 0 || balanceCents <= 0) return out;
  const r = dailyRate(rateBps);
  let balance = balanceCents;
  const start = utcDay(Date.parse(`${today}T00:00:00Z`) + DAY_MS);
  if (start > until) return out;
  for (const day of daysBetween(start, until)) {
    const interest = balance * r;
    out.set(day, interest);
    balance += interest;
  }
  return out;
}

function sumBy(days: ReadonlyMap<string, number>, keyOf: (day: string) => string) {
  const out = new Map<string, number>();
  for (const [day, v] of days) out.set(keyOf(day), (out.get(keyOf(day)) ?? 0) + v);
  return out;
}

/**
 * Everything the interest overview shows for one account. `points` run up to
 * and including `today`; `balanceCents` is today's balance; `periods` are the
 * account's rates, oldest first. Points before `knownFrom` are not the
 * account's real balance (none was recorded, or it was in another currency),
 * so they earn nothing. Null when no rate ever held.
 */
export function buildInterestView(input: {
  currency: string;
  points: readonly BalancePoint[];
  periods: readonly RatePeriod[];
  balanceCents: number;
  knownFrom: string;
  today: string;
}): InterestView | null {
  const { points, periods, balanceCents, knownFrom, today } = input;
  const first = periods.find((p) => p.rateBps !== null);
  if (!first) return null;
  const partial = knownFrom > first.from;
  const since = partial ? knownFrom : first.from;
  const rateBps = rateOn(periods, today);

  const thisMonth = monthOf(today);
  const projectUntil = lastDayOfMonth(addMonths(thisMonth, PROJECT_MONTHS));
  const earned = earnedByDay(
    points.filter((p) => p.date >= since && p.date <= today),
    periods,
  );
  const projected = projectedByDay(balanceCents, rateBps, today, projectUntil);

  const earnedMonths = sumBy(earned, monthOf);
  const projectedMonths = sumBy(projected, monthOf);
  const earnedYears = sumBy(earned, yearOf);
  const projectedYears = sumBy(projected, yearOf);

  const bucket = (
    key: string,
    e: ReadonlyMap<string, number>,
    p: ReadonlyMap<string, number>,
  ): InterestBucket => ({
    key,
    earnedCents: Math.round(e.get(key) ?? 0),
    projectedCents: Math.round(p.get(key) ?? 0),
  });

  const sinceMonth = monthOf(since);
  const back = addMonths(thisMonth, -MONTHS_BACK);
  // biome-ignore lint/complexity/useMathMinMax: "YYYY-MM" strings, not numbers.
  const firstMonth = sinceMonth > back ? sinceMonth : back;
  const months: InterestBucket[] = [];
  for (let m = firstMonth; m <= addMonths(thisMonth, MONTHS_AHEAD); m = addMonths(m, 1)) {
    months.push(bucket(m, earnedMonths, projectedMonths));
  }

  const years: InterestBucket[] = [];
  const lastYear = Number(yearOf(today)) + 1;
  for (let y = Number(yearOf(since)); y <= lastYear; y++) {
    const key = String(y);
    // Next year: twelve months of projection reach into it, not across it.
    const full = y === lastYear ? projectedYearFull(balanceCents, rateBps, today) : null;
    years.push(
      full === null
        ? bucket(key, earnedYears, projectedYears)
        : { key, earnedCents: 0, projectedCents: full },
    );
  }

  const nextMonths = (n: number) => {
    let total = 0;
    for (let i = 1; i <= n; i++) total += projectedMonths.get(addMonths(thisMonth, i)) ?? 0;
    return Math.round(total);
  };

  return {
    currency: input.currency.toUpperCase(),
    rateBps,
    since,
    partial,
    months,
    years,
    totalEarnedCents: Math.round([...earned.values()].reduce((a, b) => a + b, 0)),
    thisMonth: bucket(thisMonth, earnedMonths, projectedMonths),
    next: { 3: nextMonths(3), 6: nextMonths(6), 12: nextMonths(12) },
    approximate: points.some((p) => p.date >= since && p.approximate),
  };
}

/** Next calendar year's interest if today's balance and rate held. */
function projectedYearFull(balanceCents: number, rateBps: number | null, today: string): number {
  const next = Number(yearOf(today)) + 1;
  const all = projectedByDay(balanceCents, rateBps, today, `${next}-12-31`);
  let total = 0;
  for (const [day, v] of all) if (day.startsWith(String(next))) total += v;
  return Math.round(total);
}
