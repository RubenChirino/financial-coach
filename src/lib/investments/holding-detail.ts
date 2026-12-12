import "server-only";

import { lttb } from "@/lib/charts/lttb";
import { adjustedCloses, type SplitLike, toTodayBasis } from "./adjust";
import { addDays, localDay } from "./exchanges";
import type { LedgerListing } from "./ledger";
import type { LedgerTxn } from "./lots";
import { getBars, getCorporateActions } from "./market-store";
import { getPortfolio, type HoldingView, loadPortfolioContext } from "./portfolio";
import { OWNERSHIPS, type Ownership } from "./types";
import { pricingListings } from "./value-series";

/**
 * What the holding sheet loads when it opens: five years of the security's
 * price, the user's buys and sells on that chart, and the holding as the
 * Portfolio tab values it. Prices stay in the listing's quote currency, split-
 * adjusted to today's basis, so the markers sit on the line.
 */

export interface HoldingMarker {
  txnId: number;
  type: "buy" | "sell";
  day: string;
  /** Today's split basis. */
  unitsE8: number;
  /** Price per unit in today's split basis, in `currency`; null when not recorded. */
  price: number | null;
  currency: string | null;
  /** False when the trade was on another listing than the chart's (another currency). */
  onChart: boolean;
}

export interface HoldingDetail {
  key: string;
  listing: { id: number; symbol: string; name: string; currency: string };
  /** Split-adjusted closes, oldest first, downsampled. */
  prices: { day: string; close: number }[];
  markers: HoldingMarker[];
  /** The open position, or null when it has been sold in full. */
  holding: HoldingView | null;
}

const YEARS = 5;
const MAX_POINTS = 260;

export function parseHoldingKey(key: string): { securityId: number; ownership: Ownership } | null {
  // Canonical keys only (no leading zero), so the key matches the portfolio's.
  const match = /^([1-9]\d{0,11}):([a-z]+)$/.exec(key);
  if (!match) return null;
  const ownership = OWNERSHIPS.find((o) => o === match[2]);
  const securityId = Number(match[1]);
  return ownership && securityId > 0 ? { securityId, ownership } : null;
}

/** The user's buys and sells, placed on the chart's listing when they traded on it. */
function markersOf(
  txns: readonly LedgerTxn[],
  listings: ReadonlyMap<number, LedgerListing>,
  chartId: number,
): HoldingMarker[] {
  const out: HoldingMarker[] = [];
  for (const t of txns) {
    if (t.type !== "buy" && t.type !== "sell") continue;
    const tl = t.listingId === null ? undefined : listings.get(t.listingId);
    out.push({
      txnId: t.id,
      type: t.type,
      day: localDay(t.executedAt, tl?.timezone ?? "UTC"),
      unitsE8: Math.round(t.unitsE8 * t.splitFactor),
      price: t.price === null ? null : t.price / t.splitFactor,
      currency: tl?.quoteCurrency ?? null,
      onChart: t.listingId === chartId,
    });
  }
  return out;
}

/** Reads before giving up on one that no refresh got into. */
const MAX_READS = 3;

export async function getHoldingDetail(
  userId: number,
  key: string,
  now: number = Date.now(),
): Promise<HoldingDetail | null> {
  const parsed = parseHoldingKey(key);
  if (!parsed) return null;
  for (let reads = 1; ; reads++) {
    const read = await readHolding(userId, parsed, now);
    if (!read) return null;
    // The prices are read after the splits. If a refresh stored a split in
    // between, they may be the ones after it: read it all again.
    const stored = await getCorporateActions([read.detail.listing.id]);
    const splits = stored.get(read.detail.listing.id)?.splits ?? [];
    if (reads === MAX_READS || JSON.stringify(splits) === JSON.stringify(read.splits)) {
      return read.detail;
    }
  }
}

async function readHolding(
  userId: number,
  parsed: { securityId: number; ownership: Ownership },
  now: number,
): Promise<{ detail: HoldingDetail; splits: readonly SplitLike[] } | null> {
  // One read of the ledger and its splits: prices, markers and the position
  // are all worked out in the same basis.
  const ctx = await loadPortfolioContext(userId);
  const { ledger, txns } = ctx;
  const mine = txns.filter(
    (t) => t.securityId === parsed.securityId && t.ownership === parsed.ownership,
  );
  if (mine.length === 0) return null;

  // Chart the listing with the most units bought, as the value series does.
  const chartId =
    pricingListings(mine).get(parsed.securityId) ??
    mine.find((t) => t.listingId !== null)?.listingId;
  const listing = chartId == null ? undefined : ledger.listings.get(chartId);
  if (!listing) return null;

  const today = localDay(now, listing.timezone);
  const fromDay = addDays(today, -Math.round(YEARS * 365.25));
  const [bars, portfolio] = await Promise.all([
    getBars(listing.id, { fromDay }),
    getPortfolio(userId, ctx),
  ]);
  const splits = ledger.splits.get(listing.id) ?? [];
  // The same basis as the markers: today's, splits after the last bar included.
  const closes = toTodayBasis(adjustedCloses(bars, splits, null), splits).map((p) => ({
    day: p.day,
    close: p.value,
  }));

  const markers = markersOf(mine, ledger.listings, listing.id);

  const detail: HoldingDetail = {
    key: `${parsed.securityId}:${parsed.ownership}`,
    listing: {
      id: listing.id,
      symbol: listing.symbol,
      name: listing.name,
      currency: listing.quoteCurrency,
    },
    prices: lttb(
      closes,
      MAX_POINTS,
      (p) => Date.parse(`${p.day}T00:00:00Z`),
      (p) => p.close,
    ),
    markers,
    holding:
      portfolio.holdings.find((h) => h.key === `${parsed.securityId}:${parsed.ownership}`) ?? null,
  };
  return { detail, splits };
}
