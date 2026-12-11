/**
 * Where a category stands against its monthly budget, in the home currency.
 *
 * Spending in a currency with no exchange rate is left out of
 * `spentThisMonthCents` (listed in `unconverted`). The converted part alone
 * can show a budget is already exceeded, by at least that much (`atLeast`),
 * but never how much is left: the missing spending could use it up.
 */
export type BudgetStatus =
  | { kind: "none" }
  | { kind: "over"; overCents: number; atLeast: boolean }
  | { kind: "under"; leftCents: number }
  | { kind: "unknown"; currencies: string[] };

export function budgetStatus(c: {
  budgetMonthlyCents: number | null;
  spentThisMonthCents: number;
  unconverted: readonly string[];
}): BudgetStatus {
  const budget = c.budgetMonthlyCents ?? 0;
  if (budget <= 0) return { kind: "none" };
  if (c.spentThisMonthCents > budget) {
    return {
      kind: "over",
      overCents: c.spentThisMonthCents - budget,
      atLeast: c.unconverted.length > 0,
    };
  }
  if (c.unconverted.length > 0) return { kind: "unknown", currencies: [...c.unconverted] };
  return { kind: "under", leftCents: budget - c.spentThisMonthCents };
}
