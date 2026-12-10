/**
 * Money in / out totals in the home currency, from sums kept per currency.
 * Plain functions with no database access, so the server's totals over the
 * whole filter and the transactions view's quick-filter totals over the
 * loaded rows convert the same way.
 */

export interface CurrencySums {
  currency: string;
  inCents: number;
  outCents: number;
}

export interface HomeTotals {
  inCents: number;
  outCents: number;
  netCents: number;
  /** The home currency: every total is converted into it. */
  currency: string;
  /** Currencies left out because no exchange rate is stored for them yet. */
  unconverted: string[];
}

/**
 * Adds per-currency sums together in `home`. `rates` maps a currency code to
 * how many units of `home` one unit is worth; the home currency needs none.
 * Each currency's sum is converted once, then rounded. A currency without a
 * rate is left out and listed, unless its sums are zero.
 */
export function totalsInHome(
  sums: readonly CurrencySums[],
  rates: Readonly<Record<string, number>>,
  home: string,
): HomeTotals {
  const homeCode = home.toUpperCase();
  let inCents = 0;
  let outCents = 0;
  const unconverted = new Set<string>();
  for (const s of sums) {
    const ccy = s.currency.toUpperCase();
    if (s.inCents === 0 && s.outCents === 0) continue;
    const rate = ccy === homeCode ? 1 : rates[ccy];
    if (rate === undefined) {
      unconverted.add(ccy);
      continue;
    }
    inCents += Math.round(s.inCents * rate);
    outCents += Math.round(s.outCents * rate);
  }
  return {
    inCents,
    outCents,
    netCents: inCents - outCents,
    currency: homeCode,
    unconverted: [...unconverted],
  };
}

/**
 * Per-currency money in and out over transaction rows. Internal transfers
 * (rows with a transfer group) move money between the user's own accounts:
 * neither income nor spending, so they are left out.
 */
export function sumsByCurrency(
  rows: readonly { currency: string; amountCents: number; transferGroupId?: string | null }[],
): CurrencySums[] {
  const by = new Map<string, CurrencySums>();
  for (const r of rows) {
    if (r.transferGroupId) continue;
    const ccy = r.currency.toUpperCase();
    const s = by.get(ccy) ?? { currency: ccy, inCents: 0, outCents: 0 };
    if (r.amountCents > 0) s.inCents += r.amountCents;
    else s.outCents += -r.amountCents;
    by.set(ccy, s);
  }
  return [...by.values()];
}
