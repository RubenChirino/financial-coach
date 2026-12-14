import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, importBatches, transactions } from "@/db/schema";
import { detectRecurringSubscriptions, seriesKeyFor } from "@/lib/recurring/detect";

/**
 * "running": the import is in progress. "interrupted": it has been running for
 * longer than any import takes, so the process died part-way; the rows it
 * inserted are whole and categorized, and the user can undo the batch or
 * re-import the same file to add exactly the missing rows.
 */
export type ImportBatchState = "complete" | "running" | "interrupted";

/** A running batch older than this is shown as interrupted. */
export const INTERRUPTED_AFTER_MS = 15 * 60 * 1000;

export interface ImportBatchRow {
  id: number;
  filename: string | null;
  rowsParsed: number;
  /** For a batch that is not complete: the rows actually in the database. */
  rowsInserted: number;
  rowsDuplicate: number;
  createdAt: Date;
  /** The account the user chose for the file; null when the importer picked. */
  accountName: string | null;
  state: ImportBatchState;
}

export function importBatchState(
  status: "running" | "complete",
  createdAt: Date,
  now: Date = new Date(),
): ImportBatchState {
  if (status === "complete") return "complete";
  return now.getTime() - createdAt.getTime() > INTERRUPTED_AFTER_MS ? "interrupted" : "running";
}

export async function listImportBatches(userId: number): Promise<ImportBatchRow[]> {
  const rows = await db
    .select({
      id: importBatches.id,
      filename: importBatches.filename,
      rowsParsed: importBatches.rowsParsed,
      // Finalize writes the count when the batch completes; until then (or if
      // it never does) count the rows that made it in. Written with qualified
      // names: Drizzle leaves columns unqualified in a single-table select,
      // which would bind the subquery's `id` to `transactions.id`.
      rowsInserted: sql<number>`case when "import_batches"."status" = 'complete' then "import_batches"."rows_inserted" else (select count(*) from "transactions" where "transactions"."import_batch_id" = "import_batches"."id") end`,
      rowsDuplicate: importBatches.rowsDuplicate,
      createdAt: importBatches.createdAt,
      accountName: accounts.name,
      status: importBatches.status,
    })
    .from(importBatches)
    .leftJoin(accounts, eq(accounts.id, importBatches.accountId))
    .where(eq(importBatches.userId, userId))
    .orderBy(desc(importBatches.createdAt));
  const now = new Date();
  return rows.map(({ status, ...r }) => ({
    ...r,
    rowsInserted: Number(r.rowsInserted),
    state: importBatchState(status, r.createdAt, now),
  }));
}

export interface DeleteResult {
  /** Transactions deleted. */
  deleted: number;
  /**
   * False when the delete went through but recurring detection failed after
   * it: subscriptions can still show deleted charges until it runs again.
   */
  recurringRefreshed: boolean;
  /**
   * When that failed: the series whose kept averages the run was to rebuild,
   * for the retry to rebuild those and no others.
   */
  pendingSeries?: string[];
}

/**
 * Undo an import: its transactions, its batch record, and the cached balance
 * of every account it touched — one atomic batch, scoped to `userId` so one
 * user can never delete another's rows.
 *
 * The balance update runs first and sums each account's rows minus this
 * batch's, so the set of affected accounts and the new balances come from
 * the same snapshot as the delete (no read before the batch).
 *
 * An import into an account the user chose is different: its balance isn't
 * the sum of its rows (the user may have typed it), so what that import did
 * to it is undone instead (`effect`). Unless a later import put the file's own
 * figure there: that figure stays, and the first such import takes this one's
 * effect into its own, so undoing it later goes back to a balance without
 * either. "Later" is when each one's effect landed (`balance_applied_seq`),
 * not its id: two imports can finish in the other order.
 *
 * Then recurring detection runs again (`refreshRecurring`), so no stored
 * subscription keeps an average or a currency taken from the deleted rows.
 */
export async function deleteImportBatch(userId: number, batchId: number): Promise<DeleteResult> {
  // How far batch "b" moved its account's balance: an "add" by its rows in the
  // account's currency, a "set" by its recorded delta.
  const effect = sql`(select case "b"."balance_mode"
      when 'add' then (
        select coalesce(sum("t"."amount_cents"), 0) from "transactions" "t"
          join "accounts" "a" on "a"."id" = "t"."account_id"
        where "t"."account_id" = "b"."account_id" and "t"."import_batch_id" = "b"."id"
          and upper("t"."currency") = upper("a"."currency")
      )
      when 'set' then coalesce("b"."balance_delta_cents", 0)
      else 0 end
    from "import_batches" "b" where "b"."id" = ${batchId} and "b"."user_id" = ${userId})`;
  // The completed "set" imports into the same account whose figure landed after it.
  const laterSets = sql`from "import_batches" "later", "import_batches" "b"
    where "b"."id" = ${batchId} and "b"."user_id" = ${userId}
      and "later"."account_id" = "b"."account_id" and "later"."balance_mode" = 'set'
      and "later"."status" = 'complete' and "later"."balance_applied_seq" > "b"."balance_applied_seq"`;
  const [, , , deleted] = await db.batch([
    db.run(sql`update "import_batches"
      set "balance_delta_cents" = coalesce("balance_delta_cents", 0) + ${effect}
      where "id" = (select "later"."id" ${laterSets} order by "later"."balance_applied_seq" limit 1)`),
    db.run(sql`update "accounts" set "balance_cents" = "balance_cents" - ${effect}
      where "accounts"."user_id" = ${userId}
        and "accounts"."id" = (
          select "account_id" from "import_batches"
          where "id" = ${batchId} and "user_id" = ${userId}
        )
        and not exists (select 1 ${laterSets})`),
    // The balance is a cached sum — it doesn't follow deleted rows. Qualified
    // names: the subquery's columns must bind to `transactions`, the outer
    // `accounts.id` to the row being updated.
    db.run(sql`update "accounts" set "balance_cents" = (
        select coalesce(sum("transactions"."amount_cents"), 0) from "transactions"
        where "transactions"."account_id" = "accounts"."id"
          and "transactions"."import_batch_id" is not ${batchId}
      )
      where "accounts"."user_id" = ${userId}
        and "accounts"."id" in (
          select "transactions"."account_id" from "transactions"
          where "transactions"."user_id" = ${userId} and "transactions"."import_batch_id" = ${batchId}
        )
        and not exists (
          select 1 from "import_batches"
          where "import_batches"."id" = ${batchId} and "import_batches"."balance_mode" is not null
        )`),
    // The FK is ON DELETE SET NULL, which would orphan the rows rather than
    // remove them — so they are deleted explicitly.
    db
      .delete(transactions)
      .where(and(eq(transactions.userId, userId), eq(transactions.importBatchId, batchId)))
      .returning({
        merchantName: transactions.merchantName,
        amountCents: transactions.amountCents,
      }),
    db
      .delete(importBatches)
      .where(and(eq(importBatches.userId, userId), eq(importBatches.id, batchId))),
  ]);
  // The series those rows were charges of: a kept one rebuilds its average.
  // A zero amount was never one of its charges. A transfer stays in: its
  // average may still count it, if the refresh after it was linked failed;
  // the rebuild itself leaves transfers out of the arithmetic.
  const touched = new Set(
    deleted.flatMap((r) => {
      if (r.amountCents === 0) return [];
      const key = r.merchantName ? seriesKeyFor(r.merchantName, r.amountCents) : null;
      return key ? [key] : [];
    }),
  );
  return { deleted: deleted.length, ...(await refreshRecurring(userId, touched)) };
}

/**
 * "Start over": every transaction and import batch of `userId`, and their
 * accounts' cached balances zeroed — one atomic batch. Reaches rows imported
 * before batch tracking existed, which per-batch undo cannot. Recurring
 * detection runs again afterwards, as after `deleteImportBatch`.
 */
export async function resetAllTransactions(userId: number): Promise<DeleteResult> {
  const [deleted] = await db.batch([
    db
      .delete(transactions)
      .where(eq(transactions.userId, userId))
      .returning({ id: transactions.id }),
    db.delete(importBatches).where(eq(importBatches.userId, userId)),
    db.update(accounts).set({ balanceCents: 0 }).where(eq(accounts.userId, userId)),
  ]);
  return { deleted: deleted.length, ...(await refreshRecurring(userId)) };
}

/**
 * Re-runs recurring detection after rows were deleted: a series that lost
 * charges gets its average, currency and dates recomputed from what remains,
 * and one that no longer forms a series is removed (unless the user paused or
 * resumed it). Runs even when nothing was deleted, which repairs what an
 * earlier failed run left. Detection refuses to write a result read before
 * another writer changed the transactions (see `detect.ts`), so an older,
 * overlapping run can't restore rows this delete removed. A failure returns
 * false instead of throwing: the delete has already committed, so the caller
 * says only this part is pending and offers to run it again.
 */
async function refreshRecurring(
  userId: number,
  rebuild: ReadonlySet<string> = new Set(),
): Promise<Pick<DeleteResult, "recurringRefreshed" | "pendingSeries">> {
  try {
    await detectRecurringSubscriptions({ userId, rebuild });
    return { recurringRefreshed: true };
  } catch (err) {
    console.warn("recurring detection after delete failed (non-fatal)", err);
    return { recurringRefreshed: false, pendingSeries: [...rebuild] };
  }
}
