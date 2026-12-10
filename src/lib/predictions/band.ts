/**
 * An uncertainty band around the spending forecast, from how much past months
 * varied. The projection itself is unchanged; this only says how far real
 * months tend to land from it. Pure, so it is tested directly and can run on
 * the client.
 */

import { stdDev } from "@/lib/stats";
import type { ForecastMonth } from "./forecast";

/** z-score of the 10th/90th percentile of a normal distribution. */
const Z_P10_P90 = 1.2816;

export interface BandMonth {
  month: string;
  /** Monthly spending (positive cents): likely range around the projection. */
  expenseLowCents: number;
  expenseHighCents: number;
  /** Net saved up to and including this month: likely range around the projected total. */
  cumulativeLowCents: number;
  cumulativeHighCents: number;
}

/**
 * The p10–p90 range of each projected month, assuming months vary around the
 * projection as much as `history` did. Spending varies independently month
 * to month, so the cumulative range widens with the square root of the
 * months ahead. Null with fewer than three months of history: a spread from
 * one or two months says nothing.
 *
 * `history` holds past months' totals: spending as positive cents, net as
 * income minus spending.
 */
export function forecastBand(
  history: readonly { expenseCents: number; netCents: number }[],
  months: readonly ForecastMonth[],
): BandMonth[] | null {
  if (history.length < 3) return null;
  const expenseSd = stdDev(history.map((h) => Math.abs(h.expenseCents)));
  const netSd = stdDev(history.map((h) => h.netCents));
  let cumulative = 0;
  return months.map((m, i) => {
    cumulative += m.projectedNetCents;
    const e = Z_P10_P90 * expenseSd;
    const c = Z_P10_P90 * netSd * Math.sqrt(i + 1);
    const expense = Math.abs(m.projectedExpenseCents);
    return {
      month: m.month,
      expenseLowCents: Math.round(Math.max(0, expense - e)),
      expenseHighCents: Math.round(expense + e),
      cumulativeLowCents: Math.round(cumulative - c),
      cumulativeHighCents: Math.round(cumulative + c),
    };
  });
}
