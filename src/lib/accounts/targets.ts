import "server-only";

import { and, desc, eq, notInArray, type SQL, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, institutions, requisitions, transactions } from "@/db/schema";
import { accountIsVisible } from "@/lib/dashboard/summary";
import { IMPORTED_REFERENCE } from "./local-institutions";

/** Things with a value but no movements of their own. */
export const WITHOUT_TRANSACTIONS = ["property", "vehicle"] as const;

/** An account the user can import a file into or add a transaction to. */
export interface TransactionTarget {
  id: number;
  name: string;
  currency: string;
  kind: string;
  /** The bank, for an account that came from a bank link. */
  bankName: string | null;
  ibanLast4: string | null;
  balanceCents: number;
  hasTransactions: boolean;
  /** A live bank link sets the balance, so rows added here never move it. */
  bankKeepsBalance: boolean;
}

async function readTargets(userId: number, where?: SQL): Promise<TransactionTarget[]> {
  const rows = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      currency: accounts.currency,
      kind: accounts.kind,
      isManual: accounts.isManual,
      ibanLast4: accounts.ibanLast4,
      balanceCents: accounts.balanceCents,
      provider: requisitions.provider,
      status: requisitions.status,
      reference: requisitions.reference,
      institutionName: institutions.name,
      hasTransactions: sql<number>`exists (select 1 from ${transactions} where ${transactions.accountId} = ${accounts.id})`,
    })
    .from(accounts)
    .innerJoin(requisitions, eq(requisitions.id, accounts.requisitionId))
    .innerJoin(institutions, eq(institutions.id, requisitions.institutionId))
    .where(
      and(eq(accounts.userId, userId), notInArray(accounts.kind, [...WITHOUT_TRANSACTIONS]), where),
    )
    .orderBy(desc(accounts.isManual), accounts.name, accounts.id);
  return rows.map((r) => {
    const fromBank = !r.isManual && r.reference !== IMPORTED_REFERENCE;
    return {
      id: r.id,
      name: r.name,
      currency: r.currency.toUpperCase(),
      kind: r.kind,
      bankName: fromBank ? r.institutionName : null,
      ibanLast4: r.ibanLast4,
      balanceCents: r.balanceCents,
      hasTransactions: Boolean(r.hasTransactions),
      bankKeepsBalance:
        fromBank &&
        r.status === "linked" &&
        (r.provider === "gocardless" || r.provider === "truelayer"),
    };
  });
}

/** The accounts to choose from, those added by hand first. */
export function listTransactionTargets(userId: number): Promise<TransactionTarget[]> {
  return readTargets(userId, accountIsVisible);
}

/** One of the user's own accounts, or null when it isn't one that takes transactions. */
export async function findTransactionTarget(
  userId: number,
  accountId: number,
): Promise<TransactionTarget | null> {
  if (!Number.isInteger(accountId)) return null;
  return (await readTargets(userId, eq(accounts.id, accountId)))[0] ?? null;
}

/**
 * Rows up to `latest` are about to be stored in a bank-linked account under
 * ids the bank doesn't know. From here on its syncs match rows that old by
 * date and amount too (`relinked_through`), so the bank's own copy of one of
 * them isn't added again.
 */
export async function expectBankCopies(
  userId: number,
  accountId: number,
  latest: Date,
): Promise<void> {
  const endOfDay = Date.parse(`${latest.toISOString().slice(0, 10)}T23:59:59.999Z`);
  await db
    .update(accounts)
    .set({
      relinkedThrough: sql`max(coalesce(${accounts.relinkedThrough}, 0), ${endOfDay})`,
    })
    .where(and(eq(accounts.userId, userId), eq(accounts.id, accountId)));
}
