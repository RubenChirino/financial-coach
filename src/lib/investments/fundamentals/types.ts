/** Company fundamentals the analysis reads. Client-safe. */
export interface Fundamentals {
  /** End of the latest period the trailing figures cover. */
  asOf: string;
  currency: string;
  /** Trailing twelve months. */
  revenueTtm: number | null;
  netIncomeTtm: number | null;
  /** Diluted earnings per share over the trailing twelve months. */
  epsTtm: number | null;
  /** Revenue growth against the twelve months a year earlier (0.12 = +12%). */
  revenueGrowth: number | null;
  netMargin: number | null;
  /** Trailing net income over the latest shareholders' equity. */
  roe: number | null;
  /** Debt over shareholders' equity. */
  debtToEquity: number | null;
}

/** Fundamentals with the valuation the price gives, for the prompt and the cards. */
export interface FundamentalsView extends Fundamentals {
  /** Trailing EPS over the latest price (0.04 = 4%); null when the EPS is unusable or the price isn't recent. */
  earningsYield: number | null;
}

export function earningsYield(
  f: Pick<Fundamentals, "epsTtm" | "currency">,
  price: number | null,
  quoteCurrency: string,
): number | null {
  if (f.epsTtm === null || price === null || !(price > 0) || f.currency !== quoteCurrency)
    return null;
  return f.epsTtm / price;
}
