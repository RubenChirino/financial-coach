/**
 * Today's change of a holding and of the portfolio, from the change since the
 * previous close that the live quote carries. Client-safe and pure.
 *
 * A lot bought today did not live through the move from the previous close:
 * its change is its value less what it cost.
 */

export interface DayLot {
  openedAt: number;
  valueCents: number | null;
  costCents: number;
}

/** Null when the price has no previous close to compare with, or a lot has no value. */
export function holdingDayChange(
  lots: readonly DayLot[],
  dayChangePct: number | null,
  dayStartMs: number,
): number | null {
  let total = 0;
  for (const lot of lots) {
    if (lot.valueCents === null) return null;
    if (lot.openedAt >= dayStartMs) {
      total += lot.valueCents - lot.costCents;
      continue;
    }
    if (dayChangePct === null || dayChangePct <= -1) return null;
    total += lot.valueCents - lot.valueCents / (1 + dayChangePct);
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
