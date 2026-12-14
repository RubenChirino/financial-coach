import "server-only";

import { and, eq, gte, inArray, lte, ne, or, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db/client";
import { accounts, importBatches, requisitions, transactions } from "@/db/schema";
import { snapshotBalances } from "@/lib/accounts/history";
import { IMPORTED_REFERENCE } from "@/lib/accounts/local-institutions";
import { utcDay } from "@/lib/accounts/series";
import { WITHOUT_TRANSACTIONS } from "@/lib/accounts/targets";
import { loadCategoryIdsBySlug, loadRules, matchDeterministic } from "@/lib/categorize";
import { detectRecurringSubscriptions } from "@/lib/recurring/detect";
import { detectTransfers } from "@/lib/transfers/detect";
import {
  INSERT_CHUNK_ROWS,
  insertTransactionsIdempotent,
  type NewTransactionRow,
  withOccurrenceOrdinals,
} from "./identity";

/**
 * The ingestion pipeline: the only code that inserts transactions.
 *
 * Every source (CSV/Excel, GoCardless, TrueLayer, demo, manual entry) reduces
 * to "fetch + normalize" and hands its rows to `ingestTransactions`, which:
 *
 *  1. checks every target account belongs to the user;
 *  2. gives content-derived ids an occurrence ordinal, and on an account a
 *     re-link adopted, drops rows the previous consent already stored under
 *     another id (`dropRelinkOverlap`);
 *  3. categorizes in memory (rules, then keywords), so rows land categorized;
 *  4. inserts in chunks, each one `INSERT … ON CONFLICT DO NOTHING RETURNING`;
 *  5. finalizes in one atomic batch: account balance and `last_synced_at`
 *     (moved by a bank fetch only, on a bank's account: see `finalize`),
 *     import-batch counts and `status = 'complete'`;
 *  6. refreshes derived data (`refreshDerivedData`) — the same for every source.
 *
 * Guarantees:
 *  - Idempotent: replaying the same input inserts nothing.
 *  - Convergent recovery: if the process dies after k chunks, those rows are
 *    whole and categorized, the batch stays "running", `last_synced_at` has
 *    not moved, and replaying the same input inserts exactly the missing rows.
 *  - Concurrency-safe: overlapping runs can't duplicate; counts come from
 *    `RETURNING`, never from a prior read.
 */

export type IngestSource = "csv" | "gocardless" | "truelayer" | "demo" | "manual";

/** Sources that fetch from a bank: their runs move a bank account's sync cursor. */
const BANK_FETCHES: ReadonlySet<IngestSource> = new Set(["gocardless", "truelayer"]);

export interface IngestRow {
  externalId: string;
  /** True when `externalId` was computed from content (gets an ordinal). */
  externalIdDerived?: boolean;
  bookingDate: Date;
  valueDate?: Date | null;
  amountCents: number;
  currency: string;
  merchantName: string | null;
  rawDescription: string;
  /** Category chosen by the source (demo seed, manual entry). Skips step 3. */
  categoryId?: number | null;
  confidence?: number | null;
  needsReview?: boolean;
  isRecurring?: boolean;
}

/**
 * What finalize does to the account balance:
 *  - "keep": leave it,
 *  - "set": an authoritative figure (the bank's own, a CSV export's balance header),
 *  - "sum": the running total of the account's rows (CSVs without a balance
 *    header). An account that also holds rows in another currency has no such
 *    total: it is treated as "add",
 *  - "add": the balance there is plus each row's amount (manual entry). It may
 *    be a statement's, which its few imported rows don't add up to. Written
 *    with the rows, not in finalize, so a replay never adds twice or misses
 *    one. A row in another currency than the account's adds nothing.
 */
export type BalanceUpdate =
  | { mode: "keep" }
  | { mode: "set"; cents: number }
  | { mode: "sum" }
  | { mode: "add" };

export interface AccountIngest {
  accountId: number;
  rows: readonly IngestRow[];
  balance?: BalanceUpdate;
  /** Updates the account's currency when set. */
  currency?: string | null;
  /**
   * Whether these rows may already be stored under other ids, to be matched by
   * day and amount: true for a file going into a bank's account, false for rows
   * known to be new. Left out, the account's `relinked_through` decides.
   */
  matchStored?: boolean;
  /**
   * When the bank was asked for `balance`. Two syncs can overlap and finish in
   * the other order: the figure read first must not replace the later one.
   */
  readAt?: Date;
  /**
   * The account the user chose for these rows, as it was when they chose it:
   * the rows go in only while it is still in this currency and still takes
   * transactions. Checked in the same batch as each insert, so an edit to the
   * account that lands first makes the ingest fail with `AccountChanged`.
   */
  expect?: { currency: string };
}

export interface IngestInput {
  userId: number;
  source: IngestSource;
  accounts: readonly AccountIngest[];
  /** Import-history row this run belongs to; finalize completes it. */
  importBatchId?: number;
}

export interface IngestResult {
  inserted: number;
  /** Rows already present in their account. */
  duplicates: number;
  insertedIds: number[];
  /** Inserted rows categorized by a rule / by a keyword. */
  ruleMatched: number;
  keywordMatched: number;
}

export class AccountNotOwned extends Error {
  constructor(readonly accountIds: number[]) {
    super(`accounts not owned by user: ${accountIds.join(", ")}`);
    this.name = "AccountNotOwned";
  }
}

/** The chosen account changed currency, or stopped taking transactions, before the rows went in. */
export class AccountChanged extends Error {
  constructor(readonly accountId: number) {
    super(`account ${accountId} no longer takes these transactions`);
    this.name = "AccountChanged";
  }
}

/**
 * The import batch was undone before the run finalized. Nothing of the run is
 * left: the undo removed its rows, and finalize changed no balance.
 */
export class ImportUndone extends Error {
  constructor(readonly importBatchId: number) {
    super(`import batch ${importBatchId} was undone before it finished`);
    this.name = "ImportUndone";
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** The latest date there is: every row is booked before it. */
const ANY_DATE = new Date(8.64e15);
/** Re-fetch this much before the last successful sync, so a failed run's gap is refilled. */
export const SYNC_OVERLAP_DAYS = 10;
/** History fetched on the first sync, and the furthest back any sync reaches. */
export const SYNC_MAX_DAYS = 90;

/**
 * Where a bank fetch starts: `last_synced_at − 10 days`, never earlier than
 * 90 days ago (the window every sync used before). `last_synced_at` only
 * moves when a run finalizes, so a run that failed is fetched again.
 */
export function syncWindowStart(lastSyncedAt: Date | null, now: Date = new Date()): Date {
  const floor = now.getTime() - SYNC_MAX_DAYS * DAY_MS;
  if (!lastSyncedAt) return new Date(floor);
  return new Date(Math.max(lastSyncedAt.getTime() - SYNC_OVERLAP_DAYS * DAY_MS, floor));
}

interface OwnedAccount {
  /** Null unless a re-link adopted it. */
  relinkedThrough: Date | null;
  currency: string;
  /** A bank provider fetches its transactions (`syncWindowStart` reads its cursor). */
  bankFetched: boolean;
}

/** Step 1. */
async function assertOwnsAccounts(
  userId: number,
  accountIds: number[],
): Promise<Map<number, OwnedAccount>> {
  if (accountIds.length === 0) return new Map();
  const owned = await db
    .select({
      id: accounts.id,
      relinkedThrough: accounts.relinkedThrough,
      currency: accounts.currency,
      isManual: accounts.isManual,
      provider: requisitions.provider,
      reference: requisitions.reference,
    })
    .from(accounts)
    .leftJoin(requisitions, eq(requisitions.id, accounts.requisitionId))
    .where(and(eq(accounts.userId, userId), inArray(accounts.id, accountIds)));
  const byId = new Map(
    owned.map(({ id, isManual, provider, reference, ...account }) => [
      id,
      {
        ...account,
        // As `readTargets` tells a bank's account: imported files' accounts
        // hang off a requisition too, with its default provider.
        bankFetched:
          !isManual &&
          reference !== IMPORTED_REFERENCE &&
          (provider === "gocardless" || provider === "truelayer"),
      },
    ]),
  );
  const missing = accountIds.filter((id) => !byId.has(id));
  if (missing.length > 0) throw new AccountNotOwned(missing);
  return byId;
}

/**
 * Re-link continuity (see `src/lib/accounts/link.ts`). After a new consent
 * adopted an account, the bank may report the overlap under new transaction
 * ids. Rows booked on or before `through` whose id is not stored are matched
 * against stored rows of the account whose id the input does not contain
 * (those came from the previous consent, or from a file or a manual entry):
 * same booking day, amount and currency, preferring the same description. Each stored row matches at most one
 * incoming row, so a genuinely new row with the same date and amount as an
 * old one still goes in. Rows whose id is stored are left to the unique index.
 *
 * Also returns, for each stored row that came from an import, the incoming
 * row it matched: when the bank sent that row, the stored one is its only
 * copy (see `adoptBankCopies`).
 */
async function dropRelinkOverlap(
  accountId: number,
  rows: readonly IngestRow[],
  through: Date,
): Promise<{ kept: IngestRow[]; imported: { id: number; externalId: string }[] }> {
  const guarded = rows.filter((r) => r.bookingDate.getTime() <= through.getTime());
  if (guarded.length === 0) return { kept: [...rows], imported: [] };
  const earliest = new Date(
    guarded.reduce((min, r) => Math.min(min, r.bookingDate.getTime()), Number.POSITIVE_INFINITY),
  );
  // Whole days: a source may store a time of day, another just the date.
  const from = new Date(`${utcDay(earliest)}T00:00:00Z`);
  const stored = await db
    .select({
      id: transactions.id,
      importBatchId: transactions.importBatchId,
      externalId: transactions.externalId,
      bookingDate: transactions.bookingDate,
      amountCents: transactions.amountCents,
      currency: transactions.currency,
      rawDescription: transactions.rawDescription,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        gte(transactions.bookingDate, from),
        lte(transactions.bookingDate, through),
      ),
    );

  const incomingIds = new Set(rows.map((r) => r.externalId));
  const storedIds = new Set(stored.map((s) => s.externalId));
  const key = (r: Pick<IngestRow, "bookingDate" | "amountCents" | "currency">) =>
    `${utcDay(r.bookingDate)}|${r.amountCents}|${r.currency.toUpperCase()}`;
  type Previous = { id: number; imported: boolean; rawDescription: string; used: boolean };
  const previous = new Map<string, Previous[]>();
  for (const s of stored) {
    if (incomingIds.has(s.externalId)) continue;
    const k = key(s);
    const bucket = previous.get(k) ?? [];
    bucket.push({
      id: s.id,
      imported: s.importBatchId !== null,
      rawDescription: s.rawDescription,
      used: false,
    });
    previous.set(k, bucket);
  }

  const candidates = guarded.filter((r) => !storedIds.has(r.externalId));
  const dropped = new Set<IngestRow>();
  const imported: { id: number; externalId: string }[] = [];
  for (const sameText of [true, false]) {
    for (const r of candidates) {
      if (dropped.has(r)) continue;
      const match = previous
        .get(key(r))
        ?.find((p) => !p.used && (!sameText || p.rawDescription === r.rawDescription));
      if (match) {
        match.used = true;
        dropped.add(r);
        if (match.imported) imported.push({ id: match.id, externalId: r.externalId });
      }
    }
  }
  return { kept: rows.filter((r) => !dropped.has(r)), imported };
}

/**
 * The bank sent rows an import had already stored, so they were dropped: the
 * imported rows are now the bank's own, and stay when the import is undone.
 * Each takes the bank's id (the next sync finds it by id) and leaves its
 * batch. An id already in the account is left alone.
 */
async function adoptBankCopies(
  accountId: number,
  matches: readonly { id: number; externalId: string }[],
): Promise<void> {
  const statements = matches.map(({ id, externalId }) =>
    db
      .update(transactions)
      .set({ externalId, importBatchId: null })
      .where(
        and(
          eq(transactions.id, id),
          eq(transactions.accountId, accountId),
          sql`not exists (select 1 from ${transactions} "taken"
            where "taken".${sql.identifier(transactions.accountId.name)} = ${accountId}
              and "taken".${sql.identifier(transactions.externalId.name)} = ${externalId})`,
        ),
      ),
  );
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

/** Until when an account's rows are matched by content (`matchStored`); null = never. */
function matchThrough(part: AccountIngest, account: OwnedAccount | undefined): Date | null {
  if (part.matchStored === undefined) return account?.relinkedThrough ?? null;
  return part.matchStored ? ANY_DATE : null;
}

type Categorized = Pick<
  NewTransactionRow,
  "categoryId" | "confidence" | "needsReview" | "categorySource"
> & {
  via: "rule" | "keyword" | null;
};

async function makeCategorizer(userId: number): Promise<(row: IngestRow) => Categorized> {
  const [rules, idBySlug] = await Promise.all([loadRules(userId), loadCategoryIdsBySlug()]);
  return (row) => {
    if (row.categoryId != null) {
      // A category the source chose (manual entry, demo seed) is the user's.
      return {
        categoryId: row.categoryId,
        confidence: row.confidence ?? null,
        needsReview: row.needsReview ?? false,
        categorySource: "user",
        via: null,
      };
    }
    const match = matchDeterministic(row, rules, idBySlug);
    if (!match) {
      return {
        categoryId: null,
        confidence: null,
        needsReview: true,
        categorySource: null,
        via: null,
      };
    }
    return {
      categoryId: match.categoryId,
      confidence: match.confidence,
      needsReview: false,
      categorySource: match.via,
      via: match.via,
    };
  };
}

/**
 * What finalize stores for the balance, with "sum" for an account of one
 * currency only (`mixesCurrencies`).
 */
function balanceUpdate(part: AccountIngest) {
  const balance = part.balance ?? { mode: "keep" };
  if (balance.mode === "sum") {
    return {
      balanceCents: sql`(select coalesce(sum(${transactions.amountCents}), 0) from ${transactions} where ${transactions.accountId} = ${part.accountId})`,
    };
  }
  if (balance.mode !== "set") return {};
  if (!part.readAt) return { balanceCents: balance.cents };
  const readAt = part.readAt.getTime();
  const latest = sql`coalesce(${accounts.balanceReadAt}, 0) <= ${readAt}`;
  return {
    balanceCents: sql`case when ${latest} then ${balance.cents} else ${accounts.balanceCents} end`,
    balanceReadAt: sql`max(coalesce(${accounts.balanceReadAt}, 0), ${readAt})`,
  };
}

/**
 * A statement for the same batch as an insert into the account `part.expect`
 * describes: it writes nothing while the account is still as expected, and
 * otherwise fails (NOT NULL on `currency`), which rolls the whole batch back.
 */
function fenceFor(userId: number, part: AccountIngest) {
  if (!part.expect) return null;
  return db
    .update(accounts)
    .set({ currency: sql`null` })
    .where(
      and(
        eq(accounts.userId, userId),
        eq(accounts.id, part.accountId),
        or(
          ne(sql`upper(${accounts.currency})`, part.expect.currency.toUpperCase()),
          inArray(accounts.kind, [...WITHOUT_TRANSACTIONS]),
        ),
      ),
    );
}
type Fence = ReturnType<typeof fenceFor>;

/** Inserts rows a chunk at a time, each chunk in one batch with `fence`. */
async function insertFenced(
  rows: readonly NewTransactionRow[],
  fence: NonNullable<Fence>,
): Promise<{ id: number; externalId: string }[]> {
  const inserted: { id: number; externalId: string }[] = [];
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_ROWS) {
    const [, added] = await db.batch([
      fence,
      db
        .insert(transactions)
        .values(rows.slice(i, i + INSERT_CHUNK_ROWS))
        .onConflictDoNothing({ target: [transactions.accountId, transactions.externalId] })
        .returning({ id: transactions.id, externalId: transactions.externalId }),
    ]);
    inserted.push(...added);
  }
  return inserted;
}

/**
 * Inserts one account's rows and moves its balance by those in `currency`, a
 * chunk at a time, each in one batch: both happen or neither does. The balance
 * moves by what the insert changed the account's own rows by, so rows already
 * stored add nothing, however often they are sent.
 */
async function insertAddingToBalance(
  rows: readonly NewTransactionRow[],
  {
    userId,
    accountId,
    currency,
    fence,
  }: { userId: number; accountId: number; currency: string; fence: Fence },
): Promise<{ id: number; externalId: string }[]> {
  const ownRows = sql`(select coalesce(sum(${transactions.amountCents}), 0) from ${transactions}
    where ${transactions.accountId} = ${accountId} and upper(${transactions.currency}) = ${currency})`;
  const move = (balanceCents: SQL) =>
    db
      .update(accounts)
      .set({ balanceCents })
      .where(and(eq(accounts.userId, userId), eq(accounts.id, accountId)));
  const inserted: { id: number; externalId: string }[] = [];
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_ROWS) {
    const before = move(sql`${accounts.balanceCents} - ${ownRows}`);
    const insert = db
      .insert(transactions)
      .values(rows.slice(i, i + INSERT_CHUNK_ROWS))
      .onConflictDoNothing({ target: [transactions.accountId, transactions.externalId] })
      .returning({ id: transactions.id, externalId: transactions.externalId });
    const after = move(sql`${accounts.balanceCents} + ${ownRows}`);
    const [, added] = fence
      ? await db.batch([before, insert, after, fence])
      : await db.batch([before, insert, after]);
    inserted.push(...added);
  }
  return inserted;
}

/** True when the account holds, or is about to, rows in another currency than its own. */
async function mixesCurrencies(
  accountId: number,
  currency: string,
  rows: readonly NewTransactionRow[],
): Promise<boolean> {
  if (rows.some((r) => r.currency?.toUpperCase() !== currency)) return true;
  const [other] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        ne(sql`upper(${transactions.currency})`, currency),
      ),
    )
    .limit(1);
  return other !== undefined;
}

/** Steps 1–6. See the module comment for the guarantees. */
export async function ingestTransactions(input: IngestInput): Promise<IngestResult> {
  const { userId } = input;
  const accountIds = [...new Set(input.accounts.map((a) => a.accountId))];
  const owned = await assertOwnsAccounts(userId, accountIds);

  const categorize = await makeCategorizer(userId);
  const result: IngestResult = {
    inserted: 0,
    duplicates: 0,
    insertedIds: [],
    ruleMatched: 0,
    keywordMatched: 0,
  };

  const updates: ReturnType<typeof balanceUpdate>[] = [];
  for (const part of input.accounts) {
    let rows = withOccurrenceOrdinals(part.rows);
    const account = owned.get(part.accountId);
    const currency = (part.currency ?? account?.currency ?? "EUR").toUpperCase();
    const through = matchThrough(part, account);
    if (through) {
      const { kept, imported } = await dropRelinkOverlap(part.accountId, rows, through);
      result.duplicates += rows.length - kept.length;
      rows = kept;
      if (BANK_FETCHES.has(input.source)) await adoptBankCopies(part.accountId, imported);
    }
    const viaByExternalId = new Map<string, Categorized["via"]>();
    const values: NewTransactionRow[] = rows.map((row) => {
      const { via, ...category } = categorize(row);
      viaByExternalId.set(row.externalId, via);
      return {
        userId,
        accountId: part.accountId,
        importBatchId: input.importBatchId ?? null,
        externalId: row.externalId,
        bookingDate: row.bookingDate,
        valueDate: row.valueDate ?? null,
        amountCents: row.amountCents,
        currency: row.currency,
        merchantName: row.merchantName,
        rawDescription: row.rawDescription,
        isRecurring: row.isRecurring ?? false,
        ...category,
      };
    });

    const mode = part.balance?.mode;
    const adds =
      mode === "add" ||
      (mode === "sum" && (await mixesCurrencies(part.accountId, currency, values)));
    const fence = fenceFor(userId, part);
    const inserted = await insertChecked(part, () => {
      if (adds) {
        return insertAddingToBalance(values, {
          userId,
          accountId: part.accountId,
          currency,
          fence,
        });
      }
      return fence ? insertFenced(values, fence) : insertTransactionsIdempotent(values);
    });
    updates.push(adds ? {} : balanceUpdate(part));
    result.inserted += inserted.length;
    result.duplicates += values.length - inserted.length;
    for (const r of inserted) {
      result.insertedIds.push(r.id);
      const via = viaByExternalId.get(r.externalId);
      if (via === "rule") result.ruleMatched++;
      else if (via === "keyword") result.keywordMatched++;
    }
  }

  await finalize(input, result, updates, owned);

  await refreshDerivedData(userId, { newRows: result.inserted > 0, source: input.source });
  return result;
}

/**
 * Runs an insert that `part.expect` fences. When it fails and the account is
 * no longer what the caller chose, that is the reason: `AccountChanged`.
 */
async function insertChecked<T>(part: AccountIngest, insert: () => Promise<T>): Promise<T> {
  try {
    return await insert();
  } catch (err) {
    if (!part.expect) throw err;
    const [now] = await db
      .select({ currency: accounts.currency, kind: accounts.kind })
      .from(accounts)
      .where(eq(accounts.id, part.accountId));
    const changed =
      !now ||
      now.currency.toUpperCase() !== part.expect.currency.toUpperCase() ||
      (WITHOUT_TRANSACTIONS as readonly string[]).includes(now.kind);
    throw changed ? new AccountChanged(part.accountId) : err;
  }
}

/** A count every import batch shares: what `balanceAppliedSeq` takes next. */
export const nextAppliedSeq = sql`(select coalesce(max("balance_applied_seq"), 0) + 1 from "import_batches")`;

/**
 * Step 5: everything that marks the run as done, in one atomic batch.
 *
 * `last_synced_at` is where a bank fetch starts next (`syncWindowStart`), so
 * on a bank's account only a bank fetch moves it: a file or a typed entry
 * there would skip what the bank hasn't sent yet.
 *
 * A run with an import batch finalizes only while the batch exists: undoing
 * it first already removed its rows, and the balance must not move after.
 */
async function finalize(
  input: IngestInput,
  result: IngestResult,
  /** Each account's new balance, in the order of `input.accounts`. */
  updates: readonly ReturnType<typeof balanceUpdate>[],
  owned: ReadonlyMap<number, OwnedAccount>,
): Promise<void> {
  const now = new Date();
  const { importBatchId } = input;
  const ownBatch =
    importBatchId == null
      ? undefined
      : and(eq(importBatches.userId, input.userId), eq(importBatches.id, importBatchId));
  const batchLive =
    importBatchId == null
      ? undefined
      : sql`exists (select 1 from "import_batches" where "import_batches"."id" = ${importBatchId} and "import_batches"."user_id" = ${input.userId})`;
  const statements: BatchItem<"sqlite">[] = input.accounts.flatMap((part, i) => {
    const cursorMoves = BANK_FETCHES.has(input.source) || !owned.get(part.accountId)?.bankFetched;
    const set = {
      ...(cursorMoves ? { lastSyncedAt: now } : {}),
      ...updates[i],
      ...(part.currency ? { currency: part.currency } : {}),
    };
    if (Object.keys(set).length === 0) return [];
    return [
      db
        .update(accounts)
        .set(set)
        .where(and(eq(accounts.userId, input.userId), eq(accounts.id, part.accountId), batchLive)),
    ];
  });
  if (ownBatch) {
    const set = input.accounts.find((part) => part.balance?.mode === "set");
    if (set?.balance?.mode === "set") {
      // First: how far the balance is about to move, for an undo to move it
      // back, and when, for an undo to know which import came after.
      statements.unshift(
        db
          .update(importBatches)
          .set({
            balanceDeltaCents: sql`${set.balance.cents} - (select "accounts"."balance_cents" from "accounts" where "accounts"."id" = ${set.accountId})`,
            balanceAppliedSeq: nextAppliedSeq,
          })
          .where(ownBatch),
      );
    }
  }
  const completed = ownBatch
    ? db
        .update(importBatches)
        .set({
          rowsInserted: result.inserted,
          rowsDuplicate: result.duplicates,
          status: "complete",
        })
        .where(ownBatch)
        .returning({ id: importBatches.id })
    : null;
  if (!completed) {
    const [first, ...rest] = statements;
    if (first) await db.batch([first, ...rest]);
    return;
  }
  const out = await db.batch([completed, ...statements]);
  if (out[0].length === 0 && importBatchId != null) throw new ImportUndone(importBatchId);
}

export interface DerivedDataResult {
  recurring: number | null;
  transfers: number;
  snapshots: number;
  failed: ("recurring" | "transfers" | "snapshot")[];
}

/**
 * Step 6, shared by every source and by the scheduled job: recurring
 * subscriptions, then internal transfers, then today's balance snapshot.
 *
 * Each step is a function of committed rows, so a failure is logged and left
 * for the next ingest or cron run to repair; it never fails the ingest.
 *
 * Recurring detection runs when rows were inserted, and on the daily job (so
 * data from before automatic detection is picked up, and a series that
 * stopped turns inactive). It reconciles by series key, so ids and the
 * user's pause/resume survive every run.
 */
export async function refreshDerivedData(
  userId: number,
  opts: { newRows: boolean; source?: IngestSource | "cron" },
): Promise<DerivedDataResult> {
  const out: DerivedDataResult = { recurring: null, transfers: 0, snapshots: 0, failed: [] };
  const step = async <T>(name: DerivedDataResult["failed"][number], fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (err) {
      out.failed.push(name);
      console.warn(`post-ingest ${name} failed (non-fatal)`, opts.source ?? "", err);
      return null;
    }
  };

  // Transfers first: recurring detection leaves them out.
  out.transfers = (await step("transfers", () => detectTransfers({ userId }))) ?? 0;
  if (opts.newRows || opts.source === "cron") {
    // The daily job also rebuilds the averages of series kept by hand: a
    // refresh that failed after an undo or an unlinked transfer is owed one,
    // and a restart forgets which.
    const rebuild = opts.source === "cron" ? ("kept" as const) : undefined;
    const detected = await step("recurring", () =>
      detectRecurringSubscriptions({ userId, rebuild }),
    );
    out.recurring = detected ? detected.length : null;
  }
  out.snapshots = (await step("snapshot", () => snapshotBalances(userId))) ?? 0;
  return out;
}
