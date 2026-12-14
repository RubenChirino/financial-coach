import "server-only";

import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { investCorporateActions, investListings, investPriceBars } from "@/db/schema";
import type { DividendLike, SplitLike } from "./adjust";
import type { DailyBar, DividendEvent, Quote, SplitEvent } from "./providers/market-data";
import type { BarSource } from "./types";

/**
 * Reads and writes of the shared market cache: daily bars, quotes and
 * corporate actions. Prices arrive in provider units and are stored in the
 * listing's quote currency (the listing's `price_scale` applied once, here).
 */

const UPSERT_CHUNK = 200;

/** Zero or negative open/high/low means "not reported" for some listings. */
function positiveOrNull(v: number | null): number | null {
  return v !== null && Number.isFinite(v) && v > 0 ? v : null;
}

export function scaleBar(bar: DailyBar, scale: number): DailyBar {
  const s = (v: number | null) => (v === null ? null : v * scale);
  return {
    day: bar.day,
    open: s(positiveOrNull(bar.open)),
    high: s(positiveOrNull(bar.high)),
    low: s(positiveOrNull(bar.low)),
    close: bar.close * scale,
    volume: bar.volume,
  };
}

/**
 * A bar that cannot be real (non-positive close, high below low, close far
 * outside the day's range). Kept with `bad_bar` set so it is auditable, and
 * skipped by valuation, stats and triggers.
 */
export function isImpossibleBar(bar: DailyBar): boolean {
  if (!Number.isFinite(bar.close) || bar.close <= 0) return true;
  const { high, low, close } = bar;
  if (high !== null && low !== null) {
    if (high < low) return true;
    const tolerance = high * 0.005;
    if (close > high + tolerance || close < low - tolerance) return true;
  }
  return false;
}

export async function upsertBars(
  listingId: number,
  bars: readonly DailyBar[],
  options: { scale?: number; source?: BarSource } = {},
): Promise<number> {
  const scale = options.scale ?? 1;
  const source = options.source ?? "provider";
  const now = new Date();
  const rows = bars.map((raw) => {
    const bar = scaleBar(raw, scale);
    return {
      listingId,
      day: bar.day,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      source,
      badBar: isImpossibleBar(bar),
      fetchedAt: now,
    };
  });
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    await db
      .insert(investPriceBars)
      .values(rows.slice(i, i + UPSERT_CHUNK))
      .onConflictDoUpdate({
        target: [investPriceBars.listingId, investPriceBars.day],
        set: {
          open: sql`excluded.open`,
          high: sql`excluded.high`,
          low: sql`excluded.low`,
          close: sql`excluded.close`,
          volume: sql`excluded.volume`,
          source: sql`excluded.source`,
          badBar: sql`excluded.bad_bar`,
          fetchedAt: sql`excluded.fetched_at`,
        },
        // A typed price never replaces the provider's bar for that day.
        ...(source === "manual" ? { setWhere: sql`${investPriceBars.source} = 'manual'` } : {}),
      });
  }
  if (rows.length > 0) {
    // biome-ignore lint/complexity/useMathMinMax: ISO day strings; Math.min would give NaN.
    const first = rows.reduce((min, r) => (r.day < min ? r.day : min), rows[0]?.day ?? "");
    await db
      .update(investListings)
      .set({
        firstBarDay: sql`coalesce(min(${investListings.firstBarDay}, ${first}), ${first})`,
        ...(source === "provider" ? { historyFetchedAt: now } : {}),
        updatedAt: now,
      })
      .where(eq(investListings.id, listingId));
  }
  return rows.length;
}

export interface StoredBar {
  day: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
  source: BarSource;
}

const barColumns = {
  day: investPriceBars.day,
  open: investPriceBars.open,
  high: investPriceBars.high,
  low: investPriceBars.low,
  close: investPriceBars.close,
  volume: investPriceBars.volume,
  source: investPriceBars.source,
};

/** Good bars for a listing, oldest first. */
export async function getBars(
  listingId: number,
  range: { fromDay?: string; toDay?: string } = {},
): Promise<StoredBar[]> {
  const where = [eq(investPriceBars.listingId, listingId), eq(investPriceBars.badBar, false)];
  if (range.fromDay) where.push(gte(investPriceBars.day, range.fromDay));
  if (range.toDay) where.push(lte(investPriceBars.day, range.toDay));
  return db
    .select(barColumns)
    .from(investPriceBars)
    .where(and(...where))
    .orderBy(asc(investPriceBars.day));
}

export async function barOnOrBefore(listingId: number, day: string): Promise<StoredBar | null> {
  const [row] = await db
    .select(barColumns)
    .from(investPriceBars)
    .where(
      and(
        eq(investPriceBars.listingId, listingId),
        eq(investPriceBars.badBar, false),
        lte(investPriceBars.day, day),
      ),
    )
    .orderBy(desc(investPriceBars.day))
    .limit(1);
  return row ?? null;
}

export async function barOnOrAfter(listingId: number, day: string): Promise<StoredBar | null> {
  const [row] = await db
    .select(barColumns)
    .from(investPriceBars)
    .where(
      and(
        eq(investPriceBars.listingId, listingId),
        eq(investPriceBars.badBar, false),
        gte(investPriceBars.day, day),
      ),
    )
    .orderBy(asc(investPriceBars.day))
    .limit(1);
  return row ?? null;
}

/** The newest day the provider's bars reach; with `usable`, leaving out the ones that can't be real. */
export async function latestBarDay(
  listingId: number,
  { usable = false }: { usable?: boolean } = {},
): Promise<string | null> {
  const [row] = await db
    .select({ day: sql<string | null>`max(${investPriceBars.day})` })
    .from(investPriceBars)
    .where(
      and(
        eq(investPriceBars.listingId, listingId),
        eq(investPriceBars.source, "provider"),
        usable ? eq(investPriceBars.badBar, false) : undefined,
      ),
    );
  return row?.day ?? null;
}

/** Stores a delayed quote on the listing (scaled to the quote currency). */
export async function saveQuote(listingId: number, quote: Quote, scale = 1): Promise<void> {
  const now = new Date();
  await db
    .update(investListings)
    .set({
      lastPrice: quote.price * scale,
      lastPriceAt: new Date(quote.at),
      previousClose: quote.previousClose === null ? null : quote.previousClose * scale,
      quoteFetchedAt: now,
      updatedAt: now,
    })
    .where(eq(investListings.id, listingId));
}

/** Minor-unit currency codes some exchanges quote in, and their major unit. */
const MINOR_UNITS: Readonly<Record<string, { major: string; scale: number }>> = {
  GBX: { major: "GBP", scale: 0.01 },
  ZAC: { major: "ZAR", scale: 0.01 },
  ILA: { major: "ILS", scale: 0.01 },
};

/** Normalizes a provider currency code: "GBX" or "GBp" (pence) → GBP with scale 0.01. */
export function majorCurrency(code: string): { currency: string; scale: number } {
  const upper = code.trim().toUpperCase();
  const minor = MINOR_UNITS[upper] ?? (code.trim() === "GBp" ? MINOR_UNITS.GBX : undefined);
  return minor ? { currency: minor.major, scale: minor.scale } : { currency: upper, scale: 1 };
}

export async function upsertCorporateActions(
  listingId: number,
  splits: readonly SplitEvent[],
  dividends: readonly DividendEvent[],
): Promise<void> {
  const now = new Date();
  const rows = [
    ...splits.map((s) => ({
      listingId,
      type: "split" as const,
      exDate: s.exDate,
      splitNumerator: s.numerator,
      splitDenominator: s.denominator,
      amountPerUnit: null,
      currency: null,
      payDate: null,
      source: "provider" as const,
      fetchedAt: now,
    })),
    ...dividends.map((d) => {
      const { currency, scale } = d.currency
        ? majorCurrency(d.currency)
        : { currency: null, scale: 1 };
      return {
        listingId,
        type: "dividend" as const,
        exDate: d.exDate,
        splitNumerator: null,
        splitDenominator: null,
        amountPerUnit: d.amountPerUnit * scale,
        currency,
        payDate: d.payDate,
        source: "provider" as const,
        fetchedAt: now,
      };
    }),
  ];
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    await db
      .insert(investCorporateActions)
      .values(rows.slice(i, i + UPSERT_CHUNK))
      .onConflictDoUpdate({
        target: [
          investCorporateActions.listingId,
          investCorporateActions.type,
          investCorporateActions.exDate,
        ],
        set: {
          splitNumerator: sql`excluded.split_numerator`,
          splitDenominator: sql`excluded.split_denominator`,
          amountPerUnit: sql`excluded.amount_per_unit`,
          currency: sql`excluded.currency`,
          payDate: sql`excluded.pay_date`,
          fetchedAt: sql`excluded.fetched_at`,
        },
        setWhere: sql`${investCorporateActions.source} = 'provider'`,
      });
  }
  await db
    .update(investListings)
    .set({ actionsFetchedAt: now, updatedAt: now })
    .where(eq(investListings.id, listingId));
}

export interface ListingActions {
  splits: SplitLike[];
  dividends: (DividendLike & { currency: string | null; payDate: string | null })[];
}

/** Splits and dividends of the given listings, oldest first. */
export async function getCorporateActions(
  listingIds: readonly number[],
): Promise<Map<number, ListingActions>> {
  const out = new Map<number, ListingActions>();
  for (const id of listingIds) out.set(id, { splits: [], dividends: [] });
  if (listingIds.length === 0) return out;
  const rows = await db
    .select()
    .from(investCorporateActions)
    .where(inArray(investCorporateActions.listingId, [...listingIds]))
    .orderBy(asc(investCorporateActions.exDate));
  for (const r of rows) {
    const bucket = out.get(r.listingId);
    if (!bucket) continue;
    if (r.type === "split" && r.splitNumerator && r.splitDenominator) {
      bucket.splits.push({
        exDate: r.exDate,
        numerator: r.splitNumerator,
        denominator: r.splitDenominator,
      });
    } else if (r.type === "dividend" && r.amountPerUnit) {
      bucket.dividends.push({
        exDate: r.exDate,
        amountPerUnit: r.amountPerUnit,
        currency: r.currency,
        payDate: r.payDate,
      });
    }
  }
  return out;
}
