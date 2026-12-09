import { monthRange } from "@/lib/dates";

export interface NetWorthChangeInput {
  /**
   * Daily net-worth snapshots (home currency), oldest first. `complete: false`
   * marks a day that left out a balance it had no exchange rate for.
   */
  points: { date: string; netCents: number; complete?: boolean }[];
  /** Net worth now. */
  totalCents: number;
  /** False when today's total leaves out a balance with no exchange rate. */
  totalComplete?: boolean;
  /**
   * This month's income minus spending so far, in the home currency. Null when
   * some of it could not be converted: then there is no estimate to fall back on.
   */
  thisMonthNetCents: number | null;
  now?: Date;
}

/**
 * How much net worth changed since the end of last month, as a percentage.
 *
 * The baseline is the last snapshot taken before this month started. Without
 * one, it is estimated as today's net worth minus this month's cash flow,
 * the same estimate the sparkline falls back to.
 *
 * Returns null, and the pill stays hidden, whenever the answer would be
 * wrong or meaningless: today's total or the baseline snapshot is missing a
 * balance it couldn't convert, there is no baseline, or it is zero.
 */
export function netWorthChangeVsLastMonth(input: NetWorthChangeInput): number | null {
  if (input.totalComplete === false) return null;
  const monthStart = monthRange(0, input.now).start.toISOString().slice(0, 10);
  let snapshot: NetWorthChangeInput["points"][number] | null = null;
  for (const p of input.points) {
    if (p.date < monthStart) snapshot = p;
    else break;
  }
  if (snapshot?.complete === false) return null;
  let baseline = snapshot?.netCents ?? null;
  if (baseline === null && input.thisMonthNetCents !== null) {
    baseline = input.totalCents - input.thisMonthNetCents;
  }
  if (baseline === null || baseline === 0) return null;
  return ((input.totalCents - baseline) / Math.abs(baseline)) * 100;
}
