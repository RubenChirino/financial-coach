import { budgetPace } from "@/lib/home/month";
import { type BudgetStatus, budgetStatus } from "./budget-status";

interface Row {
  budgetMonthlyCents: number | null;
  spentThisMonthCents: number;
  unconverted: readonly string[];
}

export interface BudgetOverview {
  /** Every budget together. */
  budgetCents: number;
  /** Spent in the categories that have a budget. */
  spentCents: number;
  status: BudgetStatus;
  /** Where that spending would be by today at an even pace. */
  paceCents: number;
  /** What can still be spent each day, today included; null when over or unknown. */
  perDayCents: number | null;
}

const hasBudget = (c: Row) => (c.budgetMonthlyCents ?? 0) > 0;

/**
 * All budgets as one: what is left of them this month. Spending without a
 * budget isn't in it (it can't use up a budget it doesn't have).
 */
export function budgetOverview(
  rows: readonly Row[],
  day: number,
  daysInMonth: number,
): BudgetOverview {
  const budgeted = rows.filter(hasBudget);
  const budgetCents = budgeted.reduce((s, c) => s + (c.budgetMonthlyCents ?? 0), 0);
  const spentCents = budgeted.reduce((s, c) => s + c.spentThisMonthCents, 0);
  const status = budgetStatus({
    budgetMonthlyCents: budgetCents,
    spentThisMonthCents: spentCents,
    unconverted: [...new Set(budgeted.flatMap((c) => c.unconverted))].sort(),
  });
  return {
    budgetCents,
    spentCents,
    status,
    paceCents: Math.round(budgetPace(budgetCents, day, daysInMonth)),
    perDayCents:
      status.kind === "under" ? Math.floor(status.leftCents / (daysInMonth - day + 1)) : null,
  };
}

/**
 * The categories as the page lists them: those with a budget, the most used
 * up first; those without one but with spending, the biggest first; and the
 * rest, in their own order.
 */
export function groupByBudget<T extends Row>(
  rows: readonly T[],
): { budgeted: T[]; unbudgeted: T[]; unused: T[] } {
  const used = (c: T) => c.spentThisMonthCents / (c.budgetMonthlyCents || 1);
  const active = (c: T) => c.spentThisMonthCents > 0 || c.unconverted.length > 0;
  const rest = rows.filter((c) => !hasBudget(c));
  return {
    budgeted: rows.filter(hasBudget).sort((a, b) => used(b) - used(a)),
    unbudgeted: rest.filter(active).sort((a, b) => b.spentThisMonthCents - a.spentThisMonthCents),
    unused: rest.filter((c) => !active(c)),
  };
}

/**
 * The category open when none is picked: the one with the most spending this
 * month, then the lowest id. Not the list's first row, which a budget save
 * can move; spending doesn't change when a budget does.
 */
export function stableDefault<T extends Pick<Row, "spentThisMonthCents"> & { id: number }>(
  rows: readonly T[],
): T | undefined {
  let best: T | undefined;
  for (const r of rows) {
    if (
      !best ||
      r.spentThisMonthCents > best.spentThisMonthCents ||
      (r.spentThisMonthCents === best.spentThisMonthCents && r.id < best.id)
    ) {
      best = r;
    }
  }
  return best;
}
