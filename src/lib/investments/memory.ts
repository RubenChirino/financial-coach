import "server-only";

import { and, desc, eq, gte, inArray, or } from "drizzle-orm";
import { db } from "@/db/client";
import {
  investJournal,
  investListings,
  investRecommendations,
  investSecurities,
  investTransactions,
} from "@/db/schema";
import { type JournalEntry, type MemoryEvent, memoryEvents } from "./memory-digest";

export type { MemoryEvent } from "./memory-digest";

/** Days of the journal the digest reads. */
export const MEMORY_DAYS = 180;
const MAX_ROWS = 400;
const TRADE_TYPES: ReadonlySet<string> = new Set(["txn_recorded", "rec_accepted"]);

/** Journal types the digest reads; the rest is bookkeeping. */
const READ_TYPES = [
  "analysis_run",
  "rec_accepted",
  "rec_dismissed",
  "txn_recorded",
  "alert_acted",
  "alert_dismissed",
  "review_hold",
  "security_proposed",
  "security_confirmed",
  "security_rejected",
] as const;
/** Those that say whether a dismissal still stands. */
const DECISION_TYPES = ["rec_accepted", "rec_dismissed", "txn_recorded"] as const;

/**
 * The user's recent decisions, newest first: what the advisor remembers
 * between analyses. Reads the append-only journal; symbols come from the
 * recommendation, the listing in the payload or the security's first
 * listing. A trade is dated when it happened, not when it was typed in.
 */
export function loadMemory(userId: number, now = Date.now()): Promise<MemoryEvent[]> {
  return readEvents(userId, { types: READ_TYPES, days: MEMORY_DAYS, limit: MAX_ROWS }, now);
}

/**
 * Dismissals and purchases of the last `days`, newest first and all of them:
 * they decide what may be recommended, so a busy journal must not hide one.
 */
export function loadDecisions(
  userId: number,
  days: number,
  now = Date.now(),
): Promise<MemoryEvent[]> {
  return readEvents(userId, { types: DECISION_TYPES, days, limit: null }, now);
}

async function readEvents(
  userId: number,
  read: { types: readonly (typeof READ_TYPES)[number][]; days: number; limit: number | null },
  now: number,
): Promise<MemoryEvent[]> {
  const since = new Date(now - read.days * 86_400_000);
  const query = db
    .select({
      id: investJournal.id,
      type: investJournal.type,
      createdAt: investJournal.createdAt,
      securityId: investJournal.securityId,
      payloadJson: investJournal.payloadJson,
      recSymbol: investListings.symbol,
      recTier: investRecommendations.tier,
      tradeAt: investTransactions.executedAt,
    })
    .from(investJournal)
    .leftJoin(investRecommendations, eq(investJournal.recommendationId, investRecommendations.id))
    .leftJoin(investListings, eq(investRecommendations.listingId, investListings.id))
    .leftJoin(
      investTransactions,
      and(
        eq(investJournal.transactionId, investTransactions.id),
        eq(investTransactions.userId, userId),
      ),
    )
    .where(
      and(
        eq(investJournal.userId, userId),
        inArray(investJournal.type, [...read.types]),
        // A trade counts from the day it happened, which an edit can move past its entry.
        or(gte(investJournal.createdAt, since), gte(investTransactions.executedAt, since)),
      ),
    )
    .orderBy(desc(investJournal.createdAt), desc(investJournal.id));
  const rows = await (read.limit === null ? query : query.limit(read.limit));

  const listingIds = new Set<number>();
  const securityIds = new Set<number>();
  const entries: JournalEntry[] = rows.map((r) => {
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(r.payloadJson);
      if (parsed && typeof parsed === "object") payload = parsed as Record<string, unknown>;
    } catch {
      // A damaged payload reads as empty.
    }
    if (typeof payload.listingId === "number") listingIds.add(payload.listingId);
    if (r.securityId !== null) securityIds.add(r.securityId);
    return {
      id: r.id,
      type: r.type,
      at:
        TRADE_TYPES.has(r.type) && r.tradeAt
          ? r.tradeAt.getTime()
          : (r.createdAt?.getTime() ?? now),
      securityId: r.securityId,
      payload,
      recSymbol: r.recSymbol,
      recTier: r.recTier,
    };
  });

  const symbols = { byListing: new Map<number, string>(), bySecurity: new Map<number, string>() };
  if (listingIds.size > 0) {
    const listed = await db
      .select({ id: investListings.id, symbol: investListings.symbol })
      .from(investListings)
      .where(inArray(investListings.id, [...listingIds]));
    for (const l of listed) symbols.byListing.set(l.id, l.symbol);
  }
  if (securityIds.size > 0) {
    const listed = await db
      .select({ securityId: investListings.securityId, symbol: investListings.symbol })
      .from(investListings)
      .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id))
      .where(inArray(investListings.securityId, [...securityIds]))
      .orderBy(investListings.id);
    for (const l of listed) {
      if (!symbols.bySecurity.has(l.securityId)) symbols.bySecurity.set(l.securityId, l.symbol);
    }
  }
  // Trades dated by execution can be older than rows written after them.
  entries.sort((a, b) => b.at - a.at || b.id - a.id);
  return memoryEvents(entries, symbols);
}
