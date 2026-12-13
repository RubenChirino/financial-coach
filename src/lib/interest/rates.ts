import "server-only";

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { accountInterestRates, accounts } from "@/db/schema";
import { utcDay } from "@/lib/accounts/series";
import type { RatePeriod } from "./accrual";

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

function startOfTodayUTC(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Sets the rate an account earns from today on; null clears it. Returns false
 * when the account isn't the user's, or a rate is set on one that isn't a
 * bank or cash account (clearing works on any, so changing a manual account
 * to another kind can stop its interest).
 *
 * Unchanged values write nothing. A second change on the same day replaces
 * that day's row; clearing a rate set earlier the same day, with nothing
 * before it, removes it, so no empty history is left.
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
  const [account] = await db
    .select({ kind: accounts.kind })
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .limit(1);
  if (!account) return false;
  if (rateBps !== null && !(MONEY_KINDS as readonly string[]).includes(account.kind)) return false;

  const key = rateBps === null ? null : catalogKey;
  const history = await db
    .select({
      id: accountInterestRates.id,
      rateBps: accountInterestRates.rateBps,
      catalogKey: accountInterestRates.catalogKey,
      effectiveFrom: accountInterestRates.effectiveFrom,
    })
    .from(accountInterestRates)
    .where(eq(accountInterestRates.accountId, accountId))
    .orderBy(desc(accountInterestRates.effectiveFrom))
    .limit(2);
  const latest = history[0];
  if (!latest && rateBps === null) return true;
  if (latest && latest.rateBps === rateBps && latest.catalogKey === key) return true;

  const today = startOfTodayUTC(now);
  if (
    latest &&
    rateBps === null &&
    latest.effectiveFrom.getTime() === today.getTime() &&
    !history[1]
  ) {
    await db.delete(accountInterestRates).where(eq(accountInterestRates.id, latest.id));
    return true;
  }
  await db
    .insert(accountInterestRates)
    .values({ userId, accountId, rateBps, catalogKey: key, effectiveFrom: today })
    .onConflictDoUpdate({
      target: [accountInterestRates.accountId, accountInterestRates.effectiveFrom],
      set: { rateBps, catalogKey: key },
    });
  return true;
}
