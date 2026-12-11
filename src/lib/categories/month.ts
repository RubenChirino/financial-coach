import { savedThisMonth } from "@/lib/dashboard/saving";

/** Percent change from `prev` to `curr`, rounded; null when there is nothing to compare with. */
function deltaPct(prev: number, curr: number): number | null {
  return prev > 0 ? Math.round(((curr - prev) / prev) * 100) : null;
}

/**
 * Month-over-month changes in income and spending, only when both months are
 * complete: a currency left out of either one would skew the comparison.
 */
export function monthDeltas(
  thisMonth: { incomeCents: number; spentCents: number; unconverted: readonly string[] },
  lastMonth: { incomeCents: number; expenseCents: number; unconverted: readonly string[] },
): { incomeDeltaPct: number | null; spentDeltaPct: number | null } {
  if (thisMonth.unconverted.length > 0 || lastMonth.unconverted.length > 0) {
    return { incomeDeltaPct: null, spentDeltaPct: null };
  }
  return {
    incomeDeltaPct: deltaPct(lastMonth.incomeCents, thisMonth.incomeCents),
    spentDeltaPct: deltaPct(Math.abs(lastMonth.expenseCents), thisMonth.spentCents),
  };
}

/**
 * This month's saving and savings rate, or null for both while a currency has
 * no exchange rate: its missing spending could turn a loss into a saving.
 */
export function savingOf(
  incomeCents: number,
  spentCents: number,
  unconverted: string[],
): { cents: number; pct: number } | null {
  const net = savedThisMonth({ netCents: incomeCents - spentCents, unconverted });
  if (net === null) return null;
  const cents = Math.max(0, net);
  return { cents, pct: incomeCents > 0 ? (cents / incomeCents) * 100 : 0 };
}
