"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { investBrokers, investJournal, investSettings, investTransactions } from "@/db/schema";
import { type ActionResult, failure, homeCurrencyOf, requireUser } from "./action-helpers";
import { assertAlertFor, markAlertActed } from "./alerts";
import { acceptRecommendation, assertRecommendationFor } from "./analysis/decisions";
import { catalogBroker, matchCatalog } from "./broker-catalog";
import { marketData } from "./config";
import { type EntryPriceError, resolveEntryPrice } from "./entry-price";
import { addDays, isDay, localDay } from "./exchanges";
import { fxRate, syncFxRates } from "./fx";
import { addInstrument, type InstrumentSearch, searchInstruments } from "./instruments";
import {
  deleteTransaction,
  getListing,
  recordTransaction,
  recordTransfer,
  setTransactionsBroker,
  type TxnInput,
  updateTransaction,
} from "./ledger";
import { upsertBars } from "./market-store";
import { type RefreshResult, refreshForUser } from "./refresh";
import { computeTrade, type TradeResult } from "./trade";
import { CLOSE_REASONS, MAX_BULK_ASSIGN, OWNERSHIPS, type PriceSource, VEHICLES } from "./types";

/**
 * Server actions for /investments. Each one checks the session (guests are
 * read-only), that the feature is enabled, and validates its input with zod
 * before touching the ledger. Errors come back as stable codes the UI
 * translates.
 */

export type { ActionResult } from "./action-helpers";

const PATH = "/investments";

const timeZone = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "invalid timezone");

/** Instants from 1990 on; "not in the future" is checked by the ledger. */
const instant = z
  .number()
  .int()
  .min(Date.UTC(1990, 0, 1));
const cents = z.number().int().min(0).max(1e13);
const notes = z.string().trim().max(500).nullable().optional();

// ---------------------------------------------------------------------------
// Instruments
// ---------------------------------------------------------------------------

export async function searchInstrumentsAction(
  query: string,
): Promise<ActionResult<InstrumentSearch>> {
  try {
    await requireUser();
    const q = z.string().max(80).parse(query);
    return { ok: true, data: await searchInstruments(q) };
  } catch (err) {
    return failure(err);
  }
}

const NewInstrumentInput = z.object({
  symbol: z.string().min(3).max(24),
  name: z.string().trim().min(1).max(200),
  vehicle: z.enum(VEHICLES),
  currency: z.string().min(3).max(3),
  isin: z.string().max(12).nullable().optional(),
});

export async function addInstrumentAction(
  input: z.input<typeof NewInstrumentInput>,
): Promise<ActionResult<{ listingId: number }>> {
  try {
    await requireUser();
    const listingId = await addInstrument(NewInstrumentInput.parse(input));
    return { ok: true, data: { listingId } };
  } catch (err) {
    return failure(err);
  }
}

// ---------------------------------------------------------------------------
// Buys and sells
// ---------------------------------------------------------------------------

const TradeInput = z
  .object({
    side: z.enum(["buy", "sell"]),
    listingId: z.number().int().positive(),
    instantMs: instant,
    tz: timeZone,
    units: z.number().positive().max(1e9).optional(),
    amountCents: z.number().int().positive().max(1e13).optional(),
    amountIncludesFees: z.boolean().default(false),
    price: z.number().positive().max(1e9).optional(),
    feesCents: cents.default(0),
    brokerId: z.number().int().positive().nullable().default(null),
    ownership: z.enum(OWNERSHIPS).default("sole"),
    closeReason: z.enum(CLOSE_REASONS).nullable().default(null),
    recommendationId: z.number().int().positive().nullable().default(null),
    /** The alert this trade acts on (a sell after an exit alert, a rebalance buy). */
    alertId: z.number().int().positive().nullable().default(null),
    notes,
  })
  .refine((v) => v.units !== undefined || v.amountCents !== undefined, "units or amount");

export type TradeActionInput = z.input<typeof TradeInput>;

export interface TradePreview {
  executedAt: number;
  requestedAt: number | null;
  snapped: boolean;
  price: number;
  priceSource: PriceSource;
  /** Where a resolved price came from: a bar interval, the open/close, a quote. */
  basis: string | null;
  quoteCurrency: string;
  homeCurrency: string;
  fx: number;
  unitsE8: number;
  grossCents: number;
}

type Prepared =
  | { ok: true; preview: TradePreview; input: z.output<typeof TradeInput> }
  | {
      ok: false;
      error: EntryPriceError | Extract<TradeResult, { ok: false }>["error"] | "not_found" | "no_fx";
    };

async function prepareTrade(userId: number, raw: TradeActionInput): Promise<Prepared> {
  const input = TradeInput.parse(raw);
  const listing = await getListing(input.listingId);
  if (!listing) return { ok: false, error: "not_found" };
  if (input.recommendationId !== null) {
    await assertRecommendationFor(userId, input.recommendationId, listing.securityId);
  }
  if (input.alertId !== null) await assertAlertFor(userId, input.alertId, listing.securityId);
  const home = await homeCurrencyOf(userId);

  let executedAt = input.instantMs;
  let requestedAt: number | null = null;
  let snapped = false;
  let price = input.price;
  let priceSource: PriceSource = "user";
  let basis: string | null = null;
  const impliedFromAmount = input.units !== undefined && input.amountCents !== undefined;
  if (price === undefined && !impliedFromAmount) {
    const resolved = await resolveEntryPrice(listing, input.instantMs, { provider: marketData() });
    if (!resolved.ok) return { ok: false, error: resolved.error };
    ({ executedAt, snapped, price, source: priceSource, basis } = resolved.value);
    if (snapped) requestedAt = input.instantMs;
  }

  let fx = 1;
  if (listing.quoteCurrency !== home) {
    try {
      await syncFxRates([listing.quoteCurrency, home]);
    } catch {
      // Stored rates may still cover the day.
    }
    const rate = await fxRate(listing.quoteCurrency, home, localDay(executedAt, listing.timezone));
    if (!rate) return { ok: false, error: "no_fx" };
    fx = rate.rate;
  }

  const trade = computeTrade({
    side: input.side,
    units: input.units,
    amountCents: input.amountCents,
    amountIncludesFees: input.amountIncludesFees,
    feesCents: input.feesCents,
    price,
    fx,
  });
  if (!trade.ok) return trade;
  return {
    ok: true,
    input,
    preview: {
      executedAt,
      requestedAt,
      snapped,
      price: trade.price,
      priceSource: trade.priceImplied ? "user" : priceSource,
      basis: trade.priceImplied ? null : basis,
      quoteCurrency: listing.quoteCurrency,
      homeCurrency: home,
      fx,
      unitsE8: trade.unitsE8,
      grossCents: trade.grossCents,
    },
  };
}

/** Resolves time, price, FX, units and gross for the dialog, without saving. */
export async function previewTradeAction(
  raw: TradeActionInput,
): Promise<ActionResult<TradePreview>> {
  try {
    const userId = await requireUser();
    const prepared = await prepareTrade(userId, raw);
    return prepared.ok ? { ok: true, data: prepared.preview } : prepared;
  } catch (err) {
    return failure(err);
  }
}

function tradeTxn(prepared: Extract<Prepared, { ok: true }>): TxnInput {
  const { input, preview } = prepared;
  return {
    type: input.side,
    listingId: input.listingId,
    executedAt: new Date(preview.executedAt),
    tz: input.tz,
    requestedAt: preview.requestedAt === null ? null : new Date(preview.requestedAt),
    unitsE8: preview.unitsE8,
    price: preview.price,
    priceCurrency: preview.quoteCurrency,
    priceSource: preview.priceSource,
    fxToHome: preview.fx,
    grossCents: preview.grossCents,
    feesCents: input.feesCents,
    withholdingCents: 0,
    currency: preview.homeCurrency,
    brokerId: input.brokerId,
    ownership: input.ownership,
    source: input.recommendationId ? "recommendation" : "manual",
    recommendationId: input.recommendationId,
    alertId: input.alertId,
    closeReason:
      input.side === "sell" ? (input.closeReason ?? (input.alertId ? "alert" : "manual")) : null,
    notes: input.notes ?? null,
  };
}

export async function recordTradeAction(
  raw: TradeActionInput,
): Promise<ActionResult<{ id: number }>> {
  try {
    const userId = await requireUser();
    const prepared = await prepareTrade(userId, raw);
    if (!prepared.ok) return prepared;
    const id = await recordTransaction(userId, tradeTxn(prepared));
    if (prepared.input.recommendationId !== null) {
      await acceptRecommendation(userId, prepared.input.recommendationId, id);
    }
    if (prepared.input.alertId !== null) await markAlertActed(userId, prepared.input.alertId, id);
    revalidatePath(PATH);
    return { ok: true, data: { id } };
  } catch (err) {
    return failure(err);
  }
}

export async function updateTradeAction(id: number, raw: TradeActionInput): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    const prepared = await prepareTrade(userId, raw);
    if (!prepared.ok) return prepared;
    const txnId = z.number().int().positive().parse(id);
    await updateTransaction(userId, txnId, tradeTxn(prepared));
    if (prepared.input.recommendationId !== null) {
      await acceptRecommendation(userId, prepared.input.recommendationId, txnId);
    }
    if (prepared.input.alertId !== null) {
      await markAlertActed(userId, prepared.input.alertId, txnId);
    }
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

// ---------------------------------------------------------------------------
// Dividends, fees, transfers, deletes
// ---------------------------------------------------------------------------

const DividendInput = z.object({
  listingId: z.number().int().positive(),
  paidAtMs: instant,
  tz: timeZone,
  grossCents: cents.refine((c) => c > 0),
  withholdingCents: cents.default(0),
  feesCents: cents.default(0),
  brokerId: z.number().int().positive().nullable().default(null),
  ownership: z.enum(OWNERSHIPS).default("sole"),
  /** The dividend alert that prefilled the dialog. */
  alertId: z.number().int().positive().nullable().default(null),
  notes,
});

export async function recordDividendAction(
  raw: z.input<typeof DividendInput>,
): Promise<ActionResult<{ id: number }>> {
  try {
    const userId = await requireUser();
    const input = DividendInput.parse(raw);
    if (input.withholdingCents + input.feesCents > input.grossCents) {
      return { ok: false, error: "fees_exceed_amount" };
    }
    if (input.alertId !== null) {
      const listing = await getListing(input.listingId);
      if (!listing) return { ok: false, error: "not_found" };
      await assertAlertFor(userId, input.alertId, listing.securityId);
    }
    const id = await recordTransaction(userId, {
      type: "dividend",
      listingId: input.listingId,
      executedAt: new Date(input.paidAtMs),
      tz: input.tz,
      unitsE8: 0,
      price: null,
      priceCurrency: null,
      priceSource: null,
      fxToHome: null,
      grossCents: input.grossCents,
      feesCents: input.feesCents,
      withholdingCents: input.withholdingCents,
      currency: await homeCurrencyOf(userId),
      brokerId: input.brokerId,
      ownership: input.ownership,
      source: "manual",
      alertId: input.alertId,
      notes: input.notes ?? null,
    });
    if (input.alertId !== null) await markAlertActed(userId, input.alertId, id);
    revalidatePath(PATH);
    return { ok: true, data: { id } };
  } catch (err) {
    return failure(err);
  }
}

const FeeInput = z.object({
  atMs: instant,
  tz: timeZone,
  amountCents: cents.refine((c) => c > 0),
  brokerId: z.number().int().positive().nullable().default(null),
  listingId: z.number().int().positive().nullable().default(null),
  notes,
});

export async function recordFeeAction(
  raw: z.input<typeof FeeInput>,
): Promise<ActionResult<{ id: number }>> {
  try {
    const userId = await requireUser();
    const input = FeeInput.parse(raw);
    const id = await recordTransaction(userId, {
      type: "fee",
      listingId: input.listingId,
      executedAt: new Date(input.atMs),
      tz: input.tz,
      unitsE8: 0,
      price: null,
      priceCurrency: null,
      priceSource: null,
      fxToHome: null,
      grossCents: 0,
      feesCents: input.amountCents,
      withholdingCents: 0,
      currency: await homeCurrencyOf(userId),
      brokerId: input.brokerId,
      ownership: "sole",
      source: "manual",
      notes: input.notes ?? null,
    });
    revalidatePath(PATH);
    return { ok: true, data: { id } };
  } catch (err) {
    return failure(err);
  }
}

const TransferInput = z.object({
  listingId: z.number().int().positive(),
  units: z.number().positive().max(1e9),
  fromBrokerId: z.number().int().positive(),
  toBrokerId: z.number().int().positive(),
  atMs: instant,
  tz: timeZone,
  ownership: z.enum(OWNERSHIPS).default("sole"),
  notes,
});

export async function recordTransferAction(
  raw: z.input<typeof TransferInput>,
): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    const input = TransferInput.parse(raw);
    await recordTransfer(userId, {
      listingId: input.listingId,
      unitsE8: Math.round(input.units * 100_000_000),
      fromBrokerId: input.fromBrokerId,
      toBrokerId: input.toBrokerId,
      executedAt: new Date(input.atMs),
      tz: input.tz,
      ownership: input.ownership,
      currency: await homeCurrencyOf(userId),
      notes: input.notes ?? null,
    });
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteTransactionAction(id: number): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    await deleteTransaction(userId, z.number().int().positive().parse(id));
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

// ---------------------------------------------------------------------------
// Brokers
// ---------------------------------------------------------------------------

const BrokerInput = z.object({
  id: z.number().int().positive().nullable().default(null),
  name: z.string().trim().min(1).max(60),
  fractional: z.boolean().default(false),
  minOrderCents: cents.default(0),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default("EUR"),
});

export async function saveBrokerAction(
  raw: z.input<typeof BrokerInput>,
): Promise<ActionResult<{ id: number }>> {
  try {
    const userId = await requireUser();
    const input = BrokerInput.parse(raw);
    const values = {
      name: input.name,
      fractional: input.fractional,
      minOrderCents: input.minOrderCents,
      currency: input.currency,
    };
    if (input.id !== null) {
      const [row] = await db
        .update(investBrokers)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(investBrokers.id, input.id), eq(investBrokers.userId, userId)))
        .returning({ id: investBrokers.id });
      if (!row) return { ok: false, error: "not_found" };
      revalidatePath(PATH);
      return { ok: true, data: { id: row.id } };
    }
    const [row] = await db
      .insert(investBrokers)
      .values({ userId, ...values })
      .onConflictDoNothing()
      .returning({ id: investBrokers.id });
    if (!row) return { ok: false, error: "duplicate" };
    revalidatePath(PATH);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

/** Archives a broker that has transactions; deletes one that has none. */
export async function archiveBrokerAction(id: number): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    const brokerId = z.number().int().positive().parse(id);
    const used = await db.$count(
      investTransactions,
      and(eq(investTransactions.userId, userId), eq(investTransactions.brokerId, brokerId)),
    );
    if (used > 0) {
      await db
        .update(investBrokers)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(investBrokers.id, brokerId), eq(investBrokers.userId, userId)));
    } else {
      await db
        .delete(investBrokers)
        .where(and(eq(investBrokers.id, brokerId), eq(investBrokers.userId, userId)));
    }
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

/**
 * The person's broker for a popular one, added with its usual order rules the
 * first time it's picked. One they already have under any of its names is
 * reused (and brought back if it was archived), so picking it twice is safe.
 */
export async function addCatalogBrokerAction(key: string): Promise<ActionResult<{ id: number }>> {
  try {
    const userId = await requireUser();
    const entry = catalogBroker(z.string().max(40).parse(key));
    if (!entry) return { ok: false, error: "not_found" };
    const mine = await db.select().from(investBrokers).where(eq(investBrokers.userId, userId));
    const same = mine
      .filter((b) => matchCatalog(b.name)?.key === entry.key)
      .sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null));
    const existing = same[0] ?? mine.find((b) => b.name === entry.name);
    if (existing) {
      if (existing.archivedAt !== null) {
        await db
          .update(investBrokers)
          .set({ archivedAt: null, updatedAt: new Date() })
          .where(and(eq(investBrokers.id, existing.id), eq(investBrokers.userId, userId)));
        revalidatePath(PATH);
      }
      return { ok: true, data: { id: existing.id } };
    }
    const [row] = await db
      .insert(investBrokers)
      .values({
        userId,
        name: entry.name,
        fractional: entry.fractional,
        minOrderCents: Math.round(entry.minOrder * 100),
        currency: entry.currency,
      })
      .onConflictDoNothing()
      .returning({ id: investBrokers.id });
    if (!row) return { ok: false, error: "duplicate" };
    revalidatePath(PATH);
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    return failure(err);
  }
}

const AssignBrokerInput = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(MAX_BULK_ASSIGN),
  brokerId: z.number().int().positive(),
});

/** Sets one broker on several past buys, sells, dividends and fees. */
export async function assignBrokerAction(
  raw: z.input<typeof AssignBrokerInput>,
): Promise<ActionResult<{ updated: number }>> {
  try {
    const userId = await requireUser();
    const input = AssignBrokerInput.parse(raw);
    const updated = await setTransactionsBroker(userId, input.ids, input.brokerId);
    revalidatePath(PATH);
    return { ok: true, data: { updated } };
  } catch (err) {
    return failure(err);
  }
}

// ---------------------------------------------------------------------------
// Prices, refresh, disclaimer
// ---------------------------------------------------------------------------

const ManualPriceInput = z.object({
  listingId: z.number().int().positive(),
  day: z.string().refine(isDay),
  close: z.number().positive().max(1e9),
});

/** A typed closing price, for manual-price mode or a day the provider lacks. */
export async function addManualPriceAction(
  raw: z.input<typeof ManualPriceInput>,
): Promise<ActionResult> {
  try {
    await requireUser();
    const input = ManualPriceInput.parse(raw);
    // The person's local today can be a day ahead of the UTC one (east of Greenwich).
    const latest = addDays(new Date().toISOString().slice(0, 10), 1);
    if (input.day > latest) return { ok: false, error: "future" };
    const listing = await getListing(input.listingId);
    if (!listing) return { ok: false, error: "not_found" };
    const close = input.close;
    await upsertBars(
      listing.id,
      [{ day: input.day, open: null, high: null, low: null, close, volume: null }],
      { source: "manual" },
    );
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

export async function refreshMarketDataAction(): Promise<ActionResult<RefreshResult>> {
  try {
    const userId = await requireUser();
    const result = await refreshForUser(userId, { useReserve: true });
    // Only news re-renders the page: the kicker calls this on every visit.
    if (result.changed) revalidatePath(PATH);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}

export async function acknowledgeDisclaimerAction(): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    const now = new Date();
    await db
      .insert(investSettings)
      .values({ userId, disclaimerAckAt: now })
      .onConflictDoUpdate({
        target: investSettings.userId,
        set: { disclaimerAckAt: now, updatedAt: now },
      });
    await db.insert(investJournal).values({ userId, type: "disclaimer_ack" });
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}
