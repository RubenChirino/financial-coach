import "server-only";

import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { transactions } from "@/db/schema";
import { syncedHomeRates } from "@/lib/accounts/balances";
import { seriesKeyFor } from "./detect";
import type { SubscriptionRow } from "./list";

/**
 * Units of `home` per unit of `currency`; undefined without a stored rate. A
 * rule hands it on as `metrics.rate`, so its chart (`getInsightVisuals`)
 * converts at the rate the text used, not at one synced in between.
 */
export function rateInto(home: string, currency: string, rates: Readonly<Record<string, number>>) {
  const ccy = currency.toUpperCase();
  return ccy === home ? 1 : rates[ccy];
}

/**
 * The merchant names (spellings) of each outflow series, keyed by
 * `seriesKeyFor` as detection groups them ("Cloudbox" and "CLOUDBOX" are one
 * series). One row per merchant name from SQL.
 */
export async function outflowSeriesNames(userId: number): Promise<Map<string, Set<string>>> {
  const rows = await db
    .selectDistinct({ merchant: sql<string>`${transactions.merchantName}` })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        lt(transactions.amountCents, 0),
        isNotNull(transactions.merchantName),
      ),
    );
  const series = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = seriesKeyFor(r.merchant, -1);
    if (!key) continue;
    const names = series.get(key) ?? new Set<string>();
    names.add(r.merchant);
    series.set(key, names);
  }
  return series;
}

interface LatestCharge {
  merchant: string;
  amountCents: number;
  /** Upper-cased, read with the amount so the two always match. */
  currency: string;
  bookingDate: number;
  id: number;
}

/** The latest outflow per merchant name: one window query for all of them. */
async function latestChargeByName(
  userId: number,
  merchants: readonly string[],
): Promise<Map<string, LatestCharge>> {
  const out = new Map<string, LatestCharge>();
  // In batches: SQLite caps the values bound to one query, and an import can
  // keep one spelling per charge (a reference in the name).
  for (let i = 0; i < merchants.length; i += NAMES_PER_QUERY) {
    const rows = await latestCharges(userId, merchants.slice(i, i + NAMES_PER_QUERY));
    for (const r of rows) out.set(r.merchant, r);
  }
  return out;
}

const NAMES_PER_QUERY = 500;

function latestCharges(userId: number, merchants: readonly string[]): Promise<LatestCharge[]> {
  return db.all<LatestCharge>(sql`
    select "merchant_name" as "merchant", "amount_cents" as "amountCents",
      "currency", "booking_date" as "bookingDate", "id"
    from (
      select "transactions"."merchant_name", "transactions"."amount_cents",
        upper("transactions"."currency") as "currency",
        "transactions"."booking_date", "transactions"."id",
        row_number() over (
          partition by "transactions"."merchant_name"
          order by "transactions"."booking_date" desc, "transactions"."id" desc
        ) as "rn"
      from "transactions"
      where "transactions"."user_id" = ${userId}
        and "transactions"."amount_cents" < 0
        and "transactions"."transfer_group_id" is null
        and "transactions"."merchant_name" in (${sql.join(
          merchants.map((m) => sql`${m}`),
          sql`, `,
        )})
    ) where "rn" = 1`);
}

/** The most recent of a series' charges across its spellings. */
function latestOf(names: Iterable<string>, byName: Map<string, LatestCharge>) {
  let latest: LatestCharge | undefined;
  for (const name of names) {
    const r = byName.get(name);
    if (!r) continue;
    const order = latest
      ? Number(r.bookingDate) - Number(latest.bookingDate) || r.id - latest.id
      : 1;
    if (order > 0) latest = r;
  }
  return latest;
}

/** The smallest rise worth mentioning: 15 %, and 1 unit of the home currency. */
const MIN_RISE = 1.15;
const MIN_RISE_CENTS = 100;

export interface PriceIncrease {
  subscriptionId: number;
  merchantName: string;
  /** The subscription's own currency, which `latestCents` is in. */
  currency: string;
  latestCents: number;
  /** The transaction of that charge. */
  latestId: number;
  latestHomeCents: number;
  averageHomeCents: number;
  /** Units of the home currency per unit of the subscription's. */
  rate: number;
  /** How far the latest charge is above the average, in whole percent. */
  pct: number;
}

/**
 * The active subscriptions whose latest charge jumped above their average:
 * the silent price rise. Both the insight and the Subscriptions screen's
 * badge read it, so they always agree.
 *
 * A subscription's average is in the currency detection stored with it, so
 * the latest charge is compared with it in that currency (the ratio needs no
 * rate), then both are converted to the home currency to test the minimum
 * rise and to be shown. Skipped: a row from before the currency column (until
 * detection runs again), a latest charge in another currency (the series is
 * switching currency, or the charge came in after detection last ran), and a
 * currency with no stored rate.
 */
export async function findPriceIncreases(
  userId: number,
  subscriptions: readonly SubscriptionRow[],
  home: string,
): Promise<PriceIncrease[]> {
  const subs = subscriptions.filter(
    (s): s is SubscriptionRow & { currency: string } =>
      s.isActive && !!s.merchantName && s.averageAmountCents > 0 && s.currency !== null,
  );
  if (subs.length === 0) return [];

  // The latest charge of each subscription's series, across its spellings.
  const seriesNames = await outflowSeriesNames(userId);
  const namesOf = new Map<number, Set<string>>();
  for (const sub of subs) {
    // The stored name is a spelling of the series, so it gives the same key.
    const key = seriesKeyFor(sub.merchantName, -1);
    const names = key ? seriesNames.get(key) : undefined;
    if (names) namesOf.set(sub.id, names);
  }
  const byName = await latestChargeByName(userId, [
    ...new Set([...namesOf.values()].flatMap((names) => [...names])),
  ]);
  const raised = subs.flatMap((sub) => {
    const latest = latestOf(namesOf.get(sub.id) ?? [], byName);
    // The average's unit must be the charge's: never compare across currencies.
    if (!latest || latest.currency !== sub.currency) return [];
    const latestCents = Math.abs(Number(latest.amountCents));
    return latestCents < sub.averageAmountCents * MIN_RISE
      ? []
      : [{ sub, latestCents, latestId: Number(latest.id) }];
  });

  const rates = await syncedHomeRates(
    raised.map((r) => r.sub.currency),
    home,
  );
  return raised.flatMap(({ sub, latestCents, latestId }) => {
    const rate = rateInto(home, sub.currency, rates);
    if (rate === undefined) return [];
    const average = sub.averageAmountCents;
    const latestHomeCents = Math.round(latestCents * rate);
    const averageHomeCents = Math.round(average * rate);
    if (latestHomeCents - averageHomeCents < MIN_RISE_CENTS) return [];
    return [
      {
        subscriptionId: sub.id,
        merchantName: sub.merchantName,
        currency: sub.currency,
        latestCents,
        latestId,
        latestHomeCents,
        averageHomeCents,
        rate,
        pct: Math.round(((latestCents - average) / average) * 100),
      },
    ];
  });
}
