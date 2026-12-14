import "server-only";

import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "@/db/client";
import { investJournal, investListings, investSecurities } from "@/db/schema";
import { ActionError } from "./action-helpers";
import { addInstrument, fromMatch, type NewInstrument } from "./instruments";
import type { MarketDataProvider } from "./providers/market-data";
import { isValidIsin, looksLeveraged, normalizeSymbol, splitSymbol } from "./symbols";
import { TIERS, type Tier, type Vehicle } from "./types";

/**
 * Instruments the model proposes outside the universe (S3: AI tickers).
 *
 * A proposal goes through the symbol pipeline (regex, then a provider search
 * that must return the exact symbol with a type and a currency) and is
 * stored as a candidate listing with `metadata_source = ai`. No prices are
 * fetched for it and it is never recommended until the user confirms it:
 * they check the ISIN (and, for a fund, that it is UCITS with an EU key
 * information document), then one click. The next analysis can then pick it
 * as a candidate. Rejecting marks the listing invalid, so the same symbol is
 * not proposed again.
 */

export const MAX_PROPOSALS_PER_RUN = 3;
const MAX_REASON_CHARS = 240;
const FUND_VEHICLES: ReadonlySet<Vehicle> = new Set(["etf", "money_market_fund", "index_fund"]);

export interface Proposal {
  symbol: string;
  reason: string;
  tier: Tier;
}

/** Proposals from each tier's answer: valid symbols not yet known, at most three. */
export function collectProposals(
  answers: readonly { tier: Tier; answer: unknown }[],
  known: ReadonlySet<string>,
): Proposal[] {
  const out: Proposal[] = [];
  const seen = new Set<string>();
  for (const { tier, answer } of answers) {
    if (!answer || typeof answer !== "object") continue;
    const list = (answer as { proposals?: unknown }).proposals;
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (!p || typeof p !== "object") continue;
      const raw = (p as { symbol?: unknown }).symbol;
      const reason = (p as { reason?: unknown }).reason;
      const symbol = typeof raw === "string" ? normalizeSymbol(raw) : null;
      if (!symbol || known.has(symbol) || seen.has(symbol)) continue;
      seen.add(symbol);
      out.push({
        symbol,
        tier,
        reason: typeof reason === "string" ? reason.trim().slice(0, MAX_REASON_CHARS) : "",
      });
      if (out.length >= MAX_PROPOSALS_PER_RUN) return out;
    }
  }
  return out;
}

/** A proposal the provider knows, with what is needed to store it. */
export interface CheckedProposal extends Proposal {
  instrument: NewInstrument;
}

/**
 * The proposals that exist, as the provider describes them. Stores nothing.
 * Without a provider nothing can be checked, so none pass. Never throws: a
 * failed search skips that symbol.
 */
export async function checkProposals(
  proposals: readonly Proposal[],
  provider: MarketDataProvider | null,
): Promise<CheckedProposal[]> {
  if (!provider) return [];
  const out: CheckedProposal[] = [];
  for (const p of proposals) {
    try {
      const { code } = splitSymbol(p.symbol);
      const match = (await provider.search(code)).find((m) => m.symbol.toUpperCase() === p.symbol);
      const instrument = match ? fromMatch(match) : null;
      if (!instrument || instrument.vehicle === "index" || instrument.vehicle === "fx_cash") {
        continue;
      }
      if (looksLeveraged(instrument.name)) continue;
      out.push({ ...p, instrument });
    } catch (err) {
      console.warn(
        "[investments] could not check a proposed symbol:",
        err instanceof Error ? err.name : "error",
      );
    }
  }
  return out;
}

/**
 * Stores checked proposals as candidates, journaling each for the user. Only
 * for a run that was saved: one that failed proposes nothing. Never throws: a
 * symbol that can't be stored is skipped.
 */
export async function storeProposals(
  userId: number,
  proposals: readonly CheckedProposal[],
  now: number,
): Promise<number> {
  let stored = 0;
  for (const p of proposals) {
    try {
      const listingId = await addInstrument(p.instrument, "ai");
      const [row] = await db
        .select({ securityId: investListings.securityId })
        .from(investListings)
        .where(eq(investListings.id, listingId));
      await db.insert(investJournal).values({
        userId,
        type: "security_proposed",
        securityId: row?.securityId ?? null,
        payloadJson: JSON.stringify({ listingId, tier: p.tier, reason: p.reason }),
        createdAt: new Date(now),
      });
      stored += 1;
    } catch (err) {
      console.warn(
        "[investments] could not store a proposed symbol:",
        err instanceof Error ? err.name : "error",
      );
    }
  }
  return stored;
}

export interface ProposalView {
  listingId: number;
  symbol: string;
  name: string;
  vehicle: Vehicle;
  exchange: string;
  currency: string;
  /** From the provider's search, to check against the fund's documents. */
  isin: string | null;
  tier: Tier | null;
  reason: string;
  proposedAt: number;
  /** Funds need the UCITS check as well as the ISIN. */
  needsUcits: boolean;
}

/** The user's proposals still waiting for a decision, newest first. */
export async function listProposals(userId: number): Promise<ProposalView[]> {
  const rows = await db
    .select({
      payloadJson: investJournal.payloadJson,
      createdAt: investJournal.createdAt,
      securityId: investJournal.securityId,
    })
    .from(investJournal)
    .where(and(eq(investJournal.userId, userId), eq(investJournal.type, "security_proposed")))
    .orderBy(desc(investJournal.createdAt));
  const byListing = new Map<number, { tier: Tier | null; reason: string; at: number }>();
  for (const r of rows) {
    let payload: { listingId?: unknown; tier?: unknown; reason?: unknown } = {};
    try {
      payload = JSON.parse(r.payloadJson) as typeof payload;
    } catch {
      continue;
    }
    if (typeof payload.listingId !== "number" || byListing.has(payload.listingId)) continue;
    byListing.set(payload.listingId, {
      tier: TIERS.find((t) => t === payload.tier) ?? null,
      reason: typeof payload.reason === "string" ? payload.reason : "",
      at: r.createdAt?.getTime() ?? 0,
    });
  }
  if (byListing.size === 0) return [];
  const listings = await db
    .select({
      listingId: investListings.id,
      symbol: investListings.symbol,
      exchange: investListings.exchange,
      currency: investListings.quoteCurrency,
      name: investSecurities.name,
      vehicle: investSecurities.vehicle,
      isin: investSecurities.isin,
    })
    .from(investListings)
    .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id))
    .where(
      and(
        inArray(investListings.id, [...byListing.keys()]),
        eq(investListings.status, "candidate"),
        eq(investSecurities.metadataSource, "ai"),
        isNull(investSecurities.confirmedAt),
      ),
    );
  return listings
    .map((l): ProposalView => {
      const meta = byListing.get(l.listingId);
      return {
        ...l,
        tier: meta?.tier ?? null,
        reason: meta?.reason ?? "",
        proposedAt: meta?.at ?? 0,
        needsUcits: FUND_VEHICLES.has(l.vehicle),
      };
    })
    .sort((a, b) => b.proposedAt - a.proposedAt);
}

export class ProposalError extends ActionError {
  constructor(code: "proposal_not_found" | "invalid_isin" | "ucits_required") {
    super(code);
    this.name = "ProposalError";
  }
}

async function ownProposal(userId: number, listingId: number) {
  const open = await listProposals(userId);
  const found = open.find((p) => p.listingId === listingId);
  if (!found) throw new ProposalError("proposal_not_found");
  const [row] = await db
    .select({ securityId: investListings.securityId })
    .from(investListings)
    .where(eq(investListings.id, listingId));
  if (!row) throw new ProposalError("proposal_not_found");
  return { ...found, securityId: row.securityId };
}

/**
 * The user checked the instrument: its ISIN, and for a fund that it is
 * UCITS. The listing becomes active (prices are fetched from now on) and the
 * security confirmed, so the next analysis may consider it. An ISIN the
 * universe already knows moves the listing onto that security.
 */
export async function confirmProposal(
  userId: number,
  input: { listingId: number; isin: string; ucits: boolean },
  now = Date.now(),
): Promise<void> {
  const proposal = await ownProposal(userId, input.listingId);
  const isin = input.isin.trim().toUpperCase();
  if (!isValidIsin(isin)) throw new ProposalError("invalid_isin");
  if (proposal.needsUcits && !input.ucits) throw new ProposalError("ucits_required");
  const at = new Date(now);
  const [other] = await db
    .select({ id: investSecurities.id })
    .from(investSecurities)
    .where(and(eq(investSecurities.isin, isin), ne(investSecurities.id, proposal.securityId)));
  const securityId = other?.id ?? proposal.securityId;
  const statements = [
    db
      .update(investListings)
      .set({ securityId, status: "active", statusReason: null, updatedAt: at })
      .where(eq(investListings.id, input.listingId)),
    other
      ? db
          .update(investSecurities)
          .set({ confirmedAt: at, updatedAt: at })
          .where(and(eq(investSecurities.id, other.id), isNull(investSecurities.confirmedAt)))
      : db
          .update(investSecurities)
          .set({
            isin,
            domicile: isin.slice(0, 2),
            isUcits: proposal.needsUcits ? true : null,
            confirmedAt: at,
            updatedAt: at,
          })
          .where(eq(investSecurities.id, proposal.securityId)),
    db.insert(investJournal).values({
      userId,
      type: "security_confirmed",
      securityId,
      payloadJson: JSON.stringify({ listingId: input.listingId, isin, from: "proposal" }),
      createdAt: at,
    }),
  ] as const;
  await db.batch(statements);
}

/** Not wanted: the listing is marked invalid, so the symbol isn't proposed again. */
export async function rejectProposal(userId: number, listingId: number, now = Date.now()) {
  const proposal = await ownProposal(userId, listingId);
  const at = new Date(now);
  await db.batch([
    db
      .update(investListings)
      .set({ status: "invalid", statusReason: "rejected_by_user", updatedAt: at })
      .where(eq(investListings.id, listingId)),
    db.insert(investJournal).values({
      userId,
      type: "security_rejected",
      securityId: proposal.securityId,
      payloadJson: JSON.stringify({ listingId }),
      createdAt: at,
    }),
  ]);
}
