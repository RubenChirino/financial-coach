import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  type InvestTransaction,
  investBrokers,
  investJournal,
  investListings,
  investSecurities,
  investTransactions,
} from "@/db/schema";
import { type SplitLike, splitFactor } from "./adjust";
import { localDay } from "./exchanges";
import { buildLots, type LedgerProblem, type LedgerTxn } from "./lots";
import { getCorporateActions } from "./market-store";
import type {
  CloseReason,
  ListingStatus,
  Ownership,
  PriceSource,
  Sleeve,
  TxnSource,
  TxnType,
  Vehicle,
} from "./types";

/**
 * The transaction ledger: reads, and writes that keep it consistent. A write
 * that would leave any sell (or transfer) with more units than were held at
 * the time is refused, so the lot engine never has to guess.
 */

/** Clock skew allowed between the browser and the server for "now". */
const FUTURE_TOLERANCE_MS = 5 * 60_000;

export interface LedgerListing {
  id: number;
  symbol: string;
  exchange: string;
  quoteCurrency: string;
  timezone: string;
  status: ListingStatus;
  priceScale: number;
  lastPrice: number | null;
  lastPriceAt: Date | null;
  previousClose: number | null;
  firstBarDay: string | null;
  securityId: number;
  name: string;
  isin: string | null;
  vehicle: Vehicle;
  sleeve: Sleeve | null;
}

export interface Ledger {
  rows: InvestTransaction[];
  listings: Map<number, LedgerListing>;
  splits: Map<number, SplitLike[]>;
}

export class LedgerError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "future"
      | "listing_required"
      | "broker_not_found"
      | "oversold"
      | "type_change"
      | "invalid",
  ) {
    super(code);
    this.name = "LedgerError";
  }
}

const listingColumns = {
  id: investListings.id,
  symbol: investListings.symbol,
  exchange: investListings.exchange,
  quoteCurrency: investListings.quoteCurrency,
  timezone: investListings.timezone,
  status: investListings.status,
  priceScale: investListings.priceScale,
  lastPrice: investListings.lastPrice,
  lastPriceAt: investListings.lastPriceAt,
  previousClose: investListings.previousClose,
  firstBarDay: investListings.firstBarDay,
  securityId: investListings.securityId,
  name: investSecurities.name,
  isin: investSecurities.isin,
  vehicle: investSecurities.vehicle,
  sleeve: investSecurities.sleeve,
};

export async function getListings(ids: readonly number[]): Promise<Map<number, LedgerListing>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select(listingColumns)
    .from(investListings)
    .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id))
    .where(inArray(investListings.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

export async function getListing(id: number): Promise<LedgerListing | null> {
  return (await getListings([id])).get(id) ?? null;
}

export async function loadLedger(userId: number): Promise<Ledger> {
  const rows = await db
    .select()
    .from(investTransactions)
    .where(eq(investTransactions.userId, userId))
    .orderBy(asc(investTransactions.executedAt), asc(investTransactions.id));
  const listingIds = rows.map((r) => r.listingId).filter((id): id is number => id !== null);
  const listings = await getListings(listingIds);
  const actions = await getCorporateActions([...listings.keys()]);
  const splits = new Map([...actions].map(([id, a]) => [id, a.splits]));
  return { rows, listings, splits };
}

/**
 * Lot-engine input. `convert` maps each row's cents into the current home
 * currency (identity when the row was recorded in it).
 */
export function toLedgerTxns(
  ledger: Ledger,
  convert: (cents: number, row: InvestTransaction) => number = (c) => c,
): LedgerTxn[] {
  return ledger.rows.map((r) => {
    const listing = r.listingId === null ? undefined : ledger.listings.get(r.listingId);
    const day = localDay(r.executedAt.getTime(), listing?.timezone ?? "UTC");
    return {
      id: r.id,
      type: r.type,
      securityId: listing?.securityId ?? -1,
      listingId: r.listingId,
      ownership: r.ownership,
      brokerId: r.brokerId,
      executedAt: r.executedAt.getTime(),
      unitsE8: r.unitsE8,
      price: r.price,
      fxToHome: r.fxToHome,
      grossCents: convert(r.grossCents, r),
      feesCents: convert(r.feesCents, r),
      withholdingCents: convert(r.withholdingCents, r),
      linkedTransactionId: r.linkedTransactionId,
      splitFactor: listing ? splitFactor(ledger.splits.get(listing.id) ?? [], day) : 1,
    };
  });
}

export interface TxnInput {
  type: TxnType;
  listingId: number | null;
  executedAt: Date;
  tz: string;
  requestedAt?: Date | null;
  unitsE8: number;
  price: number | null;
  priceCurrency: string | null;
  priceSource: PriceSource | null;
  fxToHome: number | null;
  grossCents: number;
  feesCents: number;
  withholdingCents: number;
  currency: string;
  brokerId: number | null;
  ownership: Ownership;
  source: TxnSource;
  recommendationId?: number | null;
  alertId?: number | null;
  closeReason?: CloseReason | null;
  notes?: string | null;
}

const NEEDS_LISTING: ReadonlySet<TxnType> = new Set([
  "buy",
  "sell",
  "dividend",
  "transfer_in",
  "transfer_out",
]);

async function validate(userId: number, input: TxnInput, now: number): Promise<void> {
  if (input.executedAt.getTime() > now + FUTURE_TOLERANCE_MS) throw new LedgerError("future");
  if (NEEDS_LISTING.has(input.type) && input.listingId === null) {
    throw new LedgerError("listing_required");
  }
  if (
    input.unitsE8 < 0 ||
    input.grossCents < 0 ||
    input.feesCents < 0 ||
    input.withholdingCents < 0
  ) {
    throw new LedgerError("invalid");
  }
  if (input.listingId !== null && !(await getListing(input.listingId))) {
    throw new LedgerError("not_found");
  }
  if (input.brokerId !== null) {
    const [broker] = await db
      .select({ id: investBrokers.id })
      .from(investBrokers)
      .where(and(eq(investBrokers.id, input.brokerId), eq(investBrokers.userId, userId)));
    if (!broker) throw new LedgerError("broker_not_found");
  }
}

/**
 * Ledger writes for one user, one at a time. Each write checks the whole
 * ledger (no new oversold sell or transfer) and then writes; two writes
 * interleaved could each pass against the old state and together leave a
 * sale without units. The lock makes check-and-write one step within this
 * server process, the deployment this local-first app runs as (the scheduler
 * is in-process too). A libSQL write transaction would also cover several
 * processes, but `:memory:` databases (the tests) lose their data on one.
 */
const ledgerLocks = new Map<number, Promise<unknown>>();

export function withLedgerLock<T>(userId: number, fn: () => Promise<T>): Promise<T> {
  const previous = ledgerLocks.get(userId) ?? Promise.resolve();
  const run = previous.then(fn, fn);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  ledgerLocks.set(userId, settled);
  void settled.then(() => {
    if (ledgerLocks.get(userId) === settled) ledgerLocks.delete(userId);
  });
  return run;
}

function oversoldKeys(problems: readonly LedgerProblem[]): Set<string> {
  return new Set(
    problems.filter((p) => p.kind === "oversold").map((p) => `${p.txnId}:${p.unitsE8}`),
  );
}

/** Refuses a change that creates an oversold sell or transfer anywhere in the ledger. */
async function assertNoNewOversell(
  userId: number,
  change: (rows: InvestTransaction[]) => InvestTransaction[],
): Promise<void> {
  const ledger = await loadLedger(userId);
  const before = oversoldKeys(buildLots(toLedgerTxns(ledger)).problems);
  const nextRows = change(ledger.rows);
  const extra = nextRows.map((r) => r.listingId).filter((id): id is number => id !== null);
  const missing = extra.filter((id) => !ledger.listings.has(id));
  if (missing.length > 0) {
    for (const [id, l] of await getListings(missing)) ledger.listings.set(id, l);
    const actions = await getCorporateActions(missing);
    for (const [id, a] of actions) ledger.splits.set(id, a.splits);
  }
  const after = buildLots(toLedgerTxns({ ...ledger, rows: nextRows })).problems;
  for (const key of oversoldKeys(after)) {
    if (!before.has(key)) throw new LedgerError("oversold");
  }
}

function rowFrom(userId: number, id: number, input: TxnInput): InvestTransaction {
  const now = new Date();
  return {
    id,
    userId,
    type: input.type,
    listingId: input.listingId,
    executedAt: input.executedAt,
    tz: input.tz,
    requestedAt: input.requestedAt ?? null,
    unitsE8: input.unitsE8,
    price: input.price,
    priceCurrency: input.priceCurrency,
    priceSource: input.priceSource,
    fxToHome: input.fxToHome,
    grossCents: input.grossCents,
    feesCents: input.feesCents,
    withholdingCents: input.withholdingCents,
    currency: input.currency,
    brokerId: input.brokerId,
    ownership: input.ownership,
    source: input.source,
    externalId: null,
    recommendationId: input.recommendationId ?? null,
    alertId: input.alertId ?? null,
    closeReason: input.closeReason ?? null,
    linkedTransactionId: null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

/** What the journal remembers about a transaction: never the user's note. */
function journalPayload(
  input: Pick<TxnInput, "type" | "listingId" | "unitsE8" | "grossCents" | "currency" | "source">,
) {
  return JSON.stringify({
    type: input.type,
    listingId: input.listingId,
    unitsE8: input.unitsE8,
    grossCents: input.grossCents,
    currency: input.currency,
    source: input.source,
  });
}

function insertValues(userId: number, input: TxnInput) {
  const { id: _id, createdAt: _c, updatedAt: _u, ...values } = rowFrom(userId, 0, input);
  return values;
}

export async function recordTransaction(
  userId: number,
  input: TxnInput,
  now: number = Date.now(),
): Promise<number> {
  return withLedgerLock(userId, async () => {
    await validate(userId, input, now);
    if (input.type === "sell" || input.type === "transfer_out") {
      await assertNoNewOversell(userId, (rows) => [
        ...rows,
        rowFrom(userId, Number.MAX_SAFE_INTEGER, input),
      ]);
    }
    const [row] = await db
      .insert(investTransactions)
      .values(insertValues(userId, input))
      .returning({ id: investTransactions.id });
    if (!row) throw new Error("insert failed");
    const listing = input.listingId === null ? null : await getListing(input.listingId);
    await db.insert(investJournal).values({
      userId,
      type: "txn_recorded",
      transactionId: row.id,
      recommendationId: input.recommendationId ?? null,
      alertId: input.alertId ?? null,
      securityId: listing?.securityId ?? null,
      payloadJson: journalPayload(input),
    });
    return row.id;
  });
}

/**
 * A transfer between two of the user's brokers: two linked rows that move
 * lots (with their dates and cost) and realize nothing.
 */
export async function recordTransfer(
  userId: number,
  input: {
    listingId: number;
    unitsE8: number;
    fromBrokerId: number;
    toBrokerId: number;
    executedAt: Date;
    tz: string;
    ownership: Ownership;
    currency: string;
    notes?: string | null;
  },
  now: number = Date.now(),
): Promise<{ outId: number; inId: number }> {
  return withLedgerLock(userId, async () => {
    if (input.fromBrokerId === input.toBrokerId || input.unitsE8 <= 0) {
      throw new LedgerError("invalid");
    }
    const base = {
      listingId: input.listingId,
      executedAt: input.executedAt,
      tz: input.tz,
      unitsE8: input.unitsE8,
      price: null,
      priceCurrency: null,
      priceSource: null,
      fxToHome: null,
      grossCents: 0,
      feesCents: 0,
      withholdingCents: 0,
      currency: input.currency,
      ownership: input.ownership,
      source: "manual" as const,
      notes: input.notes ?? null,
    };
    const outInput: TxnInput = { ...base, type: "transfer_out", brokerId: input.fromBrokerId };
    const inInput: TxnInput = { ...base, type: "transfer_in", brokerId: input.toBrokerId };
    await validate(userId, outInput, now);
    await validate(userId, inInput, now);
    const OUT = Number.MAX_SAFE_INTEGER - 1;
    const IN = Number.MAX_SAFE_INTEGER;
    await assertNoNewOversell(userId, (rows) => [
      ...rows,
      { ...rowFrom(userId, OUT, outInput), linkedTransactionId: IN },
      { ...rowFrom(userId, IN, inInput), linkedTransactionId: OUT },
    ]);

    // One atomic batch with explicit ids, so the pair links both ways or not at all.
    const [maxRow] = await db
      .select({ max: sql<number>`coalesce(max(${investTransactions.id}), 0)` })
      .from(investTransactions);
    const outId = (maxRow?.max ?? 0) + 1;
    const inId = outId + 1;
    await db.batch([
      db.insert(investTransactions).values({ ...insertValues(userId, outInput), id: outId }),
      db
        .insert(investTransactions)
        .values({ ...insertValues(userId, inInput), id: inId, linkedTransactionId: outId }),
      db
        .update(investTransactions)
        .set({ linkedTransactionId: inId })
        .where(eq(investTransactions.id, outId)),
      db.insert(investJournal).values({
        userId,
        type: "txn_recorded",
        transactionId: outId,
        payloadJson: journalPayload(outInput),
      }),
    ]);
    return { outId, inId };
  });
}

async function ownRow(userId: number, id: number): Promise<InvestTransaction> {
  const [row] = await db
    .select()
    .from(investTransactions)
    .where(and(eq(investTransactions.id, id), eq(investTransactions.userId, userId)));
  if (!row) throw new LedgerError("not_found");
  return row;
}

export async function updateTransaction(
  userId: number,
  id: number,
  input: TxnInput,
  now: number = Date.now(),
): Promise<void> {
  return withLedgerLock(userId, async () => {
    const current = await ownRow(userId, id);
    if (current.type !== input.type) throw new LedgerError("type_change");
    if (current.type === "transfer_in" || current.type === "transfer_out") {
      // A transfer is edited as a pair: delete it and record it again.
      throw new LedgerError("invalid");
    }
    await validate(userId, input, now);
    await assertNoNewOversell(userId, (rows) =>
      rows.map((r) =>
        r.id === id
          ? { ...rowFrom(userId, id, input), linkedTransactionId: r.linkedTransactionId }
          : r,
      ),
    );
    const { userId: _u, ...values } = insertValues(userId, input);
    await db
      .update(investTransactions)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(investTransactions.id, id), eq(investTransactions.userId, userId)));
    await db.insert(investJournal).values({
      userId,
      type: "txn_edited",
      transactionId: id,
      payloadJson: journalPayload(input),
    });
  });
}

/** Row types whose broker can be set after the fact; transfers carry theirs. */
const BROKER_ASSIGNABLE: readonly TxnType[] = ["buy", "sell", "dividend", "fee"];

/**
 * Sets the broker on some of the user's buys, sells, dividends and fees, such
 * as everything recorded before they added their brokers. Other ids are
 * ignored. Refused when a later transfer would no longer find its units.
 */
export async function setTransactionsBroker(
  userId: number,
  ids: readonly number[],
  brokerId: number,
): Promise<number> {
  return withLedgerLock(userId, async () => {
    const [broker] = await db
      .select({ id: investBrokers.id })
      .from(investBrokers)
      .where(and(eq(investBrokers.id, brokerId), eq(investBrokers.userId, userId)));
    if (!broker) throw new LedgerError("broker_not_found");
    const rows = await db
      .select()
      .from(investTransactions)
      .where(
        and(
          eq(investTransactions.userId, userId),
          inArray(investTransactions.id, [...new Set(ids)]),
          inArray(investTransactions.type, [...BROKER_ASSIGNABLE]),
        ),
      );
    const changing = rows.filter((r) => r.brokerId !== brokerId);
    if (changing.length === 0) return 0;
    const changed = new Set(changing.map((r) => r.id));
    await assertNoNewOversell(userId, (all) =>
      all.map((r) => (changed.has(r.id) ? { ...r, brokerId } : r)),
    );
    const now = new Date();
    await db.batch([
      db
        .update(investTransactions)
        .set({ brokerId, updatedAt: now })
        .where(
          and(eq(investTransactions.userId, userId), inArray(investTransactions.id, [...changed])),
        ),
      ...changing.map((r) =>
        db.insert(investJournal).values({
          userId,
          type: "txn_edited",
          transactionId: r.id,
          payloadJson: journalPayload(r),
        }),
      ),
    ]);
    return changing.length;
  });
}

/** Deletes a transaction (both halves of a transfer). Refused if a later sell would be oversold. */
export async function deleteTransaction(userId: number, id: number): Promise<void> {
  return withLedgerLock(userId, async () => {
    const row = await ownRow(userId, id);
    const ids = new Set([id]);
    if (row.linkedTransactionId !== null) ids.add(row.linkedTransactionId);
    await assertNoNewOversell(userId, (rows) => rows.filter((r) => !ids.has(r.id)));
    const listing = row.listingId === null ? null : await getListing(row.listingId);
    await db.batch([
      db
        .delete(investTransactions)
        .where(
          and(inArray(investTransactions.id, [...ids]), eq(investTransactions.userId, userId)),
        ),
      db.insert(investJournal).values({
        userId,
        type: "txn_deleted",
        securityId: listing?.securityId ?? null,
        payloadJson: JSON.stringify({ deletedId: id, ...JSON.parse(journalPayload(row)) }),
      }),
    ]);
  });
}
