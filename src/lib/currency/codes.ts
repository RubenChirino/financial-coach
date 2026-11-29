/**
 * Currency codes, safe to import from client components.
 *
 * The ECB publishes a daily EUR reference rate for these; every conversion in
 * the app goes through them, so an account can only be held in EUR or one of
 * these (anything else could not be added to a total).
 */
export const ECB_CURRENCIES: ReadonlySet<string> = new Set([
  "USD",
  "JPY",
  "CZK",
  "DKK",
  "GBP",
  "HUF",
  "PLN",
  "RON",
  "SEK",
  "CHF",
  "ISK",
  "NOK",
  "TRY",
  "AUD",
  "BRL",
  "CAD",
  "CNY",
  "HKD",
  "IDR",
  "ILS",
  "INR",
  "KRW",
  "MXN",
  "MYR",
  "NZD",
  "PHP",
  "SGD",
  "THB",
  "ZAR",
]);

/** Most used first, then the rest alphabetically: the account form's list. */
const COMMON = ["EUR", "USD", "GBP", "CHF"];
export const ACCOUNT_CURRENCIES: readonly string[] = [
  ...COMMON,
  ...[...ECB_CURRENCIES].filter((c) => !COMMON.includes(c)).sort(),
];

export function isAccountCurrency(code: string): boolean {
  return ACCOUNT_CURRENCIES.includes(code.toUpperCase());
}
