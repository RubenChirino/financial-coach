import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { investListings, investSecurities } from "@/db/schema";
import { exchangeInfo } from "./exchanges";
import { splitSymbol } from "./symbols";
import type { Distribution, Sleeve, Vehicle } from "./types";

/**
 * Curated seed universe. Metadata is hand-checked; a field is null when not
 * certain (an ETF without a confirmed ISIN and UCITS status is never
 * recommended). Listings the provider rejects are marked invalid at runtime.
 *
 * Data proxies (indices, US-domiciled ETFs) have `investable: false`: EU
 * retail investors can't buy US-domiciled ETFs (no PRIIPs KID), so they only
 * lend long price histories to stats and base rates.
 */

export interface SeedListing {
  symbol: string;
  quoteCurrency: string;
  priceScale?: number;
  investable?: boolean;
  /** Overrides the exchange's timezone (indices). */
  timezone?: string;
  newsQuery?: string;
}

export interface SeedSecurity {
  isin: string | null;
  name: string;
  vehicle: Vehicle;
  domicile: string | null;
  isUcits: boolean | null;
  distribution: Distribution | null;
  terBps: number | null;
  hedgedTo?: string;
  tracks: string | null;
  exposureKey: string;
  sleeve: Sleeve | null;
  listings: SeedListing[];
}

type EtfSeed = Omit<SeedSecurity, "vehicle" | "domicile" | "isUcits"> & { domicile?: string };

const ucitsEtf = (s: EtfSeed): SeedSecurity => ({
  ...s,
  vehicle: "etf",
  domicile: s.domicile ?? "IE",
  isUcits: true,
});

const stock = (
  isin: string,
  name: string,
  domicile: string,
  symbol: string,
  quoteCurrency: string,
  newsQuery: string,
): SeedSecurity => ({
  isin,
  name,
  vehicle: "stock",
  domicile,
  isUcits: null,
  distribution: null,
  terBps: null,
  tracks: null,
  exposureKey: "single_stock",
  sleeve: "satellite",
  listings: [{ symbol, quoteCurrency, newsQuery }],
});

const spotMetal = (
  name: string,
  tracks: string,
  exposureKey: string,
  symbol: string,
  newsQuery: string,
): SeedSecurity => ({
  isin: null,
  name,
  vehicle: "commodity",
  domicile: null,
  isUcits: null,
  distribution: null,
  terBps: null,
  tracks,
  exposureKey,
  sleeve: "real_assets",
  listings: [{ symbol, quoteCurrency: "USD", newsQuery }],
});

const proxy = (
  isin: string | null,
  name: string,
  vehicle: Vehicle,
  exposureKey: string,
  symbol: string,
  quoteCurrency: string,
  timezone?: string,
): SeedSecurity => ({
  isin,
  name,
  vehicle,
  domicile: vehicle === "etf" ? "US" : null,
  isUcits: vehicle === "etf" ? false : null,
  distribution: null,
  terBps: null,
  tracks: null,
  exposureKey,
  sleeve: null,
  listings: [{ symbol, quoteCurrency, investable: false, timezone }],
});

export const SEED_SECURITIES: readonly SeedSecurity[] = [
  // ── Core equity ──────────────────────────────────────────────────────────
  ucitsEtf({
    isin: "IE00BK5BQT80",
    name: "Vanguard FTSE All-World UCITS ETF (Acc)",
    distribution: "acc",
    terBps: null,
    tracks: "FTSE All-World",
    exposureKey: "eq_global",
    sleeve: "core_equity",
    listings: [
      { symbol: "VWCE.XETRA", quoteCurrency: "EUR", newsQuery: "Vanguard FTSE All-World" },
    ],
  }),
  ucitsEtf({
    isin: "IE00B3RBWM25",
    name: "Vanguard FTSE All-World UCITS ETF (Dist)",
    distribution: "dist",
    terBps: null,
    tracks: "FTSE All-World",
    exposureKey: "eq_global",
    sleeve: "core_equity",
    listings: [{ symbol: "VWRL.AS", quoteCurrency: "EUR", newsQuery: "Vanguard FTSE All-World" }],
  }),
  ucitsEtf({
    isin: "IE00B3YLTY66",
    name: "SPDR MSCI ACWI IMI UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 17,
    tracks: "MSCI ACWI IMI",
    exposureKey: "eq_global",
    sleeve: "core_equity",
    listings: [{ symbol: "SPYI.XETRA", quoteCurrency: "EUR", newsQuery: "MSCI ACWI IMI" }],
  }),
  ucitsEtf({
    isin: "IE00B6R52259",
    name: "iShares MSCI ACWI UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 20,
    tracks: "MSCI ACWI",
    exposureKey: "eq_global",
    sleeve: "core_equity",
    listings: [{ symbol: "IUSQ.XETRA", quoteCurrency: "EUR", newsQuery: "MSCI ACWI" }],
  }),
  ucitsEtf({
    isin: "IE00B4L5Y983",
    name: "iShares Core MSCI World UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 20,
    tracks: "MSCI World",
    exposureKey: "eq_developed",
    sleeve: "core_equity",
    listings: [
      { symbol: "EUNL.XETRA", quoteCurrency: "EUR", newsQuery: "iShares Core MSCI World" },
      { symbol: "IWDA.AS", quoteCurrency: "EUR", newsQuery: "iShares Core MSCI World" },
    ],
  }),
  ucitsEtf({
    isin: "IE00B5BMR087",
    name: "iShares Core S&P 500 UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 7,
    tracks: "S&P 500",
    exposureKey: "eq_us",
    sleeve: "core_equity",
    listings: [{ symbol: "SXR8.XETRA", quoteCurrency: "EUR", newsQuery: "S&P 500" }],
  }),
  ucitsEtf({
    isin: "IE00B3XXRP09",
    name: "Vanguard S&P 500 UCITS ETF (Dist)",
    distribution: "dist",
    terBps: 7,
    tracks: "S&P 500",
    exposureKey: "eq_us",
    sleeve: "core_equity",
    listings: [{ symbol: "VUSA.AS", quoteCurrency: "EUR", newsQuery: "S&P 500" }],
  }),
  ucitsEtf({
    isin: "IE00BKM4GZ66",
    name: "iShares Core MSCI EM IMI UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 18,
    tracks: "MSCI Emerging Markets IMI",
    exposureKey: "eq_em",
    sleeve: "core_equity",
    listings: [
      { symbol: "IS3N.XETRA", quoteCurrency: "EUR", newsQuery: "emerging markets stocks" },
    ],
  }),
  ucitsEtf({
    isin: "IE00B53L3W79",
    name: "iShares Core EURO STOXX 50 UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 10,
    tracks: "EURO STOXX 50",
    exposureKey: "eq_eurozone",
    sleeve: "core_equity",
    listings: [{ symbol: "SXRT.XETRA", quoteCurrency: "EUR", newsQuery: "Euro Stoxx 50" }],
  }),
  ucitsEtf({
    isin: "IE00B53QG562",
    name: "iShares Core MSCI EMU UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 12,
    tracks: "MSCI EMU",
    exposureKey: "eq_eurozone",
    sleeve: "core_equity",
    listings: [{ symbol: "SXR7.XETRA", quoteCurrency: "EUR", newsQuery: "eurozone stocks" }],
  }),
  ucitsEtf({
    isin: "IE00B1YZSC51",
    name: "iShares Core MSCI Europe UCITS ETF (Dist)",
    distribution: "dist",
    terBps: 12,
    tracks: "MSCI Europe",
    exposureKey: "eq_europe",
    sleeve: "core_equity",
    listings: [{ symbol: "EUNK.XETRA", quoteCurrency: "EUR", newsQuery: "European stocks" }],
  }),

  // ── Core equity tilts (bounded, `TierSpec.tilts`) ────────────────────────
  // ISIN, UCITS status, domicile, share class and Xetra line from justETF
  // (2026-12-12); TER is left unknown until checked against the KID.
  ucitsEtf({
    isin: "IE00B8FHGS14",
    name: "iShares Edge MSCI World Minimum Volatility UCITS ETF USD (Acc)",
    distribution: "acc",
    terBps: null,
    tracks: "MSCI World Minimum Volatility",
    exposureKey: "eq_world_minvol",
    sleeve: "core_equity",
    listings: [
      { symbol: "IQQ0.XETRA", quoteCurrency: "EUR", newsQuery: "minimum volatility stocks" },
    ],
  }),
  ucitsEtf({
    isin: "IE00BP3QZ601",
    name: "iShares Edge MSCI World Quality Factor UCITS ETF USD (Acc)",
    distribution: "acc",
    terBps: null,
    tracks: "MSCI World Sector Neutral Quality",
    exposureKey: "eq_world_quality",
    sleeve: "core_equity",
    listings: [{ symbol: "IS3Q.XETRA", quoteCurrency: "EUR", newsQuery: "quality stocks" }],
  }),
  ucitsEtf({
    isin: "IE00BP3QZB59",
    name: "iShares Edge MSCI World Value Factor UCITS ETF USD (Acc)",
    distribution: "acc",
    terBps: null,
    tracks: "MSCI World Enhanced Value",
    exposureKey: "eq_world_value",
    sleeve: "core_equity",
    listings: [{ symbol: "IS3S.XETRA", quoteCurrency: "EUR", newsQuery: "value stocks" }],
  }),
  ucitsEtf({
    isin: "IE00BF4RFH31",
    name: "iShares MSCI World Small Cap UCITS ETF USD (Acc)",
    distribution: "acc",
    terBps: null,
    tracks: "MSCI World Small Cap",
    exposureKey: "eq_world_small",
    sleeve: "core_equity",
    listings: [{ symbol: "IUSN.XETRA", quoteCurrency: "EUR", newsQuery: "small cap stocks" }],
  }),
  ucitsEtf({
    isin: "IE00B4L5YX21",
    name: "iShares Core MSCI Japan IMI UCITS ETF USD (Acc)",
    distribution: "acc",
    terBps: null,
    tracks: "MSCI Japan IMI",
    exposureKey: "eq_japan",
    sleeve: "core_equity",
    listings: [{ symbol: "EUNN.XETRA", quoteCurrency: "EUR", newsQuery: "Japan stocks" }],
  }),

  // ── Satellite: thematic ETFs ─────────────────────────────────────────────
  ucitsEtf({
    isin: "IE00B53SZB19",
    name: "iShares NASDAQ 100 UCITS ETF (Acc)",
    distribution: "acc",
    terBps: null,
    tracks: "NASDAQ 100",
    exposureKey: "eq_us_tech",
    sleeve: "satellite",
    listings: [{ symbol: "SXRV.XETRA", quoteCurrency: "EUR", newsQuery: "Nasdaq 100" }],
  }),
  ucitsEtf({
    isin: "IE00B3WJKG14",
    name: "iShares S&P 500 Information Technology Sector UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 15,
    tracks: "S&P 500 Information Technology",
    exposureKey: "eq_us_tech",
    sleeve: "satellite",
    listings: [{ symbol: "QDVE.XETRA", quoteCurrency: "EUR", newsQuery: "US technology stocks" }],
  }),
  ucitsEtf({
    isin: "IE00BM67HT60",
    name: "Xtrackers MSCI World Information Technology UCITS ETF 1C",
    distribution: "acc",
    terBps: 25,
    tracks: "MSCI World Information Technology",
    exposureKey: "eq_global_tech",
    sleeve: "satellite",
    listings: [{ symbol: "XDWT.XETRA", quoteCurrency: "EUR", newsQuery: "technology stocks" }],
  }),
  ucitsEtf({
    isin: "IE00BMC38736",
    name: "VanEck Semiconductor UCITS ETF",
    distribution: "acc",
    terBps: 35,
    tracks: "MVIS US Listed Semiconductor 10% Capped",
    exposureKey: "eq_semis",
    sleeve: "satellite",
    listings: [{ symbol: "VVSM.XETRA", quoteCurrency: "EUR", newsQuery: "semiconductor stocks" }],
  }),
  ucitsEtf({
    isin: "IE00BYZK4552",
    name: "iShares Automation & Robotics UCITS ETF",
    distribution: "acc",
    terBps: 40,
    tracks: "iSTOXX FactSet Automation & Robotics",
    exposureKey: "eq_robotics",
    sleeve: "satellite",
    listings: [
      { symbol: "2B76.XETRA", quoteCurrency: "EUR", newsQuery: "robotics automation stocks" },
    ],
  }),
  ucitsEtf({
    isin: "IE00B1XNHC34",
    name: "iShares Global Clean Energy UCITS ETF (Dist)",
    distribution: "dist",
    terBps: 65,
    tracks: "S&P Global Clean Energy",
    exposureKey: "eq_clean_energy",
    sleeve: "satellite",
    listings: [{ symbol: "IQQH.XETRA", quoteCurrency: "EUR", newsQuery: "clean energy stocks" }],
  }),

  // ── Fixed income and money market ────────────────────────────────────────
  ucitsEtf({
    isin: "IE00B4WXJJ64",
    name: "iShares Core € Govt Bond UCITS ETF (Dist)",
    distribution: "dist",
    terBps: null,
    tracks: "Bloomberg Euro Treasury",
    exposureKey: "bond_eur_gov",
    sleeve: "fixed_income",
    listings: [{ symbol: "EUNH.XETRA", quoteCurrency: "EUR", newsQuery: "euro government bonds" }],
  }),
  ucitsEtf({
    isin: "IE00B3F81R35",
    name: "iShares Core € Corp Bond UCITS ETF (Dist)",
    distribution: "dist",
    terBps: null,
    tracks: "Bloomberg Euro Corporate",
    exposureKey: "bond_eur_corp",
    sleeve: "fixed_income",
    listings: [{ symbol: "EUN5.XETRA", quoteCurrency: "EUR", newsQuery: "euro corporate bonds" }],
  }),
  ucitsEtf({
    // From justETF (2026-12-12), like the tilts above; TER left unknown.
    isin: "LU0290356871",
    domicile: "LU",
    name: "Xtrackers Eurozone Government Bond 1-3 UCITS ETF 1C",
    distribution: "acc",
    terBps: null,
    tracks: "iBoxx EUR Eurozone 1-3",
    exposureKey: "bond_eur_gov_short",
    sleeve: "fixed_income",
    listings: [
      { symbol: "DBXP.XETRA", quoteCurrency: "EUR", newsQuery: "short-term euro government bonds" },
    ],
  }),
  ucitsEtf({
    isin: "IE00BDBRDM35",
    name: "iShares Core Global Aggregate Bond UCITS ETF EUR Hedged (Acc)",
    distribution: "acc",
    terBps: 10,
    hedgedTo: "EUR",
    tracks: "Bloomberg Global Aggregate (EUR hedged)",
    exposureKey: "bond_global_agg_eur_h",
    sleeve: "fixed_income",
    listings: [{ symbol: "EUNA.XETRA", quoteCurrency: "EUR", newsQuery: "global bonds" }],
  }),
  ucitsEtf({
    isin: "IE00BG47KH54",
    name: "Vanguard Global Aggregate Bond UCITS ETF EUR Hedged (Acc)",
    distribution: "acc",
    terBps: 10,
    hedgedTo: "EUR",
    tracks: "Bloomberg Global Aggregate Float Adjusted (EUR hedged)",
    exposureKey: "bond_global_agg_eur_h",
    sleeve: "fixed_income",
    listings: [{ symbol: "VAGF.XETRA", quoteCurrency: "EUR", newsQuery: "global bonds" }],
  }),
  ucitsEtf({
    isin: "IE00B0M62X26",
    name: "iShares € Inflation Linked Govt Bond UCITS ETF (Acc)",
    distribution: "acc",
    terBps: 9,
    tracks: "Bloomberg Euro Government Inflation Linked",
    exposureKey: "bond_eur_infl",
    sleeve: "fixed_income",
    listings: [{ symbol: "IBCI.XETRA", quoteCurrency: "EUR", newsQuery: "euro inflation bonds" }],
  }),
  ucitsEtf({
    isin: "LU0290358497",
    domicile: "LU",
    name: "Xtrackers II EUR Overnight Rate Swap UCITS ETF 1C",
    distribution: "acc",
    terBps: 10,
    tracks: "€STR (euro short-term rate)",
    exposureKey: "mm_eur",
    sleeve: "fixed_income",
    listings: [{ symbol: "XEON.XETRA", quoteCurrency: "EUR", newsQuery: "ECB interest rates" }],
  }),

  // ── Real assets: physically backed gold ETCs (notes, never UCITS) ────────
  {
    isin: "DE000A0S9GB0",
    name: "Xetra-Gold",
    vehicle: "etc",
    domicile: "DE",
    isUcits: false,
    distribution: null,
    terBps: null,
    tracks: "Gold (physically backed)",
    exposureKey: "gold",
    sleeve: "real_assets",
    listings: [{ symbol: "4GLD.XETRA", quoteCurrency: "EUR", newsQuery: "gold price" }],
  },
  {
    isin: "DE000EWG2LD7",
    name: "EUWAX Gold II",
    vehicle: "etc",
    domicile: "DE",
    isUcits: false,
    distribution: null,
    terBps: null,
    tracks: "Gold (physically backed)",
    exposureKey: "gold",
    sleeve: "real_assets",
    listings: [{ symbol: "EWG2.XETRA", quoteCurrency: "EUR", newsQuery: "gold price" }],
  },
  {
    isin: "IE00B4ND3602",
    name: "iShares Physical Gold ETC",
    vehicle: "etc",
    domicile: "IE",
    isUcits: false,
    distribution: null,
    terBps: 12,
    tracks: "Gold (physically backed)",
    exposureKey: "gold",
    sleeve: "real_assets",
    listings: [{ symbol: "PPFB.XETRA", quoteCurrency: "EUR", newsQuery: "gold price" }],
  },
  {
    isin: "IE00B579F325",
    name: "Invesco Physical Gold ETC",
    vehicle: "etc",
    domicile: "IE",
    isUcits: false,
    distribution: null,
    terBps: 12,
    tracks: "Gold (physically backed)",
    exposureKey: "gold",
    sleeve: "real_assets",
    listings: [{ symbol: "8PSG.XETRA", quoteCurrency: "EUR", newsQuery: "gold price" }],
  },

  // ── Real assets: metals held directly (Revolut's XAU, XAG, XPT, XPD) ─────
  // Spot, in dollars per troy ounce. Recordable so a holding is valued at the
  // metal's price instead of a lookalike ticker (XAU.TO is a gold company);
  // never recommended (see `buyability`).
  spotMetal("Gold (spot, troy ounce)", "Gold spot", "gold", "XAUUSD.FOREX", "gold price"),
  spotMetal("Silver (spot, troy ounce)", "Silver spot", "silver", "XAGUSD.FOREX", "silver price"),
  spotMetal(
    "Platinum (spot, troy ounce)",
    "Platinum spot",
    "platinum",
    "XPTUSD.FOREX",
    "platinum price",
  ),
  spotMetal(
    "Palladium (spot, troy ounce)",
    "Palladium spot",
    "palladium",
    "XPDUSD.FOREX",
    "palladium price",
  ),

  // ── Satellite: single stocks ─────────────────────────────────────────────
  stock("NL0010273215", "ASML Holding", "NL", "ASML.AS", "EUR", "ASML"),
  stock("DE0007164600", "SAP", "DE", "SAP.XETRA", "EUR", "SAP SE"),
  stock("FR0000121014", "LVMH", "FR", "MC.PA", "EUR", "LVMH"),
  stock("DE0007236101", "Siemens", "DE", "SIE.XETRA", "EUR", "Siemens AG"),
  stock("DE0008404005", "Allianz", "DE", "ALV.XETRA", "EUR", "Allianz"),
  stock("NL0000235190", "Airbus", "NL", "AIR.PA", "EUR", "Airbus"),
  stock("FR0000120321", "L'Oréal", "FR", "OR.PA", "EUR", "L'Oreal"),
  stock("ES0148396007", "Inditex", "ES", "ITX.MC", "EUR", "Inditex"),
  stock("ES0144580Y14", "Iberdrola", "ES", "IBE.MC", "EUR", "Iberdrola"),
  stock("ES0113900J37", "Banco Santander", "ES", "SAN.MC", "EUR", "Banco Santander"),
  stock("DK0062498333", "Novo Nordisk B", "DK", "NOVO-B.CO", "DKK", "Novo Nordisk"),
  stock("CH0038863350", "Nestlé", "CH", "NESN.SW", "CHF", "Nestle"),
  stock("US0378331005", "Apple", "US", "AAPL.US", "USD", "Apple Inc"),
  stock("US5949181045", "Microsoft", "US", "MSFT.US", "USD", "Microsoft"),
  stock("US67066G1040", "NVIDIA", "US", "NVDA.US", "USD", "Nvidia"),
  stock("US0231351067", "Amazon", "US", "AMZN.US", "USD", "Amazon.com"),
  stock("US02079K3059", "Alphabet A", "US", "GOOGL.US", "USD", "Alphabet Google"),
  stock("US30303M1027", "Meta Platforms", "US", "META.US", "USD", "Meta Platforms"),
  stock("US0846707026", "Berkshire Hathaway B", "US", "BRK-B.US", "USD", "Berkshire Hathaway"),
  stock("US4781601046", "Johnson & Johnson", "US", "JNJ.US", "USD", "Johnson & Johnson"),
  stock("US92826C8394", "Visa A", "US", "V.US", "USD", "Visa Inc"),
  stock("US46625H1005", "JPMorgan Chase", "US", "JPM.US", "USD", "JPMorgan"),
  stock("US8740391003", "Taiwan Semiconductor (ADR)", "TW", "TSM.US", "USD", "TSMC"),

  // ── Data proxies: stats and long histories only, never recommended ───────
  proxy(null, "S&P 500 Index", "index", "eq_us", "GSPC.INDX", "USD", "America/New_York"),
  proxy(
    null,
    "EURO STOXX 50 Index",
    "index",
    "eq_eurozone",
    "STOXX50E.INDX",
    "EUR",
    "Europe/Berlin",
  ),
  proxy(
    null,
    "CBOE Volatility Index (VIX)",
    "index",
    "volatility",
    "VIX.INDX",
    "USD",
    "America/Chicago",
  ),
  proxy("US78462F1030", "SPDR S&P 500 ETF Trust", "etf", "eq_us", "SPY.US", "USD"),
  proxy("US46090E1038", "Invesco QQQ Trust", "etf", "eq_us_tech", "QQQ.US", "USD"),
  proxy("US9220427424", "Vanguard Total World Stock ETF", "etf", "eq_global", "VT.US", "USD"),
  proxy("US4642863926", "iShares MSCI World ETF", "etf", "eq_developed", "URTH.US", "USD"),
  proxy("US4642872349", "iShares MSCI Emerging Markets ETF", "etf", "eq_em", "EEM.US", "USD"),
  proxy(
    "US4642872265",
    "iShares Core US Aggregate Bond ETF",
    "etf",
    "bond_us_agg",
    "AGG.US",
    "USD",
  ),
  proxy(
    "US4642874402",
    "iShares 7-10 Year Treasury Bond ETF",
    "etf",
    "bond_us_gov",
    "IEF.US",
    "USD",
  ),
  proxy("US78463V1070", "SPDR Gold Shares", "etf", "gold", "GLD.US", "USD"),
];

function securityValues(seed: SeedSecurity) {
  return {
    isin: seed.isin,
    name: seed.name,
    vehicle: seed.vehicle,
    domicile: seed.domicile,
    isUcits: seed.isUcits,
    distribution: seed.distribution,
    terBps: seed.terBps,
    hedgedTo: seed.hedgedTo ?? null,
    tracks: seed.tracks,
    exposureKey: seed.exposureKey,
    sleeve: seed.sleeve,
    leveraged: false,
    metadataSource: "seed" as const,
  };
}

function listingValues(listing: SeedListing, securityId: number) {
  const { exchange } = splitSymbol(listing.symbol);
  const info = exchangeInfo(exchange);
  return {
    securityId,
    exchange,
    quoteCurrency: listing.quoteCurrency,
    priceScale: listing.priceScale ?? 1,
    timezone: listing.timezone ?? info?.timezone ?? "UTC",
    newsQuery: listing.newsQuery ?? null,
    investable: listing.investable ?? true,
    euRegulated: info ? info.eu : null,
  };
}

async function seedOne(seed: SeedSecurity): Promise<void> {
  const firstSymbol = seed.listings[0]?.symbol;
  let securityId: number | undefined;
  if (seed.isin) {
    const [row] = await db
      .select({ id: investSecurities.id })
      .from(investSecurities)
      .where(eq(investSecurities.isin, seed.isin));
    securityId = row?.id;
  } else if (firstSymbol) {
    const [row] = await db
      .select({ id: investListings.securityId })
      .from(investListings)
      .where(eq(investListings.symbol, firstSymbol));
    securityId = row?.id;
  }

  const now = new Date();
  if (securityId === undefined) {
    const [inserted] = await db
      .insert(investSecurities)
      .values(securityValues(seed))
      .returning({ id: investSecurities.id });
    securityId = inserted?.id;
  } else {
    // Curated metadata wins, including over a row the user or the AI added first.
    await db
      .update(investSecurities)
      .set({ ...securityValues(seed), updatedAt: now })
      .where(eq(investSecurities.id, securityId));
  }
  if (securityId === undefined) return;

  for (const listing of seed.listings) {
    const values = listingValues(listing, securityId);
    await db
      .insert(investListings)
      .values({ symbol: listing.symbol, status: "active", ...values })
      // Status stays as the runtime left it: a seed the provider rejected stays invalid.
      .onConflictDoUpdate({ target: investListings.symbol, set: { ...values, updatedAt: now } });
  }
}

let ensured: Promise<void> | null = null;

/** Upserts the seed universe once per process. Cheap to call on every request. */
export function ensureUniverse(): Promise<void> {
  ensured ??= (async () => {
    for (const seed of SEED_SECURITIES) await seedOne(seed);
  })().catch((err) => {
    ensured = null;
    throw err;
  });
  return ensured;
}

/** For tests: forget that the universe was seeded in this process. */
export function resetUniverseForTests(): void {
  ensured = null;
}
