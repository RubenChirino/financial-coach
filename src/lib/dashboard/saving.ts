import type { MonthSummary } from "@/lib/dashboard/summary";

/**
 * A month's saving (income minus spending) in the home currency, or null
 * while one of its currencies has no exchange rate: leaving out that money
 * could show a saving that isn't there. The dashboard and the on-track
 * insight both read it.
 */
export function savedThisMonth(
  month: Pick<MonthSummary, "netCents" | "unconverted">,
): number | null {
  return month.unconverted.length > 0 ? null : month.netCents;
}

/**
 * The share of income saved, or null with nothing to divide by (no income)
 * or no known saving. Negative when more went out than came in.
 */
export function savingsRate(
  month: Pick<MonthSummary, "netCents" | "unconverted" | "incomeCents">,
): number | null {
  const saved = savedThisMonth(month);
  return saved !== null && month.incomeCents > 0 ? saved / month.incomeCents : null;
}
