import { monthRange } from "@/lib/dates";

export interface NetWorthChangeInput {
  /**
   * Daily net-worth snapshots (home currency), oldest first. `complete: false`
   * marks a day missing a balance that had no exchange rate.
   */
  points: { date: string; netCents: number; complete?: boolean }[];
  /** Net worth now. */
  totalCents: number;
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
 * the same estimate the sparkline falls back to. Returns null when there is
 * no baseline, when it is zero, where a percentage means nothing, or when
 * the baseline snapshot is incomplete: a complete total today says nothing
 * about whether that day's balances could all be converted.
 */
export function netWorthChangeVsLastMonth(input: NetWorthChangeInput): number | null {
  const monthStart = monthRange(0, input.now).start.toISOString().slice(0, 10);
  let snapshot: (typeof input.points)[number] | null = null;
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
