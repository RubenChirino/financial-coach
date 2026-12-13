/**
 * Interest rates of popular banks, so a user can pick their bank instead of
 * looking the rate up. Client-safe. Every rate was read off the bank's own
 * page (`sourceUrl`) on `checkedOn`; none is from memory or a comparison site.
 * Banks change these often and by country, so the form always lets the user
 * edit the rate it fills in and says how old it is.
 *
 * A bank with no official, current rate for its euro accounts (Revolut's
 * published table is for US dollar savings) is left out: a wrong rate is
 * worse than typing the right one.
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
export const INTEREST_CATALOG_AS_OF = "2026-12-12";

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
