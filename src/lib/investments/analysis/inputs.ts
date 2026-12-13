import "server-only";

import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  type InvestSettingsRow,
  investBrokers,
  investListings,
  investPriceBars,
  investSecurities,
  investTransactions,
} from "@/db/schema";
import { getInvestorProfile } from "@/lib/opportunities/profile";
import type { InvestorProfile } from "@/lib/opportunities/profile-types";
import type { UniverseItem } from "../baseline";
import { type Cma, liveReturns, resolveCma } from "../cma";
import { addDays, localDay, quoteStands } from "../exchanges";
import { type FxTable, loadFxTable } from "../fx";
import { defaultSleeve } from "../instruments";
import { type MacroSnapshot, macroSnapshot } from "../macro/lines";
import { loadMacro } from "../macro/store";
import { loadSizingInputs, sizingSettingsOf } from "../money";
import { type CurrentHolding, DEFAULT_ORDER_RULES, type OrderRules } from "../orders";
import { getPortfolio, type HoldingView, type PortfolioView } from "../portfolio";
import { getInvestSettings, homeCurrencyOf } from "../settings";
import { computeSizing, type Sizing } from "../sizing";
import { buyability } from "../symbols";
import { profileToTier, type TierChoice } from "../tiers";
import type { Jurisdiction, MetadataSource, Sleeve } from "../types";

/**
 * Everything the analysis and the Recommendations tab start from, loaded
 * once: settings, profile and tier, the sizing, the holdings, the broker's
 * order rules and the instrument universe with today's unit prices in the
 * home currency.
 */

export interface UniverseListing extends UniverseItem {
  exchange: string;
  isin: string | null;
  tracks: string | null;
  newsQuery: string | null;
  metadataSource: MetadataSource;
  investable: boolean;
  /**
   * Latest price in the quote currency: the delayed quote, or the last good
   * close when that is newer (or the only price). Universe listings nobody
   * holds get daily bars but no quotes.
   */
  price: number | null;
  /** The day `price` is from: the quote's UTC day or the bar's exchange day. */
  priceDay: string | null;
  /** Home-currency units per quote-currency unit today; null without a rate. */
  fxToHome: number | null;
  /** One unit in home-currency cents; null without a price or a rate. */
  unitPriceCents: number | null;
}

export interface AnalysisInputs {
  userId: number;
  home: string;
  today: string;
  jurisdiction: Jurisdiction;
  settings: InvestSettingsRow | null;
  profile: InvestorProfile | null;
  tierChoice: TierChoice;
  sizing: Sizing;
  allowSells: boolean;
  cma: Cma;
  portfolio: PortfolioView;
  holdings: CurrentHolding[];
  holdingsValueCents: number;
  universe: UniverseListing[];
  orderRules: OrderRules;
  /** The broker those rules are from; null with none, or several and no buy yet. */
  brokerName: string | null;
  /** Latest macro values (rates, inflation, spreads); empty without data. */
  macro: MacroSnapshot;
  fx: FxTable;
}

/**
 * The latest good close per listing up to `today`, the same ones that value the
 * portfolio. SQLite takes the bare `close` from the max-day row.
 */
async function latestCloses(today: string): Promise<Map<number, { day: string; close: number }>> {
  const rows = await db
    .select({
      listingId: investPriceBars.listingId,
      day: sql<string>`max(${investPriceBars.day})`,
      close: investPriceBars.close,
    })
    .from(investPriceBars)
    .where(and(eq(investPriceBars.badBar, false), lte(investPriceBars.day, today)))
    .groupBy(investPriceBars.listingId);
  return new Map(rows.map((r) => [r.listingId, { day: r.day, close: r.close }]));
}

/**
 * The newer of the stored quote and the last close; the close once the quote's
 * day is over on the exchange. The same rule values the portfolio.
 */
export function currentPrice(
  quote: { price: number | null; at: Date | null },
  close: { day: string; close: number } | undefined,
  clock: { timezone: string; now: number },
): { price: number | null; day: string | null } {
  const quoteDay = quote.at ? localDay(quote.at.getTime(), clock.timezone) : null;
  const today = localDay(clock.now, clock.timezone);
  if (
    quote.price !== null &&
    (!close || (quoteDay !== null && quoteStands(quoteDay, close.day, today)))
  ) {
    return { price: quote.price, day: quoteDay };
  }
  if (close) return { price: close.close, day: close.day };
  return { price: quote.price, day: quoteDay };
}

export async function loadUniverse(
  home: string,
  heldListings: ReadonlySet<number>,
  today: string,
  now: number = Date.now(),
): Promise<{ universe: UniverseListing[]; fx: FxTable }> {
  const rows = await db
    .select({
      listingId: investListings.id,
      symbol: investListings.symbol,
      exchange: investListings.exchange,
      timezone: investListings.timezone,
      quoteCurrency: investListings.quoteCurrency,
      newsQuery: investListings.newsQuery,
      investable: investListings.investable,
      status: investListings.status,
      lastPrice: investListings.lastPrice,
      lastPriceAt: investListings.lastPriceAt,
      securityId: investSecurities.id,
      isin: investSecurities.isin,
      name: investSecurities.name,
      vehicle: investSecurities.vehicle,
      domicile: investSecurities.domicile,
      isUcits: investSecurities.isUcits,
      distribution: investSecurities.distribution,
      terBps: investSecurities.terBps,
      hedgedTo: investSecurities.hedgedTo,
      tracks: investSecurities.tracks,
      exposureKey: investSecurities.exposureKey,
      sleeve: investSecurities.sleeve,
      leveraged: investSecurities.leveraged,
      fundSizeMEur: investSecurities.fundSizeMEur,
      metadataSource: investSecurities.metadataSource,
      confirmedAt: investSecurities.confirmedAt,
    })
    .from(investListings)
    .innerJoin(investSecurities, eq(investListings.securityId, investSecurities.id));
  const closes = await latestCloses(today);
  const fx = await loadFxTable(
    new Set([home, ...rows.map((r) => r.quoteCurrency)]),
    addDays(today, -30),
  );
  const universe = rows.map((r): UniverseListing => {
    const rate =
      r.quoteCurrency === home ? 1 : (fx.rate(r.quoteCurrency, home, today)?.rate ?? null);
    const current = currentPrice(
      { price: r.lastPrice, at: r.lastPriceAt },
      closes.get(r.listingId),
      { timezone: r.timezone, now },
    );
    return {
      listingId: r.listingId,
      securityId: r.securityId,
      symbol: r.symbol,
      name: r.name,
      vehicle: r.vehicle,
      sleeve: r.sleeve,
      exposureKey: r.exposureKey,
      distribution: r.distribution,
      terBps: r.terBps,
      hedgedTo: r.hedgedTo,
      quoteCurrency: r.quoteCurrency,
      fundSizeMEur: r.fundSizeMEur,
      blocked: buyability({
        name: r.name,
        vehicle: r.vehicle,
        isUcits: r.isUcits,
        domicile: r.domicile,
        leveraged: r.leveraged,
        metadataSource: r.metadataSource,
        confirmedAt: r.confirmedAt,
        investable: r.investable,
        status: r.status,
        exchange: r.exchange,
        lastPrice: current.price,
      }),
      held: heldListings.has(r.listingId),
      exchange: r.exchange,
      isin: r.isin,
      tracks: r.tracks,
      newsQuery: r.newsQuery,
      metadataSource: r.metadataSource,
      investable: r.investable,
      price: current.price,
      priceDay: current.day,
      fxToHome: rate,
      unitPriceCents: current.price !== null && rate !== null ? current.price * rate * 100 : null,
    };
  });
  return { universe, fx };
}

function holdingSleeve(h: HoldingView): Sleeve {
  if (h.sleeve) return h.sleeve;
  if (h.vehicle === "fx_cash") return "cash";
  return defaultSleeve(h.vehicle) ?? "satellite";
}

/** Priced holdings as the order planner sees them. */
export function currentHoldings(portfolio: PortfolioView): CurrentHolding[] {
  return portfolio.holdings.flatMap((h) =>
    h.valueCents !== null && h.valueCents > 0
      ? [
          {
            securityId: h.securityId,
            listingId: h.listingId,
            sleeve: holdingSleeve(h),
            valueCents: h.valueCents,
            unitsE8: h.unitsE8,
          },
        ]
      : [],
  );
}

/** The rules of the only broker, or of the one used for the latest buy; whole units otherwise. */
async function brokerFor(
  userId: number,
): Promise<{ orderRules: OrderRules; brokerName: string | null }> {
  const brokers = await db
    .select()
    .from(investBrokers)
    .where(and(eq(investBrokers.userId, userId), isNull(investBrokers.archivedAt)));
  let broker = brokers.length === 1 ? brokers[0] : undefined;
  if (!broker && brokers.length > 1) {
    const [last] = await db
      .select({ brokerId: investTransactions.brokerId })
      .from(investTransactions)
      .where(and(eq(investTransactions.userId, userId), eq(investTransactions.type, "buy")))
      .orderBy(desc(investTransactions.executedAt))
      .limit(1);
    broker = brokers.find((b) => b.id === last?.brokerId);
  }
  return broker
    ? {
        orderRules: { fractional: broker.fractional, minOrderCents: broker.minOrderCents },
        brokerName: broker.name,
      }
    : { orderRules: DEFAULT_ORDER_RULES, brokerName: null };
}

/** Days of macro history read: the year the snapshot's ranges cover, and a margin. */
const MACRO_DAYS = 400;

export async function loadAnalysisInputs(
  userId: number,
  now: number = Date.now(),
  preloaded: { portfolio?: PortfolioView } = {},
): Promise<AnalysisInputs> {
  const today = new Date(now).toISOString().slice(0, 10);
  const [home, settings, profile, portfolio, broker, macroPoints] = await Promise.all([
    homeCurrencyOf(userId),
    getInvestSettings(userId),
    getInvestorProfile(userId),
    preloaded.portfolio ?? getPortfolio(userId, undefined, now),
    brokerFor(userId),
    loadMacro(addDays(today, -MACRO_DAYS)),
  ]);
  const sizing = computeSizing(
    await loadSizingInputs(userId, home, profile, sizingSettingsOf(settings, home)),
  );
  const heldListings = new Set(portfolio.holdings.map((h) => h.listingId));
  const { universe, fx } = await loadUniverse(home, heldListings, today, now);
  const holdings = currentHoldings(portfolio);
  const macro = macroSnapshot(macroPoints, today);
  return {
    userId,
    home,
    today,
    jurisdiction: settings?.jurisdiction ?? "ES",
    settings,
    profile,
    tierChoice: profileToTier(profile, settings?.preferredTier ?? null),
    sizing,
    allowSells: settings?.allowSells ?? false,
    cma: resolveCma(settings?.cmaJson, settings?.inflationBps, liveReturns(macro, home)),
    portfolio,
    holdings,
    holdingsValueCents: holdings.reduce((s, h) => s + h.valueCents, 0),
    universe,
    ...broker,
    macro,
    fx,
  };
}
