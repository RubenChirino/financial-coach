/**
 * Debt payoff planning. Pure and client-safe: amounts are integer cents in
 * one currency (the caller converts), rates are yearly basis points.
 *
 * Policy (user decision, 2026-11-29):
 * - A debt at 6%/year or more, or one whose rate the user didn't enter, is
 *   expensive: no new investing until it is paid. Cheaper debt (a mortgage,
 *   say) only gets a notice.
 * - The plan pays the minimums on every debt and puts the rest on the
 *   highest rate first (avalanche); unknown rates count as the highest.
 * - The suggested monthly amount is half the monthly surplus, never below
 *   the minimum payments. The user can set their own.
 */

export const EXPENSIVE_DEBT_BPS = 600;
/** Planning stops here: past 50 years the plan is reported as never ending. */
export const MAX_PLAN_MONTHS = 600;
const BPS = 10_000;

export interface Debt {
  id: number;
  name: string;
  /** What is owed, positive. */
  balanceCents: number;
  rateBps: number | null;
  minPaymentCents: number | null;
}

export const isExpensive = (d: Pick<Debt, "rateBps">): boolean =>
  d.rateBps === null || d.rateBps >= EXPENSIVE_DEBT_BPS;

/** Avalanche order: unknown rates first, then highest rate, then smallest balance. */
export function payoffOrder<T extends Debt>(debts: readonly T[]): T[] {
  const rank = (d: Debt) => (d.rateBps === null ? Number.POSITIVE_INFINITY : d.rateBps);
  return [...debts].sort(
    (a, b) => rank(b) - rank(a) || a.balanceCents - b.balanceCents || a.id - b.id,
  );
}

export const minimumsOf = (debts: readonly Debt[]): number =>
  debts.reduce((s, d) => s + Math.max(0, Math.min(d.minPaymentCents ?? 0, d.balanceCents)), 0);

export type SuggestionSource = "surplus" | "minimums" | "none";

/** Half the monthly surplus, never below the minimums; the minimums without a surplus. */
export function suggestMonthly(
  debts: readonly Debt[],
  monthlySurplusCents: number,
): { cents: number | null; minimumsCents: number; source: SuggestionSource } {
  const minimumsCents = minimumsOf(debts);
  const half = monthlySurplusCents > 0 ? Math.round(monthlySurplusCents / 2) : 0;
  if (half > 0) return { cents: Math.max(half, minimumsCents), minimumsCents, source: "surplus" };
  if (minimumsCents > 0) return { cents: minimumsCents, minimumsCents, source: "minimums" };
  return { cents: null, minimumsCents, source: "none" };
}

export interface DebtPayoff {
  id: number;
  /** Months until this debt reaches zero; null when the plan never gets there. */
  months: number | null;
  interestCents: number;
}

export interface PayoffPlan {
  monthlyCents: number;
  /** Months until every debt is paid; null when the amount never gets there. */
  months: number | null;
  totalInterestCents: number;
  /** The amount doesn't cover the minimum payments. */
  belowMinimums: boolean;
  /** Some debt has no rate, so its interest is left out of the totals. */
  rateUnknown: boolean;
  debts: DebtPayoff[];
  /** Total still owed at the end of each month, from month 0; at most 61 points. */
  balancePoints: number[];
  /** The same months split by debt, for a stacked chart. */
  owedPoints: OwedPoint[];
}

export interface OwedPoint {
  /** Months from now. */
  month: number;
  /** What is still owed on each debt, in the order of `debts`. */
  owedCents: number[];
}

/** At most `max` evenly spaced points, always with the first and the last. */
function thin<T>(points: readonly T[], max = 61): T[] {
  if (points.length <= max) return [...points];
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)] as T);
}

/** Adds a month of interest to every debt still owed. */
function accrue(order: readonly Debt[], left: Map<number, number>, interest: Map<number, number>) {
  for (const d of order) {
    const owed = left.get(d.id) ?? 0;
    if (owed <= 0 || d.rateBps === null) continue;
    const accrued = Math.round((owed * d.rateBps) / BPS / 12);
    left.set(d.id, owed + accrued);
    interest.set(d.id, (interest.get(d.id) ?? 0) + accrued);
  }
}

/** Pays each debt up to `cap(d)` in order while the cash lasts; returns what's left. */
function payInOrder(
  order: readonly Debt[],
  left: Map<number, number>,
  cash: number,
  cap: (d: Debt) => number,
): number {
  let rest = cash;
  for (const d of order) {
    if (rest <= 0) break;
    const owed = left.get(d.id) ?? 0;
    const pay = Math.min(owed, Math.max(0, cap(d)), rest);
    left.set(d.id, owed - pay);
    rest -= pay;
  }
  return rest;
}

/**
 * Month by month: interest accrues, every debt gets its minimum (in payoff
 * order while the money lasts), then the rest goes to the first debt in the
 * order. Money freed by a paid-off debt rolls into the next one.
 */
export function simulatePayoff(debts: readonly Debt[], monthlyCents: number): PayoffPlan {
  const order = payoffOrder(debts.filter((d) => d.balanceCents > 0));
  const left = new Map(order.map((d) => [d.id, d.balanceCents]));
  const interest = new Map(order.map((d) => [d.id, 0]));
  const doneAt = new Map<number, number>();
  const budget = Math.max(0, Math.round(monthlyCents));
  const total = () => [...left.values()].reduce((s, v) => s + v, 0);
  const owedNow = () => order.map((d) => Math.max(0, left.get(d.id) ?? 0));
  const points = [total()];
  const owed: OwedPoint[] = [{ month: 0, owedCents: owedNow() }];
  let month = 0;
  let stalled = 0;

  while (total() > 0 && month < MAX_PLAN_MONTHS && stalled < 12) {
    month += 1;
    const before = points[points.length - 1] ?? 0;
    accrue(order, left, interest);
    const rest = payInOrder(order, left, budget, (d) => d.minPaymentCents ?? 0);
    payInOrder(order, left, rest, () => Number.POSITIVE_INFINITY);
    for (const d of order) {
      if (!doneAt.has(d.id) && (left.get(d.id) ?? 0) <= 0) doneAt.set(d.id, month);
    }
    const now = total();
    points.push(now);
    owed.push({ month, owedCents: owedNow() });
    // A year without progress means the payment doesn't beat the interest.
    stalled = now >= before ? stalled + 1 : 0;
  }

  const finished = total() <= 0;
  return {
    monthlyCents: budget,
    months: finished ? month : null,
    totalInterestCents: [...interest.values()].reduce((s, v) => s + v, 0),
    belowMinimums: budget < minimumsOf(order),
    rateUnknown: order.some((d) => d.rateBps === null),
    debts: order.map((d) => ({
      id: d.id,
      months: doneAt.get(d.id) ?? null,
      interestCents: interest.get(d.id) ?? 0,
    })),
    balancePoints: thin(points),
    owedPoints: thin(owed),
  };
}
