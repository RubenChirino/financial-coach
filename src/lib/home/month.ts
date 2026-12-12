import type { CumulativeSpend } from "@/lib/accounts/spending";

export interface MonthStep {
  key: string;
  label: string;
  value: number;
  total?: boolean;
}

/**
 * The mini waterfall: income in, the biggest categories out, everything else
 * out, and what is left. The steps always add up to income minus spending:
 * what the categories don't explain (uncategorised spending included) is the
 * "rest". Each figure is rounded to a cent on its own, so the categories can
 * add up to a cent or two more than the month; the biggest one gives it back.
 */
export function monthSteps(input: {
  incomeCents: number;
  /** Positive. */
  spentCents: number;
  categories: readonly { key: string; label: string; spentCents: number }[];
  labels: { income: string; rest: string; saved: string };
  top?: number;
}): MonthStep[] {
  const top = [...input.categories]
    .filter((c) => c.spentCents > 0)
    .sort((a, b) => b.spentCents - a.spentCents)
    .slice(0, input.top ?? 2);
  const unexplained = input.spentCents - top.reduce((s, c) => s + c.spentCents, 0);
  const rest = Math.max(0, unexplained);
  const excess = Math.max(0, -unexplained);
  return [
    { key: "income", label: input.labels.income, value: input.incomeCents },
    ...top.map((c, i) => ({
      // Apart from the steps' own keys: a category can be called "income" too.
      key: `category:${c.key}`,
      label: c.label,
      value: (i === 0 ? excess : 0) - c.spentCents,
    })),
    ...(rest > 0 ? [{ key: "rest", label: input.labels.rest, value: -rest }] : []),
    { key: "saved", label: input.labels.saved, value: 0, total: true },
  ];
}

/**
 * Spending so far against the same day of the month before (its last day
 * when that month was shorter). With `wholeMonths`, for a month that is over,
 * both final totals instead. Null when either month has money that could
 * not be converted, or there is nothing to compare.
 */
export function paceAgainst(
  current: Pick<CumulativeSpend, "cumulative" | "unconverted" | "currency">,
  previous: Pick<CumulativeSpend, "cumulative" | "unconverted" | "currency">,
  { wholeMonths = false }: { wholeMonths?: boolean } = {},
): { day: number; spentCents: number; previousCents: number; diffCents: number } | null {
  if (current.unconverted.length > 0 || previous.unconverted.length > 0) return null;
  // Read either side of a change of home currency: not comparable.
  if (current.currency !== previous.currency) return null;
  const day = current.cumulative.length;
  const spentCents = current.cumulative[day - 1];
  const previousDay = wholeMonths
    ? previous.cumulative.length
    : Math.min(day, previous.cumulative.length);
  const previousCents = previous.cumulative[previousDay - 1];
  if (spentCents === undefined || previousCents === undefined) return null;
  // A month with no spending at all has no data, not a perfect record.
  if ((previous.cumulative[previous.cumulative.length - 1] ?? 0) === 0) return null;
  return { day, spentCents, previousCents, diffCents: spentCents - previousCents };
}

/** Where a monthly budget should be by `day` if spent evenly. */
export function budgetPace(budgetCents: number, day: number, daysInMonth: number): number {
  return daysInMonth <= 0 ? budgetCents : (budgetCents * Math.min(day, daysInMonth)) / daysInMonth;
}
