import "server-only";

import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db/client";
import { investJournal, investListings, investPriceBars, users } from "@/db/schema";
import { getInvestorProfile } from "@/lib/opportunities/profile";
import { type SeriesPoint, splitFactor } from "../adjust";
import { currentPlanRows } from "../analysis/current";
import { type StatValue, statValues } from "../analysis/stat-keys";
import { type BaseRate, baseRate } from "../base-rates";
import { zonedToUtc } from "../exchanges";
import { fxRate } from "../fx";
import { defaultSleeve } from "../instruments";
import { type LedgerListing, loadLedger, toLedgerTxns } from "../ledger";
import { heldUnitsAt, type LedgerTxn } from "../lots";
import { getCorporateActions, type ListingActions } from "../market-store";
import { type Headline, recentHeadlines } from "../news";
import { getPortfolio, type HoldingView, type PortfolioView } from "../portfolio";
import { lastClosedWeekday } from "../refresh";
import { loadHomeSeries } from "../series";
import { getInvestSettings } from "../settings";
import { monthsBefore, seriesStats } from "../stats";
import { profileToTier, TIER_SPECS } from "../tiers";
import { returnSince } from "../track-record";
import { BPS, type Sleeve, type Tier } from "../types";
import { type MarketPulse, VIX_SYMBOL } from "./market";
import {
  evaluateHolding,
  type HoldingEvaluation,
  type HoldingSignals,
  type Trigger,
} from "./triggers";

/**
 * Everything a review looks at, loaded in one go: the holdings with their
 * series, stats, triggers and base rates, the active plan's sleeve weights
 * (for drift) and the dividends waiting to be recorded. Reads the local
 * database only; refreshing prices is the caller's job.
 */

/** Headlines older than this can't be part of a news signal. */
const HEADLINE_DAYS = 4;
const MAX_HEADLINES = 60;
/** Ex-dates this recent are worth a reminder. */
const DIVIDEND_WINDOW_DAYS = 45;
/** A price older than this is stale: a few days with a feed, a month when typed by hand. */
const STALE_DAYS = { provider: 7, manual: 31 } as const;
const DAY_MS = 86_400_000;

export interface HeldSignal {
  holding: HoldingView;
  sleeve: Sleeve;
  signals: HoldingSignals;
  evaluation: HoldingEvaluation;
  stats: StatValue[];
  /** Base rates of the exit and context triggers that fired. */
  baseRates: BaseRate[];
  /** Company headlines about the holding (stocks only). */
  headlines: Headline[];
}

export interface DividendDue {
  listingId: number;
  securityId: number;
  exDate: string;
  amountPerUnit: number;
  currency: string;
  /** Units held on the ex-date, in that day's basis. */
  unitsE8: number;
  grossCents: number | null;
}

export interface ReviewSnapshot {
  userId: number;
  now: number;
  home: string;
  tier: Tier;
  language: "en" | "es";
  autoReview: boolean;
  portfolio: PortfolioView;
  held: HeldSignal[];
  /** The chosen tier's current plan by sleeve (bps); null without a saved plan. */
  plan: Partial<Record<Sleeve, number>> | null;
  /** Invested value by sleeve, home cents. */
  bySleeve: Partial<Record<Sleeve, number>>;
  dividends: DividendDue[];
  /** VIX and the benchmark's month, for the market-event check. */
  market: MarketPulse;
  /** When a market event was last journaled for the user. */
  lastMarketEventAt: number | null;
}

/**
 * The latest VIX close, or its last quote. Null when neither is recent: an old
 * spike says nothing about the market now. The last closed weekday counts, and
 * the one before it, since the last one can be a holiday.
 */
async function latestVix(today: string): Promise<number | null> {
  const since = lastClosedWeekday(lastClosedWeekday(today));
  const [listing] = await db
    .select({
      id: investListings.id,
      lastPrice: investListings.lastPrice,
      lastPriceAt: investListings.lastPriceAt,
    })
    .from(investListings)
    .where(eq(investListings.symbol, VIX_SYMBOL));
  if (!listing) return null;
  const [bar] = await db
    .select({ close: investPriceBars.close })
    .from(investPriceBars)
    .where(
      and(
        eq(investPriceBars.listingId, listing.id),
        eq(investPriceBars.badBar, false),
        gte(investPriceBars.day, since),
      ),
    )
    .orderBy(desc(investPriceBars.day))
    .limit(1);
  if (bar) return bar.close;
  const quoted = listing.lastPriceAt && dayOf(listing.lastPriceAt.getTime()) >= since;
  return quoted ? listing.lastPrice : null;
}

async function lastMarketEvent(userId: number): Promise<number | null> {
  const [row] = await db
    .select({ at: investJournal.createdAt })
    .from(investJournal)
    .where(and(eq(investJournal.userId, userId), eq(investJournal.type, "market_event")))
    .orderBy(desc(investJournal.createdAt))
    .limit(1);
  return row?.at?.getTime() ?? null;
}

/** The holding's sleeve: its own, or its vehicle's default. */
export function sleeveOf(h: Pick<HoldingView, "sleeve" | "vehicle">): Sleeve {
  if (h.sleeve) return h.sleeve;
  if (h.vehicle === "fx_cash") return "cash";
  return defaultSleeve(h.vehicle) ?? "satellite";
}

/** The tier's cap for one holding, in bps: stocks and thematic funds in the satellite only. */
export function capFor(tier: Tier, sleeve: Sleeve, vehicle: HoldingView["vehicle"]): number | null {
  if (sleeve !== "satellite") return null;
  const caps = TIER_SPECS[tier].caps;
  return vehicle === "stock" ? caps.stock : caps.thematic;
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Ex-dates in the window for what the user holds, with no dividend recorded since. */
export function dividendsDue(input: {
  holdings: readonly HoldingView[];
  txns: readonly LedgerTxn[];
  listings: ReadonlyMap<number, LedgerListing>;
  actions: ReadonlyMap<number, ListingActions>;
  now: number;
}): Omit<DividendDue, "grossCents">[] {
  const today = dayOf(input.now);
  const from = dayOf(input.now - DIVIDEND_WINDOW_DAYS * DAY_MS);
  const out: Omit<DividendDue, "grossCents">[] = [];
  for (const h of input.holdings) {
    const actions = input.actions.get(h.listingId);
    const listing = input.listings.get(h.listingId);
    if (!actions || !listing) continue;
    for (const d of actions.dividends) {
      if (d.exDate < from || d.exDate > today) continue;
      const exStart = zonedToUtc(d.exDate, "00:00", listing.timezone);
      const recorded = input.txns.some(
        (t) => t.type === "dividend" && t.securityId === h.securityId && t.executedAt >= exStart,
      );
      if (recorded) continue;
      const todayBasis =
        heldUnitsAt(input.txns, exStart - 1).get(`${h.securityId}:${h.ownership}`) ?? 0;
      const units = Math.round(todayBasis / splitFactor(actions.splits, d.exDate));
      if (units <= 0) continue;
      out.push({
        listingId: h.listingId,
        securityId: h.securityId,
        exDate: d.exDate,
        amountPerUnit: d.amountPerUnit,
        currency: d.currency ?? listing.quoteCurrency,
        unitsE8: units,
      });
    }
  }
  return out;
}

async function languageOf(userId: number): Promise<"en" | "es"> {
  const [row] = await db
    .select({ language: users.language })
    .from(users)
    .where(eq(users.id, userId));
  return row?.language === "en" ? "en" : "es";
}

function basesFor(triggers: readonly Trigger[], price: SeriesPoint[], total: SeriesPoint[]) {
  return triggers.flatMap((t) => {
    const rate = baseRate(t, price, total);
    return rate ? [rate] : [];
  });
}

export async function loadReviewSnapshot(
  userId: number,
  opts: { now: number; manual: boolean },
): Promise<ReviewSnapshot> {
  const { now } = opts;
  const today = dayOf(now);
  const [portfolio, settings, profile, language, plans, ledger] = await Promise.all([
    getPortfolio(userId, undefined, now),
    getInvestSettings(userId),
    getInvestorProfile(userId),
    languageOf(userId),
    currentPlanRows(userId),
    loadLedger(userId),
  ]);
  const home = portfolio.homeCurrency;
  const tier = profileToTier(profile, settings?.preferredTier ?? null).tier;
  const holdings = portfolio.holdings;
  const series = await loadHomeSeries(
    holdings.map((h) => ({ id: h.listingId, currency: h.quoteCurrency })),
    home,
    { years: 5, today },
  );
  const stockIds = holdings.filter((h) => h.vehicle === "stock").map((h) => h.securityId);
  const headlines =
    stockIds.length > 0
      ? await recentHeadlines({
          feedIds: [],
          securityIds: stockIds,
          sinceMs: now - HEADLINE_DAYS * DAY_MS,
          limit: MAX_HEADLINES,
        })
      : [];

  const investedCents = holdings.reduce((n, h) => n + (h.valueCents ?? 0), 0);
  const bySleeve: Partial<Record<Sleeve, number>> = {};
  const held: HeldSignal[] = [];
  for (const h of holdings) {
    const sleeve = sleeveOf(h);
    if (h.valueCents !== null) bySleeve[sleeve] = (bySleeve[sleeve] ?? 0) + h.valueCents;
    const s = series.get(h.listingId) ?? { price: [], total: [] };
    const own = headlines.filter((n) => n.securityId === h.securityId);
    const signals: HoldingSignals = {
      securityId: h.securityId,
      listingId: h.listingId,
      sleeve,
      vehicle: h.vehicle,
      tier,
      unrealizedPct: h.unrealizedPct,
      firstBoughtAt: h.firstBoughtAt,
      weightBps:
        h.valueCents !== null && investedCents > 0
          ? Math.round((h.valueCents / investedCents) * BPS)
          : null,
      capBps: capFor(tier, sleeve, h.vehicle),
      price: s.price,
      total: s.total,
      headlines: own.map((n) => ({ id: n.id, title: n.title, publishedAt: n.publishedAt })),
      lastPriceDay: h.price?.at ? dayOf(h.price.at) : null,
    };
    const evaluation = evaluateHolding(signals, {
      now,
      staleAfterDays: opts.manual ? STALE_DAYS.manual : STALE_DAYS.provider,
    });
    held.push({
      holding: h,
      sleeve,
      signals,
      evaluation,
      stats: statValues(seriesStats(s.total, s.price), { terBps: null }),
      baseRates: basesFor([...evaluation.exit, ...evaluation.context], s.price, s.total),
      headlines: own,
    });
  }

  const planRows = (plans.get(tier) ?? []).filter((r) => r.status !== "dismissed");
  let plan: Partial<Record<Sleeve, number>> | null = null;
  if (planRows.length > 0) {
    plan = {};
    for (const r of planRows) plan[r.sleeve] = (plan[r.sleeve] ?? 0) + r.weightBps;
  }

  // The benchmark: the plan's core-equity anchor (its largest core-equity fund; tilts are
  // always smaller), else the core-equity holdings, largest first. One without a month of
  // history gives way to the next, so a new anchor doesn't hide a falling market.
  const benchRow = planRows
    .filter((r) => r.sleeve === "core_equity")
    .sort((a, b) => b.weightBps - a.weightBps)[0];
  const benches = [
    ...(benchRow ? [benchRow] : []),
    ...held
      .filter((h) => h.sleeve === "core_equity")
      .map((h) => h.holding)
      .sort((a, b) => (b.valueCents ?? 0) - (a.valueCents ?? 0)),
  ].map((b) => ({ id: b.listingId, symbol: b.symbol, currency: b.quoteCurrency }));
  let bench = benches[0] ?? null;
  let benchM1: number | null = null;
  for (const b of benches) {
    const total =
      series.get(b.id)?.total ??
      (await loadHomeSeries([b], home, { years: 0.25, today })).get(b.id)?.total ??
      [];
    benchM1 = returnSince(total, monthsBefore(today, 1));
    if (benchM1 !== null) {
      bench = b;
      break;
    }
  }
  const market: MarketPulse = {
    vix: await latestVix(today),
    benchSymbol: bench?.symbol ?? null,
    benchM1,
  };

  const actions = await getCorporateActions(holdings.map((h) => h.listingId));
  const due = dividendsDue({
    holdings,
    txns: toLedgerTxns(ledger),
    listings: ledger.listings,
    actions,
    now,
  });
  const dividends: DividendDue[] = [];
  for (const d of due) {
    const gross = (d.unitsE8 / 100_000_000) * d.amountPerUnit;
    let grossCents: number | null = Math.round(gross * 100);
    if (d.currency !== home) {
      const rate = await fxRate(d.currency, home, d.exDate);
      grossCents = rate ? Math.round(gross * rate.rate * 100) : null;
    }
    dividends.push({ ...d, grossCents });
  }

  return {
    userId,
    now,
    home,
    tier,
    language,
    autoReview: settings?.autoReview ?? true,
    portfolio,
    held,
    plan,
    bySleeve,
    dividends,
    market,
    lastMarketEventAt: await lastMarketEvent(userId),
  };
}
