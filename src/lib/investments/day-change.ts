/**
 * Today's change of a holding and of the portfolio, from the change since the
 * previous close that the live quote carries. Client-safe and pure.
 *
 * A lot bought during the quote's session did not live through the move
 * from the previous close: its change is its value less what it cost. Each
 * lot uses its own listing's quote (a holding can sit on two exchanges).
 */

export interface DayLot {
  openedAt: number;
  valueCents: number | null;
  costCents: number;
  /** The lot's listing's change since its previous close, when quoted. */
  dayChangePct: number | null;
  /** Start of the exchange-local day of that quote (not of the wall clock). */
  sessionStartMs: number;
}

/** Null when a lot has no value, or an older lot has no previous close to compare with. */
export function holdingDayChange(lots: readonly DayLot[]): number | null {
  let total = 0;
  for (const lot of lots) {
    if (lot.valueCents === null) return null;
    if (lot.openedAt >= lot.sessionStartMs) {
      total += lot.valueCents - lot.costCents;
      continue;
    }
    const pct = lot.dayChangePct;
    if (pct === null || pct <= -1) return null;
    total += lot.valueCents - lot.valueCents / (1 + pct);
  }
  return Math.round(total);
}

export interface PortfolioDayChange {
  cents: number;
  /** Against the value of the same holdings at the previous close. */
  pct: number | null;
  /** False when some priced holdings had no change to add (no live quote). */
  complete: boolean;
}

export function portfolioDayChange(
  holdings: readonly { valueCents: number | null; dayChangeCents: number | null }[],
): PortfolioDayChange | null {
  let cents = 0;
  let value = 0;
  let counted = 0;
  let priced = 0;
  for (const h of holdings) {
    if (h.valueCents === null) continue;
    priced += 1;
    if (h.dayChangeCents === null) continue;
    counted += 1;
    cents += h.dayChangeCents;
    value += h.valueCents;
  }
  if (counted === 0) return null;
  const before = value - cents;
  return { cents, pct: before > 0 ? cents / before : null, complete: counted === priced };
}
