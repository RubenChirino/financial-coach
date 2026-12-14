/**
 * Interest rates of popular banks, so a user can pick their bank instead of
 * looking the rate up. Client-safe. Every rate was read off the bank's own
 * page (`sourceUrl`) on `checkedOn`; none is from memory or a comparison site.
 * Banks change these often and by country, so the form always lets the user
 * edit the rate it fills in and says how old it is.
 *
 * A bank with no official, current rate for an account is left out: a wrong
 * rate is worse than typing the right one. A bank whose accounts pay nothing
 * (Santander, BBVA) is listed at 0 %, which is what its own page says.
 *
 * Product labels live in the messages (`bank.interest.product.<key>`), since
 * conditions such as "new customers" need translating.
 */

export interface InterestCatalogEntry {
  /** Stable id, stored with the rate; never reuse one for another product. */
  key: string;
  bank: string;
  currency: string;
  /** Yearly rate (AER, after any fee the bank takes) in basis points. */
  rateBps: number;
  /** The bank's own page the rate was read from. */
  sourceUrl: string;
  /** When the rate was read off that page, `YYYY-MM-DD`. */
  checkedOn: string;
}

/** When the list as a whole was last checked. */
export const INTEREST_CATALOG_AS_OF = "2026-12-14";

export const INTEREST_CATALOG: readonly InterestCatalogEntry[] = [
  {
    key: "wise-eur",
    bank: "Wise",
    currency: "EUR",
    rateBps: 232,
    sourceUrl: "https://wise.com/es/interest/",
    checkedOn: "2026-12-12",
  },
  {
    key: "wise-usd",
    bank: "Wise",
    currency: "USD",
    rateBps: 366,
    sourceUrl: "https://wise.com/es/interest/",
    checkedOn: "2026-12-12",
  },
  {
    key: "wise-gbp",
    bank: "Wise",
    currency: "GBP",
    rateBps: 347,
    sourceUrl: "https://wise.com/gb/interest/",
    checkedOn: "2026-12-12",
  },
  {
    key: "trade-republic-new",
    bank: "Trade Republic",
    currency: "EUR",
    rateBps: 407,
    sourceUrl: "https://traderepublic.com/en-es/interest",
    checkedOn: "2026-12-12",
  },
  {
    key: "trade-republic-standard",
    bank: "Trade Republic",
    currency: "EUR",
    rateBps: 250,
    sourceUrl: "https://traderepublic.com/en-fr/interest",
    checkedOn: "2026-12-12",
  },
  {
    key: "bunq-bonus",
    bank: "bunq",
    currency: "EUR",
    rateBps: 311,
    sourceUrl: "https://help.bunq.com/articles/what-massinterest-rate-applies-to-me",
    checkedOn: "2026-12-12",
  },
  {
    key: "bunq-starting",
    bank: "bunq",
    currency: "EUR",
    rateBps: 161,
    sourceUrl: "https://help.bunq.com/articles/what-massinterest-rate-applies-to-me",
    checkedOn: "2026-12-12",
  },
  {
    key: "n26-standard",
    bank: "N26",
    currency: "EUR",
    rateBps: 50,
    sourceUrl: "https://n26.com/en-es/savings-account",
    checkedOn: "2026-12-12",
  },
  {
    key: "n26-metal",
    bank: "N26",
    currency: "EUR",
    rateBps: 130,
    sourceUrl: "https://n26.com/en-es/savings-account",
    checkedOn: "2026-12-12",
  },
  {
    key: "revolut-standard",
    bank: "Revolut",
    currency: "EUR",
    rateBps: 115,
    sourceUrl: "https://www.revolut.com/es-ES/legal/savings-account/",
    checkedOn: "2026-12-14",
  },
  {
    key: "revolut-premium",
    bank: "Revolut",
    currency: "EUR",
    rateBps: 140,
    sourceUrl: "https://www.revolut.com/es-ES/legal/savings-account/",
    checkedOn: "2026-12-14",
  },
  {
    key: "revolut-metal",
    bank: "Revolut",
    currency: "EUR",
    rateBps: 202,
    sourceUrl: "https://www.revolut.com/es-ES/legal/savings-account/",
    checkedOn: "2026-12-14",
  },
  {
    key: "revolut-ultra",
    bank: "Revolut",
    currency: "EUR",
    rateBps: 227,
    sourceUrl: "https://www.revolut.com/es-ES/legal/savings-account/",
    checkedOn: "2026-12-14",
  },
  {
    key: "myinvestor-new",
    bank: "MyInvestor",
    currency: "EUR",
    rateBps: 250,
    sourceUrl: "https://myinvestor.es/cuentas-tarjetas/cuentas/",
    checkedOn: "2026-12-14",
  },
  {
    key: "myinvestor-standard",
    bank: "MyInvestor",
    currency: "EUR",
    rateBps: 30,
    sourceUrl: "https://myinvestor.es/cuentas-tarjetas/cuentas/",
    checkedOn: "2026-12-14",
  },
  {
    key: "myinvestor-invest-300",
    bank: "MyInvestor",
    currency: "EUR",
    rateBps: 125,
    sourceUrl: "https://myinvestor.es/cuentas-tarjetas/cuentas/",
    checkedOn: "2026-12-14",
  },
  {
    key: "myinvestor-invest-600",
    bank: "MyInvestor",
    currency: "EUR",
    rateBps: 175,
    sourceUrl: "https://myinvestor.es/cuentas-tarjetas/cuentas/",
    checkedOn: "2026-12-14",
  },
  {
    key: "myinvestor-invest-900",
    bank: "MyInvestor",
    currency: "EUR",
    rateBps: 250,
    sourceUrl: "https://myinvestor.es/cuentas-tarjetas/cuentas/",
    checkedOn: "2026-12-14",
  },
  {
    key: "myinvestor-premium",
    bank: "MyInvestor",
    currency: "EUR",
    rateBps: 260,
    sourceUrl: "https://myinvestor.es/premium/",
    checkedOn: "2026-12-14",
  },
  {
    key: "myinvestor-usd",
    bank: "MyInvestor",
    currency: "USD",
    rateBps: 300,
    sourceUrl: "https://myinvestor.es/cuentas-tarjetas/cuentas-dolares/",
    checkedOn: "2026-12-14",
  },
  {
    key: "santander-online",
    bank: "Santander",
    currency: "EUR",
    rateBps: 0,
    sourceUrl:
      "https://www.bancosantander.es/particulares/cuentas-bancarias/cuenta-online-sin-comisiones/",
    checkedOn: "2026-12-14",
  },
  {
    key: "bbva-online",
    bank: "BBVA",
    currency: "EUR",
    rateBps: 0,
    sourceUrl: "https://www.bbva.es/personas/productos/cuentas/cuenta-online-sin-comisiones.html",
    checkedOn: "2026-12-14",
  },
  {
    key: "bank-of-america-advantage",
    bank: "Bank of America",
    currency: "USD",
    rateBps: 4,
    sourceUrl: "https://www.bankofamerica.com/deposits/bank-account-interest-rates/",
    checkedOn: "2026-12-14",
  },
];

const BY_KEY = new Map(INTEREST_CATALOG.map((e) => [e.key, e]));

export function catalogEntry(key: string | null | undefined): InterestCatalogEntry | null {
  return key ? (BY_KEY.get(key) ?? null) : null;
}

export function isCatalogKey(key: string): boolean {
  return BY_KEY.has(key);
}

/** The entries for an account in `currency`, grouped by bank in list order. */
export function catalogFor(currency: string): { bank: string; entries: InterestCatalogEntry[] }[] {
  const ccy = currency.toUpperCase();
  const groups = new Map<string, InterestCatalogEntry[]>();
  for (const e of INTEREST_CATALOG) {
    if (e.currency !== ccy) continue;
    groups.set(e.bank, [...(groups.get(e.bank) ?? []), e]);
  }
  return [...groups].map(([bank, entries]) => ({ bank, entries }));
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The entry a linked bank most likely has: the first one in the account's
 * currency whose bank name appears in the institution's name ("bunq B.V."
 * → bunq). Null when none matches, so nothing is guessed.
 */
export function suggestFor(institutionName: string, currency: string): InterestCatalogEntry | null {
  const name = ` ${norm(institutionName)} `;
  for (const { bank, entries } of catalogFor(currency)) {
    if (name.includes(` ${norm(bank)} `)) return entries[0] ?? null;
  }
  return null;
}
