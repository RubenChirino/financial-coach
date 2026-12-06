/**
 * Popular brokers, so the broker list isn't empty on day one, and their
 * approximate costs, for the per-broker fee comparison. Pure and safe for the
 * client: the dialogs list these next to the person's own brokers.
 *
 * Nothing here is stored. A person's broker is linked to an entry by its name
 * (`matchCatalog`), so renaming one back and forth never loses anything and
 * the database needs no migration.
 *
 * Fee models are rough, public list prices for a retail client in the EU
 * buying EU-listed shares and ETFs. They leave out spreads, exchange and
 * regulatory fees, free-trade allowances and plan perks, and brokers change
 * them often: the UI says so and points to the broker's own price list.
 */

/** When the fee models below were last checked against the brokers' price lists. */
export const FEES_CHECKED = "2026-06";

/** Where a broker takes retail clients, roughly. */
export const BROKER_REGIONS = ["eu", "es", "uk", "us", "global"] as const;
export type BrokerRegion = (typeof BROKER_REGIONS)[number];

export interface FeeModel {
  /** Fixed charge per order, EUR. */
  fixed: number;
  /** Share of the order value, in percent (0.25 = 0.25 %). */
  pct: number;
  /** Floor per order, EUR; applies only when the order isn't free. */
  min: number | null;
  /** Cap per order, EUR. */
  max: number | null;
  /** Orders of at least this value (EUR) pay nothing. */
  freeFrom: number | null;
  /** Currency conversion on orders not in EUR, in percent of the value. */
  fxPct: number;
}

export interface CatalogBroker {
  key: string;
  name: string;
  /** Other names it goes by, on invoices and in people's lists. */
  aliases: readonly string[];
  /** ISO country of the entity that serves EU clients (or the home market). */
  country: string;
  regions: readonly BrokerRegion[];
  /** Defaults for a new broker created from this entry. */
  fractional: boolean;
  /** Minimum order, in `currency` major units; 0 = none. */
  minOrder: number;
  currency: string;
  /** The broker's own pricing page. */
  pricingUrl: string;
  /** Null when its costs don't fit a simple per-order model. */
  fees: FeeModel | null;
}

const NO_FEES = { fixed: 0, pct: 0, min: null, max: null, freeFrom: null } as const;

export const BROKER_CATALOG: readonly CatalogBroker[] = [
  {
    key: "trade-republic",
    name: "Trade Republic",
    aliases: ["Trade Republic Bank", "TradeRepublic"],
    country: "DE",
    regions: ["eu", "es"],
    fractional: true,
    minOrder: 1,
    currency: "EUR",
    pricingUrl: "https://traderepublic.com/en-es/pricing",
    fees: { ...NO_FEES, fixed: 1, fxPct: 0 },
  },
  {
    key: "scalable-capital",
    name: "Scalable Capital",
    aliases: ["Scalable", "Scalable Broker"],
    country: "DE",
    regions: ["eu", "es"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://de.scalable.capital/en/pricing",
    fees: { ...NO_FEES, fixed: 0.99, freeFrom: 250, fxPct: 0 },
  },
  {
    key: "interactive-brokers",
    name: "Interactive Brokers",
    aliases: ["IBKR", "Interactive Brokers Ireland", "Interactive Brokers LLC", "IB"],
    country: "IE",
    regions: ["eu", "es", "uk", "us", "global"],
    fractional: true,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://www.interactivebrokers.ie/en/pricing/commissions-home.php",
    fees: { ...NO_FEES, pct: 0.05, min: 1.25, fxPct: 0.03 },
  },
  {
    key: "degiro",
    name: "DEGIRO",
    aliases: ["flatexDEGIRO", "flatex DEGIRO", "Degiro"],
    country: "NL",
    regions: ["eu", "es"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://www.degiro.com/fees",
    fees: { ...NO_FEES, fixed: 3, fxPct: 0.25 },
  },
  {
    key: "revolut",
    name: "Revolut",
    aliases: ["Revolut Securities", "Revolut Securities Europe", "Revolut Bank"],
    country: "LT",
    regions: ["eu", "es", "uk", "us", "global"],
    fractional: true,
    minOrder: 1,
    currency: "EUR",
    pricingUrl: "https://www.revolut.com/legal/trading-fees/",
    // After the plan's monthly free trades; conversion depends on the plan.
    fees: { ...NO_FEES, pct: 0.25, min: 1, fxPct: 0 },
  },
  {
    key: "trading-212",
    name: "Trading 212",
    aliases: ["Trading212", "T212"],
    country: "CY",
    regions: ["eu", "es", "uk"],
    fractional: true,
    minOrder: 1,
    currency: "EUR",
    pricingUrl: "https://www.trading212.com/terms/invest",
    fees: { ...NO_FEES, fxPct: 0.15 },
  },
  {
    key: "xtb",
    name: "XTB",
    aliases: ["X-Trade Brokers"],
    country: "PL",
    regions: ["eu", "es", "uk"],
    fractional: true,
    minOrder: 10,
    currency: "EUR",
    pricingUrl: "https://www.xtb.com/es/cuenta-y-tarifas",
    // Commission-free up to €100,000 of monthly turnover.
    fees: { ...NO_FEES, fxPct: 0.5 },
  },
  {
    key: "lightyear",
    name: "Lightyear",
    aliases: [],
    country: "EE",
    regions: ["eu", "es", "uk"],
    fractional: true,
    minOrder: 1,
    currency: "EUR",
    pricingUrl: "https://lightyear.com/en-es/pricing",
    fees: { ...NO_FEES, pct: 0.1, max: 1, fxPct: 0.35 },
  },
  {
    key: "etoro",
    name: "eToro",
    aliases: ["eToro Europe"],
    country: "CY",
    regions: ["eu", "es", "uk", "us", "global"],
    fractional: true,
    minOrder: 10,
    currency: "USD",
    pricingUrl: "https://www.etoro.com/trading/fees/",
    fees: null,
  },
  {
    key: "saxo",
    name: "Saxo",
    aliases: ["Saxo Bank"],
    country: "DK",
    regions: ["eu", "uk", "global"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://www.home.saxo/rates-and-conditions",
    fees: null,
  },
  {
    key: "bitpanda",
    name: "Bitpanda",
    aliases: ["Bitpanda Stocks"],
    country: "AT",
    regions: ["eu", "es"],
    fractional: true,
    minOrder: 1,
    currency: "EUR",
    pricingUrl: "https://www.bitpanda.com/en/prices",
    fees: null,
  },
  {
    key: "freedom24",
    name: "Freedom24",
    aliases: ["Freedom Finance"],
    country: "CY",
    regions: ["eu", "es"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://freedom24.com/tariffs",
    fees: null,
  },
  {
    key: "myinvestor",
    name: "MyInvestor",
    aliases: ["My Investor", "Andbank MyInvestor"],
    country: "ES",
    regions: ["es"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://myinvestor.es/tarifas/",
    fees: null,
  },
  {
    key: "indexa-capital",
    name: "Indexa Capital",
    aliases: ["Indexa"],
    country: "ES",
    regions: ["es"],
    fractional: true,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://indexacapital.com/es/esp/costs",
    fees: null,
  },
  {
    key: "openbank",
    name: "Openbank",
    aliases: ["Openbank Broker"],
    country: "ES",
    regions: ["es"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://www.openbank.es/tarifas",
    fees: null,
  },
  {
    key: "renta-4",
    name: "Renta 4",
    aliases: ["Renta 4 Banco", "Renta4"],
    country: "ES",
    regions: ["es"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://www.r4.com/tarifas",
    fees: null,
  },
  {
    key: "ing",
    name: "ING",
    aliases: ["ING Broker Naranja", "Broker Naranja", "ING Bank"],
    country: "NL",
    regions: ["eu", "es"],
    fractional: false,
    minOrder: 0,
    currency: "EUR",
    pricingUrl: "https://www.ing.es/broker-naranja",
    fees: null,
  },
  {
    key: "charles-schwab",
    name: "Charles Schwab",
    aliases: ["Schwab"],
    country: "US",
    regions: ["us"],
    fractional: true,
    minOrder: 1,
    currency: "USD",
    pricingUrl: "https://www.schwab.com/pricing",
    fees: null,
  },
  {
    key: "fidelity",
    name: "Fidelity",
    aliases: ["Fidelity Investments"],
    country: "US",
    regions: ["us", "uk"],
    fractional: true,
    minOrder: 1,
    currency: "USD",
    pricingUrl: "https://www.fidelity.com/trading/commissions-margin-rates",
    fees: null,
  },
  {
    key: "vanguard",
    name: "Vanguard",
    aliases: ["Vanguard Investor"],
    country: "US",
    regions: ["us", "uk"],
    fractional: false,
    minOrder: 0,
    currency: "USD",
    pricingUrl: "https://investor.vanguard.com/investment-products/list/fees",
    fees: null,
  },
  {
    key: "robinhood",
    name: "Robinhood",
    aliases: [],
    country: "US",
    regions: ["us", "uk", "eu"],
    fractional: true,
    minOrder: 1,
    currency: "USD",
    pricingUrl: "https://robinhood.com/us/en/support/articles/robinhood-fee-schedule/",
    fees: null,
  },
  {
    key: "webull",
    name: "Webull",
    aliases: [],
    country: "US",
    regions: ["us", "uk"],
    fractional: true,
    minOrder: 5,
    currency: "USD",
    pricingUrl: "https://www.webull.com/pricing",
    fees: null,
  },
  {
    key: "hargreaves-lansdown",
    name: "Hargreaves Lansdown",
    aliases: ["HL"],
    country: "GB",
    regions: ["uk"],
    fractional: false,
    minOrder: 0,
    currency: "GBP",
    pricingUrl: "https://www.hl.co.uk/investment-services/fees",
    fees: null,
  },
  {
    key: "freetrade",
    name: "Freetrade",
    aliases: [],
    country: "GB",
    regions: ["uk"],
    fractional: true,
    minOrder: 2,
    currency: "GBP",
    pricingUrl: "https://freetrade.io/pricing",
    fees: null,
  },
];

/** Prefix of a broker-select value that names a catalog entry not yet added. */
export const CATALOG_PREFIX = "catalog:";

const BY_KEY = new Map(BROKER_CATALOG.map((b) => [b.key, b]));

export function catalogBroker(key: string): CatalogBroker | undefined {
  return BY_KEY.get(key);
}

/** Lower-case letters and digits only, accents dropped: for loose name matches. */
export function looseName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Legal-form words an invoice adds to a broker's name. */
const NOISE = /(bankgmbh|gmbh|ireland|europe|uab|limited|ltd|plc|sa|ag|nv|bv|llc|inc)+$/;

function namesOf(b: CatalogBroker): string[] {
  return [b.name, ...b.aliases].map(looseName);
}

/**
 * The catalog entry a name refers to: an exact name or alias, or (for
 * "Trade Republic Bank GmbH" on an invoice) one that contains or is contained
 * in it. Null unless exactly one entry fits.
 */
export function matchCatalog(name: string): CatalogBroker | null {
  const wanted = looseName(name);
  if (wanted.length < 2) return null;
  const exact = BROKER_CATALOG.filter((b) => namesOf(b).includes(wanted));
  if (exact.length === 1) return exact[0] ?? null;
  if (exact.length > 1) return null;
  const trimmed = wanted.replace(NOISE, "");
  if (trimmed !== wanted && trimmed.length >= 2) {
    // "XTB S.A." → "xtb": short names match exactly once the legal form is gone.
    const exactTrimmed = BROKER_CATALOG.filter((b) => namesOf(b).includes(trimmed));
    if (exactTrimmed.length === 1) return exactTrimmed[0] ?? null;
    if (exactTrimmed.length > 1) return null;
  }
  const partial = BROKER_CATALOG.filter((b) =>
    namesOf(b).some(
      (n) =>
        n.length >= 4 &&
        trimmed.length >= 4 &&
        (trimmed.includes(n) || n.includes(trimmed) || wanted.includes(n)),
    ),
  );
  return partial.length === 1 ? (partial[0] ?? null) : null;
}

/** Brokers someone in the EU (or Spain) can open; what the fee comparison suggests. */
export function availableInEurope(b: CatalogBroker): boolean {
  return b.regions.includes("eu") || b.regions.includes("es");
}

/** Estimated cost of one order, in EUR cents. `foreign`: the instrument isn't quoted in EUR. */
export function estimateOrderFee(model: FeeModel, grossCents: number, foreign: boolean): number {
  const value = grossCents / 100;
  let fee = 0;
  if (model.freeFrom === null || value < model.freeFrom) {
    fee = model.fixed + (value * model.pct) / 100;
    if (fee > 0 && model.min !== null) fee = Math.max(fee, model.min);
    if (model.max !== null) fee = Math.min(fee, model.max);
  }
  if (foreign) fee += (value * model.fxPct) / 100;
  return Math.round(fee * 100);
}
