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
 * One amount in `home`, rounded; null when its currency has no rate. `rates`
 * as in `totalsInHome`.
 */
export function centsInHome(
  cents: number,
  currency: string,
  rates: Readonly<Record<string, number>>,
  home: string,
): number | null {
  const ccy = currency.toUpperCase();
  if (cents === 0 || ccy === home.toUpperCase()) return cents;
  const rate = rates[ccy];
  return rate === undefined ? null : Math.round(cents * rate);
}

/**
 * `centsInHome` for a budget or a goal's target: one that is set stays above
 * zero, however little it converts to. A zero would read as "none set", and
 * can't be divided by.
 */
export function targetInHome(
  cents: number,
  currency: string,
  rates: Readonly<Record<string, number>>,
  home: string,
): number | null {
  const converted = centsInHome(cents, currency, rates, home);
  return converted !== null && cents > 0 ? Math.max(1, converted) : converted;
}

/**
 * Adds per-currency sums together in `home`. `rates` maps a currency code to
 * how many units of `home` one unit is worth; the home currency needs none.
 * Sums whose codes differ only in case ("USD", "usd": providers keep the
 * casing they send) are merged first, so each currency is converted once,
 * then rounded, whichever way the rows were grouped. A currency without a
 * rate is left out and listed, unless its sums are zero.
 */
export function totalsInHome(
  sums: readonly CurrencySums[],
  rates: Readonly<Record<string, number>>,
  home: string,
): HomeTotals {
  const homeCode = home.toUpperCase();
  const merged = new Map<string, CurrencySums>();
  for (const s of sums) {
    const ccy = s.currency.toUpperCase();
    const m = merged.get(ccy) ?? { currency: ccy, inCents: 0, outCents: 0 };
    m.inCents += s.inCents;
    m.outCents += s.outCents;
    merged.set(ccy, m);
  }
  let inCents = 0;
  let outCents = 0;
  const unconverted: string[] = [];
  for (const [ccy, s] of merged) {
    if (s.inCents === 0 && s.outCents === 0) continue;
    const rate = ccy === homeCode ? 1 : rates[ccy];
    if (rate === undefined) {
      unconverted.push(ccy);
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
    unconverted,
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
