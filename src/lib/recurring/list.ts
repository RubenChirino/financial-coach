import "server-only";

import { and, desc, eq, gt } from "drizzle-orm";
import { db } from "@/db/client";
import { categories, recurringSubscriptions } from "@/db/schema";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";

export interface SubscriptionRow {
  id: number;
  merchantName: string;
  averageAmountCents: number;
  /**
   * Upper-case code of `averageAmountCents`, as detection stored it. NULL for
   * a row from before the column, until detection runs again.
   */
  currency: string | null;
  frequencyDays: number;
  lastSeenAt: Date;
  isActive: boolean;
  categoryId: number | null;
  categoryNameEs: string | null;
  categoryNameEn: string | null;
  categoryColor: string | null;
  categoryIcon: string | null;
}

/**
 * The user's recurring charges. With `includeIncome`, recurring deposits too:
 * they are stored with a negative average.
 */
export async function listRecurringSubscriptions(
  userId: number,
  { includeIncome = false }: { includeIncome?: boolean } = {},
): Promise<SubscriptionRow[]> {
  const rows = await db
    .select({
      id: recurringSubscriptions.id,
      merchantName: recurringSubscriptions.merchantName,
      averageAmountCents: recurringSubscriptions.averageAmountCents,
      currency: recurringSubscriptions.currency,
      frequencyDays: recurringSubscriptions.frequencyDays,
      lastSeenAt: recurringSubscriptions.lastSeenAt,
      isActive: recurringSubscriptions.isActive,
      categoryId: recurringSubscriptions.categoryId,
      categoryNameEs: categories.nameEs,
      categoryNameEn: categories.nameEn,
      categoryColor: categories.color,
      categoryIcon: categories.icon,
    })
    .from(recurringSubscriptions)
    .leftJoin(categories, eq(categories.id, recurringSubscriptions.categoryId))
    // Subscriptions UI is for spending only — recurring inflows (payroll etc.)
    // are stored with negative `averageAmountCents` and feed the forecast
    // (`includeIncome`), but they don't belong in the "subscriptions" list
    // which the user reads as "things charging me". Filter them out here.
    .where(
      and(
        eq(recurringSubscriptions.userId, userId),
        includeIncome ? undefined : gt(recurringSubscriptions.averageAmountCents, 0),
      ),
    )
    // Active first, then by amount-per-month descending.
    .orderBy(
      desc(recurringSubscriptions.isActive),
      desc(recurringSubscriptions.averageAmountCents),
    );
  return rows;
}

/**
 * Normalise to a monthly cents figure. Weekly = ×4.345, biweekly = ×2.172,
 * monthly = ×1, quarterly = ×0.333, yearly = ×0.0833.
 *
 * We expose this as a function (not just inline math) so the dashboard widget
 * and the advisor context use the exact same arithmetic.
 */
export function monthlyEquivalentCents(averageAmountCents: number, frequencyDays: number): number {
  if (frequencyDays <= 0) return 0;
  const perMonth = 30 / frequencyDays;
  return Math.round(averageAmountCents * perMonth);
}

/** Charges a year for each cadence detection stores, so "yearly" is exact. */
const CHARGES_A_YEAR: Readonly<Record<number, number>> = { 7: 52, 14: 26, 30: 12, 90: 4, 365: 1 };

/** What a subscription costs a year, from its average charge. */
export function yearlyCents(averageAmountCents: number, frequencyDays: number): number {
  if (frequencyDays <= 0) return 0;
  return Math.round(averageAmountCents * (CHARGES_A_YEAR[frequencyDays] ?? 365 / frequencyDays));
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface UpcomingRenewal {
  id: number;
  merchantName: string;
  /** In `currency`, the subscription's own; shown as is, never summed. */
  amountCents: number;
  /** Null when the unit isn't known: show the number without a currency. */
  currency: string | null;
  frequencyDays: number;
  nextChargeAt: Date;
  /** Calendar days (UTC, like the dates shown) from today: 0 is today, 1 tomorrow. */
  daysUntil: number;
  /** Every charge expected in the window, as timestamps; the first is `nextChargeAt`. */
  chargesAt: number[];
  categoryColor: string | null;
  categoryIcon: string | null;
}

/**
 * Active subscriptions whose next expected charge falls within `withinDays`.
 * The next charge is `lastSeenAt + frequencyDays`, rolled forward by whole
 * cycles until it lands in the future (so a sub last seen a cycle ago still
 * projects to its upcoming date). Sorted soonest-first.
 */
export async function getUpcomingRenewals(
  userId: number,
  /** `now`: the caller's clock, when it also places these on a time axis. */
  opts?: { withinDays?: number; now?: Date },
): Promise<UpcomingRenewal[]> {
  const withinDays = Math.max(1, Math.min(opts?.withinDays ?? 35, 95));
  const subs = await listRecurringSubscriptions(userId);
  const now = opts?.now?.getTime() ?? Date.now();
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const until = now + withinDays * DAY_MS;
  const out: UpcomingRenewal[] = [];
  for (const s of subs) {
    if (!s.isActive || s.frequencyDays <= 0) continue;
    const cycleMs = s.frequencyDays * DAY_MS;
    let next = s.lastSeenAt.getTime() + cycleMs;
    // Bank dates are midnight: a charge due today isn't past until tomorrow.
    while (next < today) next += cycleMs;
    if (next > until) continue;
    const chargesAt: number[] = [];
    for (let at = next; at <= until; at += cycleMs) chargesAt.push(at);
    out.push({
      id: s.id,
      merchantName: s.merchantName,
      amountCents: s.averageAmountCents,
      currency: s.currency,
      frequencyDays: s.frequencyDays,
      nextChargeAt: new Date(next),
      daysUntil: Math.floor((next - today) / DAY_MS),
      chargesAt,
      categoryColor: s.categoryColor,
      categoryIcon: s.categoryIcon,
    });
  }
  out.sort((a, b) => a.nextChargeAt.getTime() - b.nextChargeAt.getTime());
  return out;
}

export interface SubscriptionInHome extends SubscriptionRow {
  /**
   * `averageAmountCents` in the home currency, at the latest stored rate.
   * Null when it can't be known: no rate for its currency, or a row from
   * before the currency column (whose unit is unknown).
   */
  homeAverageCents: number | null;
  /**
   * What it costs a month in the home currency, rounded once from the stored
   * average; null whenever `homeAverageCents` is.
   */
  homeMonthlyCents: number | null;
  /** The same for a year. */
  homeYearlyCents: number | null;
}

/**
 * `listRecurringSubscriptions` with each average converted to the home
 * currency, for every reader that adds subscriptions up or compares them with
 * home-currency figures. Rates are synced first when missing or old.
 */
export async function listSubscriptionsInHome(
  userId: number,
  /** The caller's, when it adds these to figures it read by its own. */
  homeCurrency?: string,
): Promise<{ home: string; rows: SubscriptionInHome[] }> {
  const [subs, home] = await Promise.all([
    listRecurringSubscriptions(userId),
    homeCurrency ?? homeCurrencyOf(userId),
  ]);
  const rates = await syncedHomeRates(subscriptionCurrencies(subs), home);
  return { home, rows: subscriptionsInHome(subs, rates, home) };
}

/** The currencies a set of subscriptions needs rates for (unknown ones skipped). */
export function subscriptionCurrencies(subs: readonly SubscriptionRow[]): string[] {
  return subs.flatMap((s) => (s.currency ? [s.currency] : []));
}

/**
 * Converts each subscription's average with rates already loaded (units of
 * `home` per unit, as `syncedHomeRates` returns them), for a reader that
 * converts other amounts too and needs them all on one rate snapshot.
 */
export function subscriptionsInHome(
  subs: readonly SubscriptionRow[],
  rates: Readonly<Record<string, number>>,
  home: string,
): SubscriptionInHome[] {
  return subs.map((s) => {
    const currency = s.currency?.toUpperCase() ?? null;
    const rate = currency === home ? 1 : currency ? rates[currency] : undefined;
    return {
      ...s,
      homeAverageCents: rate === undefined ? null : Math.round(s.averageAmountCents * rate),
      homeMonthlyCents:
        rate === undefined
          ? null
          : monthlyEquivalentCents(s.averageAmountCents * rate, s.frequencyDays),
      homeYearlyCents:
        rate === undefined ? null : yearlyCents(s.averageAmountCents * rate, s.frequencyDays),
    };
  });
}

export interface SubscriptionsTotals {
  activeCount: number;
  /** In the home currency: the sum of what could be converted. */
  monthlyTotalCents: number;
  /** The same subscriptions over a year. */
  yearlyTotalCents: number;
  /** Currencies with no stored rate, whose subscriptions are left out of the total. */
  unconverted: string[];
  /**
   * Subscriptions from before the currency column whose unit is still
   * unknown, left out of the total too.
   */
  unknownCurrency: number;
}

/** True when `monthlyTotalCents` covers every active subscription. */
export function isCompleteTotal(t: SubscriptionsTotals): boolean {
  return t.unconverted.length === 0 && t.unknownCurrency === 0;
}

/**
 * Active subscriptions and their monthly cost in the home currency. Each is
 * converted from its own currency; one that can't be (no rate, or a currency
 * still unknown) is left out of the total and reported, never added in mixed
 * units.
 */
export async function getActiveSubscriptionsTotals(
  userId: number,
  /** The caller's, when it shows these next to figures it read by its own. */
  homeCurrency?: string,
): Promise<SubscriptionsTotals> {
  return subscriptionsTotalsOf((await listSubscriptionsInHome(userId, homeCurrency)).rows);
}

/** `getActiveSubscriptionsTotals` over rows already read and converted. */
export function subscriptionsTotalsOf(rows: readonly SubscriptionInHome[]): SubscriptionsTotals {
  const active = rows.filter((r) => r.isActive);
  let total = 0;
  let yearly = 0;
  const unconverted = new Set<string>();
  let unknownCurrency = 0;
  for (const r of active) {
    if (r.homeMonthlyCents !== null) {
      total += r.homeMonthlyCents;
      yearly += r.homeYearlyCents ?? 0;
    } else if (r.currency) unconverted.add(r.currency.toUpperCase());
    else unknownCurrency++;
  }
  return {
    activeCount: active.length,
    monthlyTotalCents: total,
    yearlyTotalCents: yearly,
    unconverted: [...unconverted].sort(),
    unknownCurrency,
  };
}
