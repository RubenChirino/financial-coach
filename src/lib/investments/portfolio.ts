import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { type InvestTransaction, investBrokers, users } from "@/db/schema";
import {
  type DayLot,
  holdingDayChange,
  type PortfolioDayChange,
  portfolioDayChange,
} from "./day-change";
import { addDays, localDay, quoteStands, zonedToUtc } from "./exchanges";
import { buildFxTable, type FxTable, loadFxTable } from "./fx";
import { type Ledger, type LedgerListing, loadLedger, toLedgerTxns } from "./ledger";
import { buildLots, type LedgerProblem, type Lot, priceReturnPct, type Realization } from "./lots";
import { barOnOrBefore } from "./market-store";
import { type CashFlow, flowSpanDays, XIRR_MIN_DAYS, xirr } from "./perf";
import type { CloseReason, Ownership, PriceSource, Sleeve, TxnType, Vehicle } from "./types";

/**
 * Read models for the Portfolio and History tabs. Everything is computed on
 * read from the ledger, the price cache and stored FX rates; nothing here
 * calls the network.
 */

export interface PriceInfo {
  value: number;
  currency: string;
  at: number | null;
  source: "quote" | "close" | "manual";
  /** Change since the previous close, when known. */
  dayChangePct: number | null;
}

export interface LotView {
  buyTxnId: number;
  brokerId: number | null;
  brokerName: string | null;
  openedAt: number;
  unitsE8: number;
  costCents: number;
  entryPrice: number | null;
  /** Quote currency of the lot's listing: `entryPrice` and `priceNow` are in it. */
  quoteCurrency: string;
  /** Today's price of the lot's listing; null when it has none. */
  priceNow: number | null;
  /** Bought on an Ideas recommendation (the robo-advisor). */
  fromRecommendation: boolean;
  valueCents: number | null;
  unrealizedCents: number | null;
}

export interface HoldingView {
  key: string;
  securityId: number;
  /** The listing that prices the holding (the one with the most units). */
  listingId: number;
  symbol: string;
  name: string;
  isin: string | null;
  quoteCurrency: string;
  vehicle: Vehicle;
  sleeve: Sleeve | null;
  ownership: Ownership;
  unitsE8: number;
  costCents: number;
  price: PriceInfo | null;
  valueCents: number | null;
  unrealizedCents: number | null;
  unrealizedPct: number | null;
  /**
   * Price return in `quoteCurrency`, without fees or currency moves (see
   * `priceReturnPct`): what most broker apps show for a foreign stock.
   */
  priceReturnPct: number | null;
  /** Change since the previous close, home cents; null without a live quote. */
  dayChangeCents: number | null;
  /** Gain/loss split, home currency: price moves vs currency moves. */
  priceEffectCents: number | null;
  fxEffectCents: number | null;
  firstBoughtAt: number;
  lots: LotView[];
}

/** Why the annual return shows or doesn't, for its caption. */
export type XirrState = "ok" | "needs_prices" | "too_recent" | "unavailable";

export interface PortfolioTotals {
  costCents: number;
  valueCents: number | null;
  unrealizedCents: number | null;
  realizedCents: number;
  dividendsNetCents: number;
  feesCents: number;
  /** Money-weighted annual return; null with under 30 days or unpriced holdings. */
  xirr: number | null;
  xirrState: XirrState;
}

export interface PortfolioView {
  homeCurrency: string;
  holdings: HoldingView[];
  totals: PortfolioTotals;
  problems: LedgerProblem[];
  /** Holdings without any price (manual mode with no typed price yet). */
  unpricedCount: number;
  /** Today's change of the holdings that have a live quote; null when none has. */
  dayChange: PortfolioDayChange | null;
  /** A conversion used a rate over a week older than the day it was for. */
  staleFx: boolean;
  hasTransactions: boolean;
}

export interface SellRow {
  sellTxnId: number;
  securityId: number;
  symbol: string;
  name: string;
  closedAt: number;
  unitsE8: number;
  costCents: number;
  proceedsCents: number;
  realizedCents: number;
  /** Units-weighted days between buy and sell. */
  holdingDays: number;
}

export interface DividendRow {
  txnId: number;
  symbol: string;
  name: string;
  paidAt: number;
  grossCents: number;
  withholdingCents: number;
  netCents: number;
}

export interface RealizedGroup {
  key: string;
  label: string;
  realizedCents: number;
  sells: number;
}

export interface HistoryView {
  homeCurrency: string;
  sells: SellRow[];
  bySecurity: RealizedGroup[];
  byMonth: RealizedGroup[];
  byYear: RealizedGroup[];
  dividends: DividendRow[];
  totals: {
    realizedCents: number;
    wins: number;
    losses: number;
    winRate: number | null;
    avgHoldingDays: number | null;
    dividendsNetCents: number;
    feesCents: number;
  };
}

const UNITS = 100_000_000;
const DAY_MS = 86_400_000;

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

async function homeCurrencyOf(userId: number): Promise<string> {
  const [row] = await db
    .select({ currency: users.currency })
    .from(users)
    .where(eq(users.id, userId));
  return row?.currency ?? "EUR";
}

/**
 * Converts each row's cents into the current home currency at the row's day,
 * or null when there is no rate for that day (`strict`).
 */
function strictConverter(fx: FxTable, home: string, ledger: Ledger, flagStale: () => void) {
  return (cents: number, row: InvestTransaction): number | null => {
    if (row.currency === home || cents === 0) return cents;
    const listing = row.listingId === null ? undefined : ledger.listings.get(row.listingId);
    const day = localDay(row.executedAt.getTime(), listing?.timezone ?? "UTC");
    const rate = fx.rate(row.currency, home, day);
    if (!rate) return null;
    if (rate.stale) flagStale();
    return Math.round(cents * rate.rate);
  };
}

/** As `strictConverter`, keeping the original cents when there is no rate (the ledger's lots). */
function converter(fx: FxTable, home: string, ledger: Ledger, flagStale: () => void) {
  const strict = strictConverter(fx, home, ledger, flagStale);
  return (cents: number, row: InvestTransaction) => strict(cents, row) ?? cents;
}

/**
 * The user's ledger with every row's cents in the current home currency,
 * plus the FX table that converted it. Shared with the value series.
 */
export async function loadPortfolioContext(userId: number) {
  const home = await homeCurrencyOf(userId);
  const ledger = await loadLedger(userId);
  const currencies = new Set<string>([home]);
  for (const r of ledger.rows) currencies.add(r.currency);
  for (const l of ledger.listings.values()) currencies.add(l.quoteCurrency);
  const firstDay = ledger.rows[0]
    ? addDays(ledger.rows[0].executedAt.toISOString().slice(0, 10), -1)
    : undefined;
  const fx = currencies.size > 1 ? await loadFxTable(currencies, firstDay) : buildFxTable([]);
  let staleFx = false;
  const flag = () => {
    staleFx = true;
  };
  const convert = converter(fx, home, ledger, flag);
  const convertStrict = strictConverter(fx, home, ledger, flag);
  const txns = toLedgerTxns(ledger, convert);
  return {
    home,
    ledger,
    fx,
    txns,
    convert,
    convertStrict,
    staleFx: () => staleFx,
    markStale: () => {
      staleFx = true;
    },
  };
}

async function priceOf(listing: LedgerListing, now: number): Promise<PriceInfo | null> {
  const bar = await barOnOrBefore(listing.id, utcDay(now));
  const quoteAt = listing.lastPriceAt?.getTime() ?? null;
  const localToday = localDay(now, listing.timezone);
  if (
    listing.lastPrice !== null &&
    quoteAt !== null &&
    quoteStands(localDay(quoteAt, listing.timezone), bar?.day ?? null, localToday)
  ) {
    const prev = listing.previousClose;
    return {
      value: listing.lastPrice,
      currency: listing.quoteCurrency,
      at: quoteAt,
      source: "quote",
      dayChangePct: prev && prev > 0 ? listing.lastPrice / prev - 1 : null,
    };
  }
  if (!bar) return null;
  return {
    value: bar.close,
    currency: listing.quoteCurrency,
    at: Date.parse(`${bar.day}T23:59:59Z`),
    source: bar.source === "manual" ? "manual" : "close",
    dayChangePct: null,
  };
}

async function brokerNames(userId: number): Promise<Map<number, string>> {
  const rows = await db
    .select({ id: investBrokers.id, name: investBrokers.name })
    .from(investBrokers)
    .where(eq(investBrokers.userId, userId));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Today's session on the exchange, from a live quote: its local day's start
 * and the quote's own time. Null for a stored close or a manual price, and
 * for a quote from an earlier day: on Monday before the open, Friday's price
 * still values the holding, but Friday's move is not today's.
 */
function quoteSession(price: PriceInfo | null, tz: string, now: number): DayLot["session"] {
  if (price?.source !== "quote" || price.at === null) return null;
  const day = localDay(price.at, tz);
  if (day !== localDay(now, tz)) return null;
  return { startMs: zonedToUtc(day, "00:00", tz), quotedMs: price.at };
}

interface LotValue {
  valueCents: number | null;
  priceEffect: number | null;
  fxEffect: number | null;
}

function valueLot(lot: Lot, price: PriceInfo | null, fxNow: number | null): LotValue {
  if (!price || fxNow === null) return { valueCents: null, priceEffect: null, fxEffect: null };
  const units = lot.unitsE8 / UNITS;
  const valueCents = Math.round(units * price.value * fxNow * 100);
  if (lot.entryPrice === null || lot.entryFx === null) {
    return { valueCents, priceEffect: null, fxEffect: null };
  }
  return {
    valueCents,
    priceEffect: Math.round(units * (price.value - lot.entryPrice) * lot.entryFx * 100),
    fxEffect: Math.round(units * price.value * (fxNow - lot.entryFx) * 100),
  };
}

export type PortfolioContext = Awaited<ReturnType<typeof loadPortfolioContext>>;

/**
 * `loaded`: a context the caller also reads, so both describe the same ledger.
 * `now`: the caller's own clock when it prices listings too, so both take the
 * same side of an exchange's midnight.
 */
export async function getPortfolio(
  userId: number,
  loaded?: PortfolioContext,
  now: number = Date.now(),
): Promise<PortfolioView> {
  const ctx = loaded ?? (await loadPortfolioContext(userId));
  const { home, ledger, fx, txns } = ctx;
  const { open, realized, problems } = buildLots(txns);
  const brokers = await brokerNames(userId);
  const day = utcDay(now);
  const recommended = new Set(
    ledger.rows.filter((r) => r.recommendationId !== null).map((r) => r.id),
  );

  const prices = new Map<number, PriceInfo | null>();
  for (const lot of open) {
    if (!prices.has(lot.listingId)) {
      const listing = ledger.listings.get(lot.listingId);
      prices.set(lot.listingId, listing ? await priceOf(listing, now) : null);
    }
  }
  const fxNow = (currency: string): number | null => {
    const r = fx.rate(currency, home, day);
    if (r?.stale) ctx.markStale();
    return r ? r.rate : null;
  };

  const groups = new Map<string, Lot[]>();
  for (const lot of open) {
    const key = `${lot.securityId}:${lot.ownership}`;
    const list = groups.get(key) ?? [];
    list.push(lot);
    groups.set(key, list);
  }

  const holdings: HoldingView[] = [];
  let unpricedCount = 0;
  for (const [key, lots] of groups) {
    const unitsByListing = new Map<number, number>();
    for (const l of lots)
      unitsByListing.set(l.listingId, (unitsByListing.get(l.listingId) ?? 0) + l.unitsE8);
    const primaryId =
      [...unitsByListing].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (lots[0] as Lot).listingId;
    const listing = ledger.listings.get(primaryId);
    if (!listing) continue;

    let value: number | null = 0;
    let priceEffect: number | null = 0;
    let fxEffect: number | null = 0;
    const lotViews: LotView[] = [];
    const dayLots: DayLot[] = [];
    for (const lot of lots) {
      const lotListing = ledger.listings.get(lot.listingId);
      const price = prices.get(lot.listingId) ?? null;
      const v = valueLot(lot, price, lotListing ? fxNow(lotListing.quoteCurrency) : null);
      dayLots.push({
        openedAt: lot.openedAt,
        valueCents: v.valueCents,
        costCents: lot.costCents,
        dayChangePct: price?.dayChangePct ?? null,
        session: quoteSession(price, lotListing?.timezone ?? "UTC", now),
      });
      value = value === null || v.valueCents === null ? null : value + v.valueCents;
      priceEffect =
        priceEffect === null || v.priceEffect === null ? null : priceEffect + v.priceEffect;
      fxEffect = fxEffect === null || v.fxEffect === null ? null : fxEffect + v.fxEffect;
      lotViews.push({
        buyTxnId: lot.buyTxnId,
        brokerId: lot.brokerId,
        brokerName: lot.brokerId === null ? null : (brokers.get(lot.brokerId) ?? null),
        openedAt: lot.openedAt,
        unitsE8: lot.unitsE8,
        costCents: lot.costCents,
        entryPrice: lot.entryPrice,
        quoteCurrency: lotListing?.quoteCurrency ?? listing.quoteCurrency,
        priceNow: price?.value ?? null,
        fromRecommendation: recommended.has(lot.buyTxnId),
        valueCents: v.valueCents,
        unrealizedCents: v.valueCents === null ? null : v.valueCents - lot.costCents,
      });
    }
    const cost = lots.reduce((n, l) => n + l.costCents, 0);
    const price = prices.get(primaryId) ?? null;
    if (value === null) unpricedCount += 1;
    holdings.push({
      key,
      securityId: listing.securityId,
      listingId: primaryId,
      symbol: listing.symbol,
      name: listing.name,
      isin: listing.isin,
      quoteCurrency: listing.quoteCurrency,
      vehicle: listing.vehicle,
      sleeve: listing.sleeve,
      ownership: (lots[0] as Lot).ownership,
      unitsE8: lots.reduce((n, l) => n + l.unitsE8, 0),
      costCents: cost,
      price,
      valueCents: value,
      unrealizedCents: value === null ? null : value - cost,
      unrealizedPct: value === null || cost <= 0 ? null : (value - cost) / cost,
      priceReturnPct: priceReturnPct(lotViews, listing.quoteCurrency),
      dayChangeCents: holdingDayChange(dayLots),
      priceEffectCents: priceEffect,
      fxEffectCents: fxEffect,
      firstBoughtAt: Math.min(...lots.map((l) => l.openedAt)),
      lots: lotViews,
    });
  }
  holdings.sort((a, b) => (b.valueCents ?? b.costCents) - (a.valueCents ?? a.costCents));

  const costCents = holdings.reduce((n, h) => n + h.costCents, 0);
  const valueCents =
    unpricedCount > 0 ? null : holdings.reduce((n, h) => n + (h.valueCents ?? 0), 0);
  const income = incomeTotals(txns);

  const flows: CashFlow[] = [];
  for (const t of txns) {
    if (t.type === "buy") flows.push({ at: t.executedAt, cents: -(t.grossCents + t.feesCents) });
    else if (t.type === "sell") flows.push({ at: t.executedAt, cents: t.grossCents - t.feesCents });
    else if (t.type === "dividend") {
      flows.push({ at: t.executedAt, cents: t.grossCents - t.withholdingCents - t.feesCents });
    } else if (t.type === "fee")
      flows.push({ at: t.executedAt, cents: -(t.grossCents + t.feesCents) });
    else if (t.type === "transfer_in" && t.linkedTransactionId === null) {
      flows.push({ at: t.executedAt, cents: -(t.grossCents + t.feesCents) });
    }
  }
  if (valueCents !== null && valueCents > 0) flows.push({ at: now, cents: valueCents });
  const rate = valueCents === null ? null : xirr(flows);
  const xirrState: XirrState =
    rate !== null
      ? "ok"
      : valueCents === null
        ? "needs_prices"
        : flowSpanDays(flows) < XIRR_MIN_DAYS
          ? "too_recent"
          : "unavailable";

  return {
    homeCurrency: home,
    holdings,
    totals: {
      costCents,
      valueCents,
      unrealizedCents: valueCents === null ? null : valueCents - costCents,
      realizedCents: realized.reduce((n, r) => n + r.realizedCents, 0),
      dividendsNetCents: income.dividendsNetCents,
      feesCents: income.feesCents,
      xirr: rate,
      xirrState,
    },
    problems,
    unpricedCount,
    dayChange: portfolioDayChange(holdings),
    staleFx: ctx.staleFx(),
    hasTransactions: ledger.rows.length > 0,
  };
}

function incomeTotals(txns: ReturnType<typeof toLedgerTxns>) {
  let dividendsNetCents = 0;
  let feesCents = 0;
  for (const t of txns) {
    if (t.type === "dividend") dividendsNetCents += t.grossCents - t.withholdingCents - t.feesCents;
    if (t.type === "fee") feesCents += t.grossCents + t.feesCents;
  }
  return { dividendsNetCents, feesCents };
}

function groupRealized(
  sells: readonly SellRow[],
  keyOf: (s: SellRow) => { key: string; label: string },
): RealizedGroup[] {
  const map = new Map<string, RealizedGroup>();
  for (const s of sells) {
    const { key, label } = keyOf(s);
    const g = map.get(key) ?? { key, label, realizedCents: 0, sells: 0 };
    g.realizedCents += s.realizedCents;
    g.sells += 1;
    map.set(key, g);
  }
  return [...map.values()];
}

export function summarizeSells(
  realized: readonly Realization[],
  listingOf: (securityId: number) => { symbol: string; name: string } | undefined,
): SellRow[] {
  const bySell = new Map<number, Realization[]>();
  for (const r of realized) {
    const list = bySell.get(r.sellTxnId) ?? [];
    list.push(r);
    bySell.set(r.sellTxnId, list);
  }
  const rows: SellRow[] = [];
  for (const [sellTxnId, pieces] of bySell) {
    const first = pieces[0] as Realization;
    const units = pieces.reduce((n, p) => n + p.unitsE8, 0);
    const weightedDays = pieces.reduce(
      (n, p) => n + ((p.closedAt - p.openedAt) / DAY_MS) * p.unitsE8,
      0,
    );
    const meta = listingOf(first.securityId);
    rows.push({
      sellTxnId,
      securityId: first.securityId,
      symbol: meta?.symbol ?? "",
      name: meta?.name ?? "",
      closedAt: first.closedAt,
      unitsE8: units,
      costCents: pieces.reduce((n, p) => n + p.costCents, 0),
      proceedsCents: pieces.reduce((n, p) => n + p.proceedsCents, 0),
      realizedCents: pieces.reduce((n, p) => n + p.realizedCents, 0),
      holdingDays: units > 0 ? Math.round(weightedDays / units) : 0,
    });
  }
  return rows.sort((a, b) => b.closedAt - a.closedAt);
}

export async function getHistory(userId: number): Promise<HistoryView> {
  const { home, ledger, txns } = await loadPortfolioContext(userId);
  const { realized } = buildLots(txns);
  const bySecurityMeta = new Map<number, { symbol: string; name: string }>();
  for (const l of ledger.listings.values()) {
    if (!bySecurityMeta.has(l.securityId))
      bySecurityMeta.set(l.securityId, { symbol: l.symbol, name: l.name });
  }
  const sells = summarizeSells(realized, (id) => bySecurityMeta.get(id));
  const dividends: DividendRow[] = txns
    .filter((t) => t.type === "dividend")
    .map((t) => {
      const listing = t.listingId === null ? undefined : ledger.listings.get(t.listingId);
      return {
        txnId: t.id,
        symbol: listing?.symbol ?? "",
        name: listing?.name ?? "",
        paidAt: t.executedAt,
        grossCents: t.grossCents,
        withholdingCents: t.withholdingCents,
        netCents: t.grossCents - t.withholdingCents - t.feesCents,
      };
    })
    .sort((a, b) => b.paidAt - a.paidAt);
  const income = incomeTotals(txns);
  const wins = sells.filter((s) => s.realizedCents > 0).length;
  const losses = sells.filter((s) => s.realizedCents < 0).length;
  // Months and years where the sale happened for the person, not in UTC: the
  // tax year is a local one.
  const tzOf = new Map(ledger.rows.map((r) => [r.id, r.tz]));
  const dayOf = (s: SellRow) => localDay(s.closedAt, tzOf.get(s.sellTxnId) ?? "UTC");
  return {
    homeCurrency: home,
    sells,
    bySecurity: groupRealized(sells, (s) => ({
      key: String(s.securityId),
      label: s.name || s.symbol,
    })).sort((a, b) => b.realizedCents - a.realizedCents),
    byMonth: groupRealized(sells, (s) => ({
      key: dayOf(s).slice(0, 7),
      label: dayOf(s).slice(0, 7),
    })).sort((a, b) => (a.key < b.key ? 1 : -1)),
    byYear: groupRealized(sells, (s) => ({
      key: dayOf(s).slice(0, 4),
      label: dayOf(s).slice(0, 4),
    })).sort((a, b) => (a.key < b.key ? 1 : -1)),
    dividends,
    totals: {
      realizedCents: sells.reduce((n, s) => n + s.realizedCents, 0),
      wins,
      losses,
      winRate: sells.length > 0 ? wins / sells.length : null,
      avgHoldingDays:
        sells.length > 0
          ? Math.round(sells.reduce((n, s) => n + s.holdingDays, 0) / sells.length)
          : null,
      dividendsNetCents: income.dividendsNetCents,
      feesCents: income.feesCents,
    },
  };
}

/** One ledger row for the transactions list. */
export interface TxnRow {
  id: number;
  type: TxnType;
  executedAt: number;
  /** The instant typed, when the fill moved to the next session's open. */
  requestedAt: number | null;
  tz: string;
  listingId: number | null;
  symbol: string | null;
  name: string | null;
  quoteCurrency: string | null;
  unitsE8: number;
  price: number | null;
  priceCurrency: string | null;
  priceSource: PriceSource | null;
  grossCents: number;
  feesCents: number;
  withholdingCents: number;
  currency: string;
  /**
   * `grossCents` and `feesCents` in the current home currency, as the
   * portfolio converts them; null when no exchange rate for that day exists,
   * so a total never mixes currencies.
   */
  homeGrossCents: number | null;
  homeFeesCents: number | null;
  brokerId: number | null;
  brokerName: string | null;
  ownership: Ownership;
  closeReason: CloseReason | null;
  linkedTransactionId: number | null;
  /** The recommendation the trade acted on; kept when the row is edited. */
  recommendationId: number | null;
  /** The alert the trade acted on; kept when the row is edited. */
  alertId: number | null;
  notes: string | null;
}

/** The whole ledger, newest first, for the transactions list and its edit dialogs. */
export async function listTransactions(userId: number): Promise<TxnRow[]> {
  const { ledger, convertStrict: convert } = await loadPortfolioContext(userId);
  const brokers = await brokerNames(userId);
  return ledger.rows
    .map((r) => {
      const listing = r.listingId === null ? undefined : ledger.listings.get(r.listingId);
      return {
        id: r.id,
        type: r.type,
        executedAt: r.executedAt.getTime(),
        requestedAt: r.requestedAt?.getTime() ?? null,
        tz: r.tz,
        listingId: r.listingId,
        symbol: listing?.symbol ?? null,
        name: listing?.name ?? null,
        quoteCurrency: listing?.quoteCurrency ?? null,
        unitsE8: r.unitsE8,
        price: r.price,
        priceCurrency: r.priceCurrency,
        priceSource: r.priceSource,
        grossCents: r.grossCents,
        feesCents: r.feesCents,
        withholdingCents: r.withholdingCents,
        currency: r.currency,
        homeGrossCents: convert(r.grossCents, r),
        homeFeesCents: convert(r.feesCents, r),
        brokerId: r.brokerId,
        brokerName: r.brokerId === null ? null : (brokers.get(r.brokerId) ?? null),
        ownership: r.ownership,
        closeReason: r.closeReason,
        linkedTransactionId: r.linkedTransactionId,
        recommendationId: r.recommendationId,
        alertId: r.alertId,
        notes: r.notes,
      };
    })
    .reverse();
}

/** Units the user holds of a listing's security right now (for the sell dialog). */
export async function heldUnits(
  userId: number,
  listingId: number,
  ownership: Ownership,
): Promise<number> {
  const { ledger, txns } = await loadPortfolioContext(userId);
  const securityId = ledger.listings.get(listingId)?.securityId;
  if (securityId === undefined) return 0;
  return buildLots(txns)
    .open.filter((l) => l.securityId === securityId && l.ownership === ownership)
    .reduce((n, l) => n + l.unitsE8, 0);
}

/** Brokers for the dialogs, active first. */
export async function listBrokers(userId: number) {
  return db
    .select()
    .from(investBrokers)
    .where(and(eq(investBrokers.userId, userId)))
    .orderBy(investBrokers.archivedAt, investBrokers.name);
}
