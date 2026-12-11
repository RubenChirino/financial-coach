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
