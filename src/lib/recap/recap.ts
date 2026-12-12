import type { CumulativeSpend } from "@/lib/accounts/spending";

/** What the month's spending on a category was, and the month before's. */
export interface RecapCategory {
  key: string;
  name: string;
  spentCents: number;
  /** Null when the month before has no transactions to compare with. */
  beforeCents: number | null;
}

/**
 * The top categories with the month before's figure. `before` is null when
 * that month has no transactions; a category missing from it spent nothing.
 */
export function topWithBefore(
  now: readonly { key: string; name: string; spentCents: number }[],
  before: ReadonlyMap<string, number> | null,
  top = 3,
): RecapCategory[] {
  return [...now]
    .filter((c) => c.spentCents > 0)
    .sort((a, b) => b.spentCents - a.spentCents)
    .slice(0, top)
    .map((c) => ({ ...c, beforeCents: before ? (before.get(c.key) ?? 0) : null }));
}

/** Spending per day, from a month's running total. */
export function dailySpend(cumulative: readonly number[]): number[] {
  return cumulative.map((v, i) => v - (cumulative[i - 1] ?? 0));
}

/**
 * The day with the most spending, with every day's total for the chart. Null
 * without spending, or when some of it has no exchange rate: the biggest day
 * could be the one left out.
 */
export function biggestDay(
  spend: Pick<CumulativeSpend, "cumulative" | "unconverted">,
): { day: number; cents: number; daily: number[] } | null {
  if (spend.unconverted.length > 0) return null;
  const daily = dailySpend(spend.cumulative);
  const cents = Math.max(0, ...daily);
  if (cents === 0) return null;
  return { day: daily.indexOf(cents) + 1, cents, daily };
}

/**
 * Net worth from the close of the month before to the month's last day. Null
 * unless every day in between is known and fully converted.
 */
export function netWorthOver(
  month: string,
  points: readonly { date: string; netCents: number; complete: boolean }[],
  knownFrom: string | null,
): { startCents: number; endCents: number; values: number[] } | null {
  const dayOf = (offset: number) => {
    const [y = 0, m = 1] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + offset, 0)).toISOString().slice(0, 10);
  };
  const from = dayOf(0);
  const to = dayOf(1);
  if (knownFrom === null || from < knownFrom) return null;
  const days = points.filter((p) => p.date >= from && p.date <= to);
  const first = days[0];
  const last = days[days.length - 1];
  if (first?.date !== from || last?.date !== to || days.some((p) => !p.complete)) return null;
  // Every day, one apart: the chart gets values only, so a missing day would
  // join its neighbours without showing.
  const DAY_MS = 86_400_000;
  const stepped = days.every(
    (p, i) => i === 0 || Date.parse(p.date) - Date.parse(days[i - 1]?.date ?? "") === DAY_MS,
  );
  if (!stepped) return null;
  return {
    startCents: first.netCents,
    endCents: last.netCents,
    values: days.map((p) => p.netCents),
  };
}

/**
 * Which of `months` the recap covers: the latest finished one with
 * transactions. `lastOffset` is the last month's distance from this month
 * (0 = it is this month, still running). Null when there is none.
 */
export function recapMonthOffset(
  months: readonly { txCount: number }[],
  lastOffset: number,
): number | null {
  for (let i = months.length - 1; i >= 0; i--) {
    const offset = lastOffset - (months.length - 1 - i);
    if (offset < 0 && (months[i]?.txCount ?? 0) > 0) return offset;
  }
  return null;
}
