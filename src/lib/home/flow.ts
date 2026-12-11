import type { MonthFlowPoint } from "@/lib/dashboard/summary";

/**
 * Average income and spending over the months with any money moving: an empty
 * month (before the first import, say) would drag both down. Null when every
 * month is empty.
 */
export function flowAverages(
  months: readonly Pick<MonthFlowPoint, "incomeCents" | "expenseCents">[],
): { incomeCents: number; expenseCents: number } | null {
  const active = months.filter((m) => m.incomeCents !== 0 || m.expenseCents !== 0);
  if (active.length === 0) return null;
  const sum = active.reduce(
    (s, m) => ({ income: s.income + m.incomeCents, expense: s.expense + m.expenseCents }),
    { income: 0, expense: 0 },
  );
  return {
    incomeCents: Math.round(sum.income / active.length),
    expenseCents: Math.round(sum.expense / active.length),
  };
}
