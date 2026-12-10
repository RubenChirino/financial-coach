import "server-only";

import { getMonthSummaries } from "@/lib/dashboard/summary";
import { mean, median, stdDev } from "@/lib/stats";

/**
 * Income and spending over the last six complete months that have
 * transactions, in the home currency. Months with a currency that can't be
 * converted don't count. Investment sizing and the debt plan both read it.
 */

const HISTORY_MONTHS = 6;

export interface SpendingStats {
  monthsOfData: number;
  /**
   * Months with transactions left out because some amount had no exchange
   * rate. The figures below are from the other months, so they may miss
   * a high-spending one: callers qualify or drop what they derive from them.
   */
  monthsUnconverted: number;
  avgMonthlyExpenseCents: number;
  avgMonthlyIncomeCents: number;
  incomeCv: number | null;
  monthlySurplusCents: number;
}

export async function getSpendingStats(userId: number): Promise<SpendingStats> {
  // A month with amounts in a currency that has no exchange rate is left out:
  // its totals miss that money, and counting it would read as spending zero.
  const withData = (await getMonthSummaries(userId, -HISTORY_MONTHS, -1)).filter(
    (m) => m.txCount > 0,
  );
  const months = withData.filter((m) => m.unconverted.length === 0);
  const incomes = months.map((m) => m.incomeCents);
  const avgIncome = mean(incomes);
  return {
    monthsOfData: months.length,
    monthsUnconverted: withData.length - months.length,
    avgMonthlyExpenseCents: Math.round(mean(months.map((m) => -m.expenseCents))),
    avgMonthlyIncomeCents: Math.round(avgIncome),
    incomeCv: months.length >= 2 && avgIncome > 0 ? stdDev(incomes) / avgIncome : null,
    monthlySurplusCents: months.length > 0 ? Math.round(median(months.map((m) => m.netCents))) : 0,
  };
}
