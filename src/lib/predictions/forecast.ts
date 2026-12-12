import "server-only";

import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { transactions } from "@/db/schema";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import { monthRange } from "@/lib/dates";
import { normalizeMerchant } from "@/lib/merchant";
import { REBUILD_CHARGES, seriesKeyFor } from "@/lib/recurring/detect";
import {
  listRecurringSubscriptions,
  type SubscriptionInHome,
  type SubscriptionRow,
  subscriptionCurrencies,
  subscriptionsInHome,
} from "@/lib/recurring/list";
import { mean, median, stdDev } from "@/lib/stats";
import { type CurrencySums, totalsInHome } from "@/lib/transactions/totals";

/**
 * Forecasting strategy
 * --------------------
 * We deliberately avoid ML/regression here — with only a few months of
 * personal banking data the variance is too high for any fancy model to add
 * real signal, and the user has to *trust* the number. Instead we layer
 * transparent components the UI can explain in one paragraph:
 *
 *   Fixed income
 *     (a) recurring inflows from the strict detector (payroll with stable
 *     amount + monthly cadence) PLUS (b) habitual income — a payer seen in
 *     2+ months whose monthly total is stable. The habitual layer catches
 *     salary that varies a few % month-to-month (variable bonuses, taxes
 *     adjustments) which the strict detector rejects.
 *
 *   Fixed outflows (recurring)
 *     Detected recurring outflows from the subscriptions table — Netflix,
 *     gym, mortgage. The most certain part of next month's bill.
 *
 *   Habitual outflows
 *     Merchants the user pays often (groceries, fuel) where each charge
 *     varies but the monthly total at that merchant is stable. Median of
 *     monthly totals is the predictable baseline. This catches the
 *     Mercadona pattern that the per-transaction detector misses.
 *
 *   Variable outflows
 *     Per-month residual = monthly spend − recurring − habitual, floored
 *     at 0. The MEDIAN of those residuals is what we project. Median (not
 *     mean) keeps a single high-spend month — moving deposit, holiday,
 *     emergency — from inflating the projection for unrelated future months.
 *
 *   Projected income   = fixed income (or median monthly income if nothing
 *                                       habitual detected).
 *   Projected spending = recurring + habitual + variable median.
 *   Projected savings  = projected income − projected spending.
 *
 * The function returns the per-month projection AND every input that fed
 * into it so the UI can show the user *why* the number is what it is.
 * Honest forecasts beat black-box ones in a coaching app.
 *
 * Currency
 *   Every figure is in the user's home currency. Transactions are summed per
 *   currency and each sum converted at the latest stored ECB rate; recurring
 *   charges use their own converted averages. An amount in a currency with no
 *   rate is left out and its currency listed in `unconverted`, never added in
 *   mixed units, so callers can tell an incomplete forecast from a complete one
 *   (`isCompleteForecast`).
 */

export interface HabitualMerchant {
  merchant: string;
  monthlyMedianCents: number;
  monthsSeen: number;
}

export interface HabitualIncomeSource {
  source: string;
  monthlyMedianCents: number;
  monthsSeen: number;
}

export interface RecurringInflow {
  source: string;
  monthlyEquivCents: number;
  frequencyDays: number;
}

export interface ForecastInputs {
  trailingMonths: number;
  avgMonthlyIncomeCents: number;
  avgMonthlyExpenseCents: number;
  /** Median of (monthly_expense − recurring − habitual), floored at 0. */
  variableMonthlyExpenseCents: number;
  recurringMonthlyOutCents: number;
  recurringMonthlyInCents: number;
  habitualMonthlyOutCents: number;
  habitualMonthlyInCents: number;
  /** Per-historical-month breakdown so the UI can show the trend. */
  history: { month: string; incomeCents: number; expenseCents: number; netCents: number }[];
  /** Top recurring outflows (already monthly-normalized). */
  recurringSubscriptions: {
    merchant: string;
    monthlyEquivCents: number;
    frequencyDays: number;
  }[];
  /** Detected recurring inflows (payroll-style deposits). */
  recurringInflows: RecurringInflow[];
  /** Habitual variable merchants — frequent but per-tx amount fluctuates. */
  habitualMerchants: HabitualMerchant[];
  /** Habitual income sources — payer present in ≥ 2 months with stable monthly totals. */
  habitualIncomes: HabitualIncomeSource[];
}

export interface ForecastMonth {
  /** YYYY-MM */
  month: string;
  projectedIncomeCents: number;
  projectedExpenseCents: number;
  projectedNetCents: number;
}

export interface SpendingForecast {
  generatedAt: string;
  /** The user's home currency: every amount is converted into it. */
  currency: string;
  /**
   * Currencies left out of the history, habitual or recurring inputs because
   * no exchange rate is stored for them yet. Non-empty means the projection
   * is missing those amounts.
   */
  unconverted: string[];
  /**
   * Active recurring charges from before the subscription currency column,
   * whose unit is unknown, left out until detection runs again.
   */
  unknownCurrencySubscriptions: number;
  months: ForecastMonth[];
  inputs: ForecastInputs;
  /** Cumulative net (savings or shortfall) across the projected window. */
  cumulativeNetCents: number;
  /**
   * `low` when we have <2 months of data, `medium` when 2-3, `high` when ≥4.
   * Surfaced in the UI so the user calibrates their trust.
   */
  confidence: "low" | "medium" | "high";
}

const DEFAULT_HORIZON_MONTHS = 3;
const TRAILING_WINDOW_MONTHS = 3;
const MAX_LOOKBACK_MONTHS = 12;
const HABITUAL_MIN_MONTHS = 2;
const HABITUAL_MIN_MONTHLY_CENTS = 3000; // €30 floor — drop noise
const HABITUAL_MAX_COV = 0.6;

/** True when the forecast covers every amount: nothing was left out for want of a rate. */
export function isCompleteForecast(
  f: Pick<SpendingForecast, "unconverted" | "unknownCurrencySubscriptions">,
): boolean {
  return f.unconverted.length === 0 && f.unknownCurrencySubscriptions === 0;
}

/** Units of `home` per unit of `currency`; undefined when no rate is stored. */
function rateOf(currency: string, rates: Readonly<Record<string, number>>, home: string) {
  const ccy = currency.toUpperCase();
  return ccy === home ? 1 : rates[ccy];
}

type HistoryMonth = { month: string; incomeCents: number; expenseCents: number; netCents: number };

function buildAccountFilter(accountId: number | undefined) {
  return accountId != null ? eq(transactions.accountId, accountId) : undefined;
}

/**
 * Income/expense per historical month and currency, raw: converted later by
 * `monthlyHistoryInHome`. Excludes the in-progress current month so a partial
 * month doesn't pull averages down.
 */
async function getMonthlyHistoryRows(
  userId: number,
  now: Date,
  accountId?: number,
): Promise<{ month: string; sums: CurrencySums }[]> {
  const currentMonthStart = monthRange(0, now).start;
  const lookbackStart = monthRange(-MAX_LOOKBACK_MONTHS, now).start;

  const conditions = [
    eq(transactions.userId, userId),
    gte(transactions.bookingDate, lookbackStart),
    lt(transactions.bookingDate, currentMonthStart),
    // Internal transfers are neither income nor expense — exclude from history.
    isNull(transactions.transferGroupId),
  ];
  const accountFilter = buildAccountFilter(accountId);
  if (accountFilter) conditions.push(accountFilter);

  const month = sql<string>`strftime('%Y-%m', ${transactions.bookingDate} / 1000, 'unixepoch')`;
  const rows = await db
    .select({
      month,
      currency: transactions.currency,
      income: sql<number>`coalesce(sum(case when ${transactions.amountCents} > 0 then ${transactions.amountCents} else 0 end), 0)`,
      expense: sql<number>`coalesce(sum(case when ${transactions.amountCents} < 0 then -${transactions.amountCents} else 0 end), 0)`,
    })
    .from(transactions)
    .where(and(...conditions))
    .groupBy(month, transactions.currency);

  return rows.map((r) => ({
    month: String(r.month),
    sums: {
      currency: r.currency,
      inCents: Number(r.income) || 0,
      outCents: Number(r.expense) || 0,
    },
  }));
}

/**
 * The last `wantMonths` months with any activity, oldest → newest, each
 * converted to `home`. Which months are looked at doesn't depend on rates,
 * but one with nothing convertible is left out: its zeros would count as a
 * month without income or spending. Its currency is in `unconverted` either way.
 */
function monthlyHistoryInHome(
  rows: readonly { month: string; sums: CurrencySums }[],
  wantMonths: number,
  rates: Readonly<Record<string, number>>,
  home: string,
): { history: HistoryMonth[]; unconverted: string[] } {
  const byMonth = new Map<string, CurrencySums[]>();
  for (const r of rows) {
    if (r.sums.inCents === 0 && r.sums.outCents === 0) continue;
    const sums = byMonth.get(r.month) ?? [];
    sums.push(r.sums);
    byMonth.set(r.month, sums);
  }
  const months = [...byMonth.keys()].sort().slice(-wantMonths);
  const unconverted = new Set<string>();
  const history = months.flatMap((month) => {
    const sums = byMonth.get(month) ?? [];
    const totals = totalsInHome(sums, rates, home);
    for (const c of totals.unconverted) unconverted.add(c);
    if (sums.every((s) => rateOf(s.currency, rates, home) === undefined)) return [];
    return [
      {
        month,
        incomeCents: totals.inCents,
        expenseCents: totals.outCents,
        netCents: totals.netCents,
      },
    ];
  });
  return { history, unconverted: [...unconverted] };
}

interface HabitualEntry {
  display: string;
  monthlyMedianCents: number;
  monthsSeen: number;
}

interface HabitualRow {
  merchant: string | null;
  rawDescription: string | null;
  month: string;
  currency: string;
  /** One payment's amount, always positive. */
  amountCents: number;
  /** Always positive: the total of that month's payments of `amountCents`. */
  cents: number;
}

/**
 * Per party (merchant name and description as stored), month, currency and
 * amount, the total moved in one direction over the window: `"out"` for spending
 * (negative tx), `"in"` for income (positive tx).
 */
async function getHabitualRows(
  userId: number,
  direction: "in" | "out",
  windowStart: Date,
  windowEnd: Date,
  accountId?: number,
): Promise<HabitualRow[]> {
  const signFilter =
    direction === "out" ? lt(transactions.amountCents, 0) : sql`${transactions.amountCents} > 0`;
  const conditions = [
    eq(transactions.userId, userId),
    gte(transactions.bookingDate, windowStart),
    lt(transactions.bookingDate, windowEnd),
    signFilter,
    // Habitual spend/income shouldn't count money shuffled between own accounts.
    isNull(transactions.transferGroupId),
  ];
  const accountFilter = buildAccountFilter(accountId);
  if (accountFilter) conditions.push(accountFilter);

  const month = sql<string>`strftime('%Y-%m', ${transactions.bookingDate} / 1000, 'unixepoch')`;
  const rows = await db
    .select({
      merchant: transactions.merchantName,
      rawDescription: transactions.rawDescription,
      month,
      currency: transactions.currency,
      amountCents: sql<number>`abs(${transactions.amountCents})`,
      cents: sql<number>`sum(abs(${transactions.amountCents}))`,
    })
    .from(transactions)
    .where(and(...conditions))
    .groupBy(
      transactions.merchantName,
      transactions.rawDescription,
      month,
      transactions.currency,
      transactions.amountCents,
    );
  return rows.map((r) => ({
    ...r,
    month: String(r.month),
    amountCents: Number(r.amountCents),
    cents: Number(r.cents) || 0,
  }));
}

/**
 * The recurring charges and deposits already counted on their own, so their
 * transactions aren't counted again as habitual: per direction and merchant,
 * the currencies of its series, or "any" when a series' currency is unknown.
 * A merchant's transactions in another currency are not that series.
 */
type RecurringKeys = Map<string, Set<string> | "any">;

const recurringKey = (direction: "in" | "out", merchant: string) =>
  `${direction}:${normalizeMerchant(merchant)}`;

function isRecurring(
  keys: RecurringKeys,
  direction: "in" | "out",
  merchant: string,
  currency: string,
): boolean {
  const currencies = keys.get(recurringKey(direction, merchant));
  return currencies === "any" || (currencies?.has(currency.toUpperCase()) ?? false);
}

/** The keys of `rows`' active series; see `RecurringKeys`. */
function recurringKeysOf(
  rows: readonly {
    isActive: boolean;
    averageAmountCents: number;
    merchantName: string;
    currency: string | null;
  }[],
): RecurringKeys {
  const keys: RecurringKeys = new Map();
  for (const s of rows) {
    if (!s.isActive) continue;
    const key = recurringKey(s.averageAmountCents < 0 ? "in" : "out", s.merchantName);
    const known = keys.get(key);
    if (s.currency === null) keys.set(key, "any");
    else if (known !== "any") {
      keys.set(key, (known ?? new Set<string>()).add(s.currency.toUpperCase()));
    }
  }
  return keys;
}

/**
 * Splits this account's rows by whether they are charges of a series paid
 * from another account now (a paycheck that moved). That account already
 * projects the series, so here its old charges are neither habitual nor part
 * of a typical month. Only payments within the series' amounts (`ranges`, from
 * `chargeRanges`) are its charges: other purchases from the same merchant stay
 * this account's own.
 */
function splitMoved(
  rows: readonly HabitualRow[],
  direction: "in" | "out",
  ranges: ReadonlyMap<string, readonly AmountRange[]>,
): { own: HabitualRow[]; moved: HabitualRow[] } {
  const own: HabitualRow[] = [];
  const moved: HabitualRow[] = [];
  for (const r of rows) {
    const party = (r.merchant ?? r.rawDescription ?? "").trim();
    const key = party && seriesKeyFor(party, direction === "in" ? 1 : -1);
    const series = (key && ranges.get(`${key} ${r.currency.toUpperCase()}`)) || [];
    (series.some((s) => r.amountCents >= s.low && r.amountCents <= s.high) ? moved : own).push(r);
  }
  return { own, moved };
}

/** Each month's total of `rows`, in `home`; a currency without a rate is left out. */
function totalByMonth(
  rows: readonly HabitualRow[],
  rates: Readonly<Record<string, number>>,
  home: string,
): Map<string, number> {
  const byMonth = new Map<string, number>();
  for (const r of rows) {
    const rate = rateOf(r.currency, rates, home);
    if (rate === undefined) continue;
    byMonth.set(r.month, (byMonth.get(r.month) ?? 0) + r.cents * rate);
  }
  return byMonth;
}

type PartyMonths = Map<string, { display: string; perMonth: Map<string, Map<string, number>> }>;

/** Rows grouped by party (normalized name) → month → currency → total cents. */
function groupByParty(
  rows: readonly HabitualRow[],
  direction: "in" | "out",
  recurring: RecurringKeys,
): PartyMonths {
  const byParty: PartyMonths = new Map();
  for (const r of rows) {
    // For income, merchant_name is often null (the bank stores the payer in
    // the description); fall back to the raw description so we don't lose
    // payroll deposits with no merchant_name.
    const displayRaw = (r.merchant ?? r.rawDescription ?? "").trim();
    const key = displayRaw ? normalizeMerchant(displayRaw) : "";
    if (!key || isRecurring(recurring, direction, displayRaw, r.currency)) continue;

    const entry = byParty.get(key) ?? { display: displayRaw, perMonth: new Map() };
    byParty.set(key, entry);
    const ccy = r.currency.toUpperCase();
    const byCcy = entry.perMonth.get(r.month) ?? new Map<string, number>();
    byCcy.set(ccy, (byCcy.get(ccy) ?? 0) + r.cents);
    entry.perMonth.set(r.month, byCcy);
  }
  return byParty;
}

/**
 * Each month's total in `home`: every currency's sum converted, those without
 * a rate left out and added to `unconverted`. A month with nothing
 * convertible is not a month seen at a known amount, so it is dropped.
 */
function monthTotalsInHome(
  perMonth: Map<string, Map<string, number>>,
  rates: Readonly<Record<string, number>>,
  home: string,
  unconverted: Set<string>,
): number[] {
  const totals: number[] = [];
  for (const byCcy of perMonth.values()) {
    let total = 0;
    let converted = false;
    for (const [ccy, cents] of byCcy) {
      const rate = rateOf(ccy, rates, home);
      if (rate === undefined) {
        unconverted.add(ccy);
        continue;
      }
      total += Math.round(cents * rate);
      converted = true;
    }
    if (converted) totals.push(total);
  }
  return totals;
}

/**
 * Generic "habitual party" detector — works for both outflows (merchants we
 * pay) and inflows (payers we receive from). For each party, build a
 * per-month total over the window, in `home`. Keep the party if it's seen in
 * ≥ HABITUAL_MIN_MONTHS with a median monthly total ≥ HABITUAL_MIN_MONTHLY_CENTS
 * and a CoV across monthly totals ≤ HABITUAL_MAX_COV. The predictable amount
 * per month is the MEDIAN of monthly totals — resistant to one-off outliers
 * like a big restock or a one-time bonus payment.
 *
 * Each party's month is summed per currency, then each sum converted; a sum
 * in a currency without a rate is left out and its currency reported.
 */
function detectHabitualParties(
  rows: readonly HabitualRow[],
  direction: "in" | "out",
  recurring: RecurringKeys,
  rates: Readonly<Record<string, number>>,
  home: string,
): { entries: HabitualEntry[]; unconverted: string[] } {
  const unconverted = new Set<string>();
  const detected: HabitualEntry[] = [];
  for (const { display, perMonth } of groupByParty(rows, direction, recurring).values()) {
    const totals = monthTotalsInHome(perMonth, rates, home, unconverted);
    if (totals.length < HABITUAL_MIN_MONTHS) continue;
    const med = median(totals);
    if (med < HABITUAL_MIN_MONTHLY_CENTS) continue;
    const cov = stdDev(totals) / mean(totals);
    if (cov > HABITUAL_MAX_COV) continue;
    detected.push({
      display,
      monthlyMedianCents: Math.round(med),
      monthsSeen: totals.length,
    });
  }

  detected.sort((a, b) => b.monthlyMedianCents - a.monthlyMedianCents);
  return { entries: detected, unconverted: [...unconverted] };
}

/**
 * Recurring monthly equivalents from the subscriptions table, in the home
 * currency. Convention: averageAmountCents > 0 = outflow, < 0 = inflow. One
 * whose average can't be converted still marks its series as recurring (so it
 * isn't counted again as habitual) but adds no amount: its currency goes
 * to `unconverted`, or it is counted in `unknownCurrency` when that is unknown.
 */
function recurringInHome(rows: readonly SubscriptionInHome[]) {
  let outCents = 0;
  let inCents = 0;
  const outflows: ForecastInputs["recurringSubscriptions"] = [];
  const inflows: RecurringInflow[] = [];
  const keys = recurringKeysOf(rows);
  const unconverted = new Set<string>();
  let unknownCurrency = 0;
  for (const s of rows) {
    if (!s.isActive) continue;
    const monthlyEquiv = s.homeMonthlyCents;
    if (monthlyEquiv === null) {
      if (s.currency) unconverted.add(s.currency.toUpperCase());
      else unknownCurrency++;
      continue;
    }
    // Direction from the stored average: a tiny deposit can round to -0 a month.
    if (s.averageAmountCents < 0) {
      inCents += -monthlyEquiv;
      inflows.push({
        source: s.merchantName,
        monthlyEquivCents: -monthlyEquiv,
        frequencyDays: s.frequencyDays,
      });
    } else {
      outCents += monthlyEquiv;
      outflows.push({
        merchant: s.merchantName,
        monthlyEquivCents: monthlyEquiv,
        frequencyDays: s.frequencyDays,
      });
    }
  }
  outflows.sort((a, b) => b.monthlyEquivCents - a.monthlyEquivCents);
  inflows.sort((a, b) => b.monthlyEquivCents - a.monthlyEquivCents);
  return {
    outCents,
    inCents,
    outflows,
    inflows,
    keys,
    unconverted: [...unconverted],
    unknownCurrency,
  };
}

/** How far from a series' average a payment can be and still be one of its charges. */
const SERIES_AMOUNT_BAND = 0.3;

type Seen = { accountId: number; at: number; cents: number };

const nearAverage = (cents: number, average: number) =>
  Math.abs(cents - average) <= average * SERIES_AMOUNT_BAND;

/** The amounts, always positive, that a series' charges are between. */
interface AmountRange {
  low: number;
  high: number;
}

/**
 * The amounts each series is charged, by `<series key> <currency>`: about its
 * average and, when its latest charges are known, exactly what they were. The
 * average of spread-out charges (100, 300 and 1,000) is near none of them, but
 * it is exactly their mean, which says those are the ones it came from. With
 * any other purchase among them it isn't, and only the average is left to go by.
 */
async function chargeRanges(
  userId: number,
  series: readonly SubscriptionRow[],
): Promise<Map<string, AmountRange[]>> {
  const ranges = new Map<string, AmountRange[]>();
  const wanted = series.flatMap((s) => {
    const key = seriesKeyFor(s.merchantName, -s.averageAmountCents);
    return key && s.currency ? [{ ...s, key: `${key} ${s.currency.toUpperCase()}` }] : [];
  });
  if (wanted.length === 0) return ranges;
  const rows = await db
    .select({
      merchant: transactions.merchantName,
      currency: transactions.currency,
      amountCents: transactions.amountCents,
      at: transactions.bookingDate,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNotNull(transactions.merchantName),
        isNull(transactions.transferGroupId),
        ne(transactions.amountCents, 0),
        lte(
          transactions.bookingDate,
          new Date(Math.max(...wanted.map((s) => s.lastSeenAt.getTime()))),
        ),
      ),
    )
    .orderBy(desc(transactions.bookingDate));
  const keys = new Set(wanted.map((s) => s.key));
  const newestFirst = new Map<string, { at: number; cents: number }[]>();
  for (const r of rows) {
    const key = `${seriesKeyFor(r.merchant ?? "", r.amountCents)} ${r.currency.toUpperCase()}`;
    if (keys.has(key)) {
      append(newestFirst, key, { at: r.at.getTime(), cents: Math.abs(r.amountCents) });
    }
  }
  for (const s of wanted) {
    const average = Math.abs(s.averageAmountCents);
    const charges = (newestFirst.get(s.key) ?? [])
      .filter((c) => c.at <= s.lastSeenAt.getTime())
      .slice(0, REBUILD_CHARGES)
      .map((c) => c.cents);
    // Stored rounded, so half a cent off is still the same mean.
    const mean = charges.reduce((sum, c) => sum + c, 0) / charges.length;
    const known = Math.abs(mean - average) <= 0.5 ? charges : [];
    append(ranges, s.key, {
      low: average * (1 - SERIES_AMOUNT_BAND),
      high: average * (1 + SERIES_AMOUNT_BAND),
    });
    // Those amounts only: one between them may well be another purchase.
    for (const cents of known) append(ranges, s.key, { low: cents, high: cents });
  }
  return ranges;
}

/** Adds to a key's list in place: copying it each time is slow for a long history. */
function append<T>(lists: Map<string, T[]>, key: string, item: T) {
  const list = lists.get(key);
  if (list) list.push(item);
  else lists.set(key, [item]);
}

/**
 * The account each active recurring charge or deposit belongs to, by id: the
 * one its latest transaction in its currency was in (a transfer between
 * accounts is neither). Subscriptions are found across the whole household,
 * so nothing stored says which account pays them. One whose last charge could
 * have been on either of two accounts has no entry: counting it on both would
 * project it twice.
 */
async function seriesOwners(
  userId: number,
  subs: readonly SubscriptionRow[],
): Promise<Map<number, number>> {
  // Paused ones add nothing to a forecast: no need to read the history.
  if (!subs.some((s) => s.isActive)) return new Map();
  const direction = sql<number>`case when ${transactions.amountCents} < 0 then -1 else 1 end`;
  const rows = await db
    .select({
      merchant: transactions.merchantName,
      direction,
      currency: sql<string>`upper(${transactions.currency})`,
      accountId: transactions.accountId,
      amountCents: transactions.amountCents,
      latest: sql<number>`max(${transactions.bookingDate})`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNotNull(transactions.merchantName),
        isNull(transactions.transferGroupId),
        ne(transactions.amountCents, 0),
      ),
    )
    .groupBy(
      transactions.merchantName,
      direction,
      sql`upper(${transactions.currency})`,
      transactions.accountId,
      transactions.amountCents,
    );
  // Each series' own last charge, read at its exact time: the grouping above
  // keeps only the latest time per amount, which a later same-day payment of
  // that amount would hide.
  const lastSeenTimes = [
    ...new Set(subs.filter((s) => s.isActive).map((s) => s.lastSeenAt.getTime())),
  ];
  const atLastSeen = await db
    .select({
      merchant: transactions.merchantName,
      direction,
      currency: sql<string>`upper(${transactions.currency})`,
      accountId: transactions.accountId,
      at: transactions.bookingDate,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNotNull(transactions.merchantName),
        isNull(transactions.transferGroupId),
        ne(transactions.amountCents, 0),
        inArray(
          transactions.bookingDate,
          lastSeenTimes.map((t) => new Date(t)),
        ),
      ),
    );
  const ownByKey = new Map<string, Set<number>>();
  for (const r of atLastSeen) {
    const key = seriesKeyFor(r.merchant ?? "", Number(r.direction));
    if (!key) continue;
    for (const k of [`${key} ${r.currency}`, key]) {
      const at = `${k}@${r.at.getTime()}`;
      ownByKey.set(at, (ownByKey.get(at) ?? new Set<number>()).add(r.accountId));
    }
  }
  const byKey = new Map<string, Seen[]>();
  for (const r of rows) {
    const key = seriesKeyFor(r.merchant ?? "", Number(r.direction));
    if (!key) continue;
    const seen = { accountId: r.accountId, at: Number(r.latest), cents: Math.abs(r.amountCents) };
    // Once for its currency, once for a subscription whose currency is unknown.
    for (const k of [`${key} ${r.currency}`, key]) append(byKey, k, seen);
  }
  return new Map(
    subs.flatMap((s) => {
      const owner = s.isActive ? ownerOf(s, byKey, ownByKey) : undefined;
      return owner === undefined ? [] : [[s.id, owner] as const];
    }),
  );
}

/** The account that paid a series' last charge; undefined when nothing says which. */
function ownerOf(
  s: SubscriptionRow,
  byKey: ReadonlyMap<string, readonly Seen[]>,
  ownByKey: ReadonlyMap<string, ReadonlySet<number>>,
): number | undefined {
  const key = seriesKeyFor(s.merchantName, -s.averageAmountCents);
  if (key === null) return undefined;
  // A series in a known currency goes by its own payments only; a payment in
  // another currency is another series. And by payments of about its amount:
  // a small purchase from the same merchant isn't the charge moving.
  // When no payment is near the average (an average of spread-out charges,
  // like 10 and 30 averaging 20), that is no sign the charge moved: the
  // series' own last charge (its stored last-seen time) says where it is
  // paid, never an unrelated purchase from the same merchant.
  const average = Math.abs(s.averageAmountCents);
  const seriesKey = s.currency ? `${key} ${s.currency.toUpperCase()}` : key;
  const payments = byKey.get(seriesKey) ?? [];
  const near = payments.filter((p) => nearAverage(p.cents, average));
  if (near.length > 0) {
    return near.reduce((a, p) => (p.at > a.at ? p : a)).accountId;
  }
  // Its own last charge, at its exact time: another payment that same day
  // (an unrelated purchase from the merchant) is no evidence of the series.
  // Two accounts at that time (imports date every row at midnight) is none either.
  const [owner, ...others] = ownByKey.get(`${seriesKey}@${s.lastSeenAt.getTime()}`) ?? [];
  return others.length === 0 ? owner : undefined;
}

/**
 * Build a multi-month forecast. Both inputs and projections are returned so
 * the caller can explain the math to the user. Pass `accountId` to scope all
 * stats to a single account; omit to forecast across the whole household.
 */
export async function getSpendingForecast(opts: {
  userId: number;
  horizonMonths?: number;
  accountId?: number;
  /** The caller's home currency, when it shows these next to its own figures. */
  home?: string;
}): Promise<SpendingForecast> {
  const { userId } = opts;
  const horizon = Math.max(1, Math.min(opts.horizonMonths ?? DEFAULT_HORIZON_MONTHS, 6));
  const accountId = opts.accountId;

  // One reference date throughout: the reads below can cross into the next month.
  const now = new Date();
  // Habitual outflows + inflows look at the same trailing window as the
  // income/expense averages so the math stays consistent.
  const trailingStart = monthRange(-TRAILING_WINDOW_MONTHS, now).start;
  const trailingEnd = monthRange(0, now).start;
  // One account's can reach further back: its history may, to fill gaps.
  const rowsStart =
    accountId === undefined ? trailingStart : monthRange(-MAX_LOOKBACK_MONTHS, now).start;
  const [home, historyRows, allSubscriptions, habitualOutRows, habitualInRows] = await Promise.all([
    opts.home ?? homeCurrencyOf(userId),
    getMonthlyHistoryRows(userId, now, accountId),
    listRecurringSubscriptions(userId, { includeIncome: true }),
    getHabitualRows(userId, "out", rowsStart, trailingEnd, accountId),
    getHabitualRows(userId, "in", rowsStart, trailingEnd, accountId),
  ]);
  const owners = accountId === undefined ? null : await seriesOwners(userId, allSubscriptions);
  const subscriptions = owners
    ? allSubscriptions.filter((s) => owners.get(s.id) === accountId)
    : allSubscriptions;
  // One sync and one rate snapshot for every input: subscriptions and
  // transactions are converted at the same rates, so a sync that lands
  // between two reads can't leave them on different ones.
  const rates = await syncedHomeRates(
    [
      ...subscriptionCurrencies(subscriptions),
      ...historyRows.map((r) => r.sums.currency),
      ...habitualOutRows.map((r) => r.currency),
      ...habitualInRows.map((r) => r.currency),
    ],
    home,
  );
  const { history, unconverted: historyUnconverted } = monthlyHistoryInHome(
    historyRows,
    TRAILING_WINDOW_MONTHS,
    rates,
    home,
  );
  const recurring = recurringInHome(subscriptionsInHome(subscriptions, rates, home));
  const { outCents: recurringMonthlyOutCents, inCents: recurringMonthlyInCents, keys } = recurring;

  // For one account, the charges of a series that moved to another are set
  // apart: that account projects them. A series of unknown currency proves
  // nothing moved, and can't say which of this account's payments are its own.
  const movedSeries = owners
    ? allSubscriptions.filter((s) => {
        const owner = owners.get(s.id);
        return s.currency !== null && owner !== undefined && owner !== accountId;
      })
    : [];
  const movedRanges = await chargeRanges(userId, movedSeries);
  const outRows = splitMoved(habitualOutRows, "out", movedRanges);
  const inRows = splitMoved(habitualInRows, "in", movedRanges);
  const recurringHere = owners
    ? recurringKeysOf(subscriptions.filter((s) => s.currency !== null))
    : keys;
  const firstMonth = monthRange(-TRAILING_WINDOW_MONTHS, now).label;
  const recent = (rows: readonly HabitualRow[]) => rows.filter((r) => r.month >= firstMonth);
  const habitualOut = detectHabitualParties(recent(outRows.own), "out", recurringHere, rates, home);
  const habitualIn = detectHabitualParties(recent(inRows.own), "in", recurringHere, rates, home);
  const movedOut = totalByMonth(outRows.moved, rates, home);
  const movedIn = totalByMonth(inRows.moved, rates, home);
  const unconverted = new Set([
    ...historyUnconverted,
    ...recurring.unconverted,
    ...habitualOut.unconverted,
    ...habitualIn.unconverted,
  ]);
  const habitualMerchants: HabitualMerchant[] = habitualOut.entries.map((e) => ({
    merchant: e.display,
    monthlyMedianCents: e.monthlyMedianCents,
    monthsSeen: e.monthsSeen,
  }));
  const habitualIncomes: HabitualIncomeSource[] = habitualIn.entries.map((e) => ({
    source: e.display,
    monthlyMedianCents: e.monthlyMedianCents,
    monthsSeen: e.monthsSeen,
  }));
  const habitualMonthlyOutCents = habitualMerchants.reduce((s, h) => s + h.monthlyMedianCents, 0);
  const habitualMonthlyInCents = habitualIncomes.reduce((s, h) => s + h.monthlyMedianCents, 0);

  const months = history.length;
  const avgMonthlyIncomeCents =
    months > 0 ? Math.round(history.reduce((s, m) => s + m.incomeCents, 0) / months) : 0;
  const avgMonthlyExpenseCents =
    months > 0 ? Math.round(history.reduce((s, m) => s + m.expenseCents, 0) / months) : 0;

  // Variable = monthly expense − recurring − habitual baselines (floored at 0
  // so a noisy detection can't push it negative). Use MEDIAN, not mean, so a
  // single outlier month — moving deposit, holiday, emergency — doesn't
  // inflate the projection for unrelated future months. The user's complaint
  // about an unusual high-spend April skewing the next-month projection is
  // exactly the case median solves.
  const variableExpenseSamples = history.map((m) =>
    Math.max(
      0,
      m.expenseCents -
        (movedOut.get(m.month) ?? 0) -
        recurringMonthlyOutCents -
        habitualMonthlyOutCents,
    ),
  );
  const variableMonthlyExpenseCents =
    variableExpenseSamples.length > 0 ? Math.round(median(variableExpenseSamples)) : 0;

  const projectedExpenseCents =
    recurringMonthlyOutCents + habitualMonthlyOutCents + variableMonthlyExpenseCents;

  // Income projection: sum of detected recurring inflows + habitual income
  // sources is the "predictable floor" and is what we project. Fall back to
  // the MEDIAN (not mean) of monthly income when nothing was detected — same
  // outlier-robustness rationale as the spending side.
  const fixedIncomeFromDetection = recurringMonthlyInCents + habitualMonthlyInCents;
  const projectedIncomeCents =
    fixedIncomeFromDetection > 0
      ? fixedIncomeFromDetection
      : months > 0
        ? Math.round(
            median(history.map((m) => Math.max(0, m.incomeCents - (movedIn.get(m.month) ?? 0)))),
          )
        : 0;

  const projectedMonths: ForecastMonth[] = [];
  let cumulative = 0;
  for (let i = 1; i <= horizon; i++) {
    const { label } = monthRange(i, now);
    const net = projectedIncomeCents - projectedExpenseCents;
    cumulative += net;
    projectedMonths.push({
      month: label,
      projectedIncomeCents,
      projectedExpenseCents,
      projectedNetCents: net,
    });
  }

  let confidence: SpendingForecast["confidence"];
  if (months >= 4) confidence = "high";
  else if (months >= 2) confidence = "medium";
  else confidence = "low";

  return {
    generatedAt: now.toISOString(),
    currency: home,
    unconverted: [...unconverted].sort(),
    unknownCurrencySubscriptions: recurring.unknownCurrency,
    months: projectedMonths,
    cumulativeNetCents: cumulative,
    confidence,
    inputs: {
      trailingMonths: months,
      avgMonthlyIncomeCents,
      avgMonthlyExpenseCents,
      variableMonthlyExpenseCents,
      recurringMonthlyOutCents,
      recurringMonthlyInCents,
      habitualMonthlyOutCents,
      habitualMonthlyInCents,
      history,
      recurringSubscriptions: recurring.outflows.slice(0, 8),
      recurringInflows: recurring.inflows.slice(0, 8),
      habitualMerchants: habitualMerchants.slice(0, 8),
      habitualIncomes: habitualIncomes.slice(0, 8),
    },
  };
}

/**
 * Compact view of the forecast meant to be embedded into the AI Coach context.
 * Smaller surface than the full SpendingForecast — just numbers, no history,
 * in whole units (see `buildAdvisorContext`'s privacy contract).
 */
export interface ForecastSummary {
  horizonMonths: number;
  avgMonthlyIncome: number;
  avgMonthlyExpense: number;
  recurringMonthlyOut: number;
  habitualMonthlyOut: number;
  recurringMonthlyIn: number;
  habitualMonthlyIn: number;
  projectedMonthlyNet: number;
  cumulativeNet: number;
  confidence: "low" | "medium" | "high";
  /** Present when amounts in these currencies are left out: no rate yet. */
  unconverted?: string[];
  /** Present when recurring charges of unknown currency are left out. */
  unknownCurrencySubscriptions?: number;
}

export function summarizeForecast(f: SpendingForecast): ForecastSummary {
  const monthly = f.months[0]?.projectedNetCents ?? 0;
  return {
    horizonMonths: f.months.length,
    avgMonthlyIncome: Math.round(f.inputs.avgMonthlyIncomeCents / 100),
    avgMonthlyExpense: Math.round(f.inputs.avgMonthlyExpenseCents / 100),
    recurringMonthlyOut: Math.round(f.inputs.recurringMonthlyOutCents / 100),
    habitualMonthlyOut: Math.round(f.inputs.habitualMonthlyOutCents / 100),
    recurringMonthlyIn: Math.round(f.inputs.recurringMonthlyInCents / 100),
    habitualMonthlyIn: Math.round(f.inputs.habitualMonthlyInCents / 100),
    projectedMonthlyNet: Math.round(monthly / 100),
    cumulativeNet: Math.round(f.cumulativeNetCents / 100),
    confidence: f.confidence,
    ...(f.unconverted.length > 0 ? { unconverted: f.unconverted } : {}),
    ...(f.unknownCurrencySubscriptions > 0
      ? { unknownCurrencySubscriptions: f.unknownCurrencySubscriptions }
      : {}),
  };
}
