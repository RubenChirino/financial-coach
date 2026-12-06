import "server-only";

import { and, asc, eq, like, or } from "drizzle-orm";
import { db } from "@/db/client";
import { investListings, investSecurities } from "@/db/schema";
import { marketData } from "./config";
import { exchangeInfo } from "./exchanges";
import { majorCurrency } from "./market-store";
import { ProviderError, type ProviderErrorCode } from "./providers/http";
import type { MarketDataProvider, SymbolMatch } from "./providers/market-data";
import { isValidIsin, looksLeveraged, normalizeSymbol, splitSymbol } from "./symbols";
import type { ListingStatus, Sleeve, Vehicle } from "./types";
import { ensureUniverse } from "./universe";

/**
 * Finding and adding instruments for the buy dialog. Recording a transaction
 * accepts any real instrument (past holdings can be anything); only
 * recommendations go through the buyability filter.
 */

export interface InstrumentOption {
  /** Null for a provider search result that is not stored yet. */
  listingId: number | null;
  symbol: string;
  name: string;
  isin: string | null;
  exchange: string;
  currency: string;
  vehicle: Vehicle;
  status: ListingStatus | null;
}

export interface InstrumentSearch {
  options: InstrumentOption[];
  /** Set when the provider search failed; local results are still returned. */
  providerError: ProviderErrorCode | null;
}

const LOCAL_LIMIT = 20;

/** Escapes LIKE wildcards in user input. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function vehicleFromProviderType(type: string): Vehicle | null {
  const t = type.trim().toLowerCase();
  if (t.includes("stock")) return "stock";
  if (t === "etf") return "etf";
  if (t === "etc" || t.includes("commodity")) return "etc";
  if (t.includes("fund")) return "index_fund";
  if (t === "index") return "index";
  if (t === "currency") return "fx_cash";
  return null;
}

export async function searchInstruments(
  query: string,
  provider: MarketDataProvider | null = marketData(),
): Promise<InstrumentSearch> {
  await ensureUniverse();
  const q = query.trim().slice(0, 40);
  const where = and(
    eq(investListings.investable, true),
    q
      ? or(
          like(investListings.symbol, likePattern(q.toUpperCase())),
          like(investSecurities.name, likePattern(q)),
          eq(investSecurities.isin, q.toUpperCase()),
        )
      : undefined,
  );
  const local = await db
    .select({
      listingId: investListings.id,
      symbol: investListings.symbol,
      name: investSecurities.name,
      isin: investSecurities.isin,
      exchange: investListings.exchange,
      currency: investListings.quoteCurrency,
      vehicle: investSecurities.vehicle,
      status: investListings.status,
    })
    .from(investListings)
    .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id))
    .where(where)
    .orderBy(asc(investSecurities.name))
    .limit(LOCAL_LIMIT);

  const options: InstrumentOption[] = [...local];
  let providerError: ProviderErrorCode | null = null;
  if (provider && q.length >= 2) {
    try {
      const seen = new Set(local.map((o) => o.symbol));
      for (const m of await provider.search(q)) {
        const vehicle = vehicleFromProviderType(m.type);
        if (!vehicle || seen.has(m.symbol)) continue;
        seen.add(m.symbol);
        options.push({
          listingId: null,
          symbol: m.symbol,
          name: m.name,
          isin: m.isin && isValidIsin(m.isin) ? m.isin : null,
          exchange: m.exchange,
          currency: m.currency ? majorCurrency(m.currency).currency : "",
          vehicle,
          status: null,
        });
      }
    } catch (err) {
      providerError = err instanceof ProviderError ? err.code : "unavailable";
    }
  }
  return { options, providerError };
}

export interface NewInstrument {
  symbol: string;
  name: string;
  vehicle: Vehicle;
  /** Provider or typed currency code (GBX/GBp are normalized to GBP). */
  currency: string;
  isin?: string | null;
}

/**
 * Who supplied the metadata. A model's proposal is stored as a candidate
 * listing: no prices are fetched and it can't be recommended until the user
 * confirms it.
 */
export type InstrumentSource = "user" | "ai";

export class InstrumentError extends Error {
  constructor(readonly code: "invalid_symbol" | "invalid_isin" | "invalid_currency") {
    super(code);
    this.name = "InstrumentError";
  }
}

export function defaultSleeve(vehicle: Vehicle): Sleeve | null {
  if (vehicle === "stock") return "satellite";
  if (vehicle === "etc" || vehicle === "commodity") return "real_assets";
  if (vehicle === "money_market_fund") return "fixed_income";
  return null;
}

/**
 * Stores an instrument the user picked from a search or typed in, reusing
 * the security when the ISIN is already known. Returns the listing id.
 */
export async function addInstrument(
  input: NewInstrument,
  source: InstrumentSource = "user",
): Promise<number> {
  const symbol = normalizeSymbol(input.symbol);
  if (!symbol) throw new InstrumentError("invalid_symbol");
  const isin = input.isin?.trim().toUpperCase() || null;
  if (isin && !isValidIsin(isin)) throw new InstrumentError("invalid_isin");
  const { currency, scale } = majorCurrency(input.currency);
  if (!/^[A-Z]{3}$/.test(currency)) throw new InstrumentError("invalid_currency");

  const [existing] = await db
    .select({ id: investListings.id })
    .from(investListings)
    .where(eq(investListings.symbol, symbol));
  if (existing) return existing.id;

  const name = input.name.trim().slice(0, 200) || symbol;
  let securityId: number | undefined;
  if (isin) {
    const [sec] = await db
      .select({ id: investSecurities.id })
      .from(investSecurities)
      .where(eq(investSecurities.isin, isin));
    securityId = sec?.id;
  }
  if (securityId === undefined) {
    const [sec] = await db
      .insert(investSecurities)
      .values({
        isin,
        name,
        vehicle: input.vehicle,
        leveraged: looksLeveraged(name),
        sleeve: defaultSleeve(input.vehicle),
        metadataSource: source,
      })
      .returning({ id: investSecurities.id });
    securityId = sec?.id;
  }
  if (securityId === undefined) throw new Error("could not store the security");

  const { exchange } = splitSymbol(symbol);
  const info = exchangeInfo(exchange);
  const [listing] = await db
    .insert(investListings)
    .values({
      symbol,
      securityId,
      exchange,
      quoteCurrency: currency,
      priceScale: scale,
      timezone: info?.timezone ?? "UTC",
      investable: input.vehicle !== "index",
      status: source === "ai" ? "candidate" : "active",
      statusReason: source === "ai" ? "needs_confirmation" : null,
      euRegulated: info ? info.eu : null,
      newsQuery: name,
    })
    .onConflictDoNothing({ target: investListings.symbol })
    .returning({ id: investListings.id });
  if (listing) return listing.id;
  const [raced] = await db
    .select({ id: investListings.id })
    .from(investListings)
    .where(eq(investListings.symbol, symbol));
  if (!raced) throw new Error("could not store the listing");
  return raced.id;
}

/** Maps a provider match to the input `addInstrument` takes. */
export function fromMatch(match: SymbolMatch): NewInstrument | null {
  const vehicle = vehicleFromProviderType(match.type);
  if (!vehicle || !match.currency) return null;
  return {
    symbol: match.symbol,
    name: match.name,
    vehicle,
    currency: match.currency,
    isin: match.isin,
  };
}
