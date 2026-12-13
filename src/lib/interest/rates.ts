import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accountInterestRates, accounts } from "@/db/schema";
import { utcDay } from "@/lib/accounts/series";
import type { RatePeriod } from "./accrual";
import { catalogEntry } from "./catalog";

const MONEY_KINDS = ["bank", "cash"] as const;
export const MAX_INTEREST_BPS = 10_000;

export interface CurrentRate {
  rateBps: number;
  catalogKey: string | null;
}

/** Each account's rates, oldest first, keyed by account id. */
export async function ratePeriodsFor(
  userId: number,
  accountIds?: readonly number[],
): Promise<Map<number, RatePeriod[]>> {
  const rows = await db
    .select({
      accountId: accountInterestRates.accountId,
      rateBps: accountInterestRates.rateBps,
      effectiveFrom: accountInterestRates.effectiveFrom,
    })
    .from(accountInterestRates)
    .where(
      and(
        eq(accountInterestRates.userId, userId),
        accountIds?.length ? inArray(accountInterestRates.accountId, [...accountIds]) : undefined,
      ),
    )
    .orderBy(asc(accountInterestRates.effectiveFrom));
  const out = new Map<number, RatePeriod[]>();
  for (const r of rows) {
    const list = out.get(r.accountId) ?? [];
    list.push({ from: utcDay(r.effectiveFrom), rateBps: r.rateBps });
    out.set(r.accountId, list);
  }
  return out;
}

/** The rate each account earns now; accounts with none, or a cleared one, are absent. */
export async function currentRates(userId: number): Promise<Map<number, CurrentRate>> {
  const rows = await db
    .select({
      accountId: accountInterestRates.accountId,
      rateBps: accountInterestRates.rateBps,
      catalogKey: accountInterestRates.catalogKey,
    })
    .from(accountInterestRates)
    .where(eq(accountInterestRates.userId, userId))
    .orderBy(desc(accountInterestRates.effectiveFrom));
  const out = new Map<number, CurrentRate>();
  const seen = new Set<number>();
  for (const r of rows) {
    if (seen.has(r.accountId)) continue;
    seen.add(r.accountId);
    if (r.rateBps !== null) out.set(r.accountId, { rateBps: r.rateBps, catalogKey: r.catalogKey });
  }
  return out;
}

/** The accounts that have, or had, a rate: the ones with an overview to show. */
export async function accountsWithRateHistory(userId: number): Promise<Set<number>> {
  const rows = await db
    .selectDistinct({ accountId: accountInterestRates.accountId })
    .from(accountInterestRates)
    .where(and(eq(accountInterestRates.userId, userId), isNotNull(accountInterestRates.rateBps)));
  return new Set(rows.map((r) => r.accountId));
}

function startOfTodayUTC(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Accounts a rate can be set on: bank or cash, and in the currency of the bank entry picked. */
function canEarn(catalogKey: string | null) {
  const entry = catalogEntry(catalogKey);
  return and(
    inArray(accounts.kind, [...MONEY_KINDS]),
    entry ? sql`upper(${accounts.currency}) = ${entry.currency}` : undefined,
  );
}

/**
 * The statements that set the rate of the user's account matching `account`
 * from today on (null clears it), to run in that order in one batch; a caller
 * that also writes the account puts its own statement before them.
 *
 * They check the account as it is when they run, not as it was read before: a
 * rate is only set on a bank or cash account in the currency of the bank entry
 * it came from, so one edited into another kind or currency meanwhile gets none. Unchanged values write nothing. A second change on the
 * same day replaces that day's row; clearing a rate set earlier the same day,
 * with nothing before it, removes it, so no empty history is left.
 */
export function interestRateWrites(
  userId: number,
  account: SQL,
  rateBps: number | null,
  catalogKey: string | null,
  now = new Date(),
) {
  const key = rateBps === null ? null : catalogKey;
  const today = startOfTodayUTC(now).getTime();
  const isTheirs = sql`${accounts.userId} = ${userId} and ${account}`;
  const forget = db.run(sql`delete from "account_interest_rates"
    where ${rateBps} is null and "effective_from" = ${today}
      and "account_id" in (select ${accounts.id} from ${accounts} where ${isTheirs})
      and not exists (select 1 from "account_interest_rates" o
        where o."account_id" = "account_interest_rates"."account_id"
          and o."effective_from" <> ${today})`);
  const write = db.run(sql`insert into "account_interest_rates"
      ("user_id", "account_id", "rate_bps", "catalog_key", "effective_from")
    select ${accounts.userId}, ${accounts.id}, ${rateBps}, ${key}, ${today}
    from ${accounts}
    where ${isTheirs}
      and ${
        rateBps === null
          ? sql`exists (select 1 from "account_interest_rates" h where h."account_id" = ${accounts.id})`
          : canEarn(key)
      }
      and not exists (select 1 from "account_interest_rates" c
        where c."account_id" = ${accounts.id} and c."rate_bps" is ${rateBps} and c."catalog_key" is ${key}
          and c."effective_from" = (select max(l."effective_from") from "account_interest_rates" l
            where l."account_id" = ${accounts.id}))
    on conflict ("account_id", "effective_from")
      do update set "rate_bps" = excluded."rate_bps", "catalog_key" = excluded."catalog_key"`);
  return [forget, write] as const;
}

/**
 * Sets the rate an account earns from today on; null clears it (see
 * `interestRateWrites`). Returns false when the account isn't the user's, or
 * a rate is set on one that isn't a bank or cash account, or isn't in the
 * currency of the bank entry it came from (clearing works on any, so changing a manual account to another kind can stop its interest).
 */
export async function setInterestRate(
  userId: number,
  accountId: number,
  rateBps: number | null,
  catalogKey: string | null,
  now = new Date(),
): Promise<boolean> {
  if (
    rateBps !== null &&
    (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > MAX_INTEREST_BPS)
  ) {
    return false;
  }
  const theirs = eq(accounts.id, accountId);
  const [, , found] = await db.batch([
    ...interestRateWrites(userId, theirs, rateBps, catalogKey, now),
    // In the same batch, so it answers for the account the writes saw.
    db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          theirs,
          eq(accounts.userId, userId),
          rateBps === null ? undefined : canEarn(catalogKey),
        ),
      ),
  ]);
  return found.length > 0;
}
