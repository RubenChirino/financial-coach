import { centsInHome } from "@/lib/transactions/totals";

const DAY_MS = 86_400_000;
const DAYS_PER_MONTH = 365.25 / 12;

interface GoalAmounts {
  targetCents: number;
  savedCents: number;
  deadline: Date | null;
}

export interface GoalPace {
  /** Saved over target, 0–1. */
  ratio: number;
  done: boolean;
  leftCents: number;
  /** Whole days to the deadline: 0 on the day itself, negative after it; null without one. */
  daysLeft: number | null;
  /**
   * What has to go in each month to get there in time; all of what's left in
   * the last month. Null without a deadline, once it has passed, or when done.
   */
  monthlyCents: number | null;
}

const utcDay = (ms: number) => Math.floor(ms / DAY_MS);

/** Where a goal stands today and what its deadline asks for. */
export function goalPace(goal: GoalAmounts, now: Date): GoalPace {
  const leftCents = Math.max(0, goal.targetCents - goal.savedCents);
  const done = leftCents === 0;
  // Deadlines are stored as a day at midnight UTC.
  const daysLeft = goal.deadline ? utcDay(goal.deadline.getTime()) - utcDay(now.getTime()) : null;
  const months = daysLeft === null ? 0 : Math.max(1, daysLeft / DAYS_PER_MONTH);
  return {
    ratio: goal.targetCents > 0 ? Math.min(1, Math.max(0, goal.savedCents) / goal.targetCents) : 0,
    done,
    leftCents,
    daysLeft,
    monthlyCents: done || daysLeft === null || daysLeft < 0 ? null : Math.ceil(leftCents / months),
  };
}

/** "45 days" up to two months, then "5 months": how far a deadline is, for a label. */
export function countdown(daysLeft: number): { unit: "days" | "months"; count: number } {
  return daysLeft < 60
    ? { unit: "days", count: daysLeft }
    : { unit: "months", count: Math.round(daysLeft / DAYS_PER_MONTH) };
}

/** All goals together, in the home currency; see `goalTotals`. */
export interface GoalTotals {
  savedCents: number;
  targetCents: number;
  /** Goals in the two amounts above. */
  counted: number;
  /** Currencies without a rate, whose goals aren't. */
  unconverted: string[];
  reached: number;
  /** What the deadlines ahead need each month; null when no counted goal has one. */
  monthlyCents: number | null;
  /** Currencies without a rate that a deadline ahead is in: `monthlyCents` is too low. */
  monthlyUnconverted: string[];
}

/**
 * All goals together: what they have, what they want, and what their deadlines
 * need each month. Each goal is worked out in its own currency and then
 * converted, at `rates` (units of `home` per unit).
 */
export function goalTotals(
  goals: readonly (GoalAmounts & { currency: string })[],
  now: Date,
  home: string,
  rates: Readonly<Record<string, number>>,
): GoalTotals {
  const missing = new Set<string>();
  const monthlyMissing = new Set<string>();
  const totals = { savedCents: 0, targetCents: 0, counted: 0, reached: 0 };
  let monthlyCents: number | null = null;
  for (const g of goals) {
    const pace = goalPace(g, now);
    if (pace.done) totals.reached += 1;
    const target = centsInHome(g.targetCents, g.currency, rates, home);
    const saved = centsInHome(g.savedCents, g.currency, rates, home);
    if (target === null || saved === null) {
      missing.add(g.currency.toUpperCase());
      if (pace.monthlyCents !== null) monthlyMissing.add(g.currency.toUpperCase());
      continue;
    }
    totals.counted += 1;
    totals.targetCents += target;
    totals.savedCents += saved;
    if (pace.monthlyCents !== null) {
      monthlyCents =
        (monthlyCents ?? 0) + (centsInHome(pace.monthlyCents, g.currency, rates, home) ?? 0);
    }
  }
  return {
    ...totals,
    unconverted: [...missing].sort(),
    monthlyCents,
    monthlyUnconverted: [...monthlyMissing].sort(),
  };
}

/** Whole percent saved, rounded down, and under 100 until the goal is reached. */
export function wholePercent(savedCents: number, targetCents: number): number {
  if (targetCents <= 0) return savedCents > 0 ? 100 : 0;
  const pct = Math.max(0, Math.floor((savedCents * 100) / targetCents));
  return savedCents < targetCents ? Math.min(99, pct) : 100;
}
