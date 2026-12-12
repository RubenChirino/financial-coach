import "server-only";

import { getDailyCumulativeSpend } from "@/lib/accounts/spending";
import { savedThisMonth } from "@/lib/dashboard/saving";
import { getTopCategoriesByMonth, type MonthSummary } from "@/lib/dashboard/summary";
import type { UnifiedPoint } from "@/lib/networth/breakdown";
import {
  isCompleteTotal,
  listSubscriptionsInHome,
  subscriptionsTotalsOf,
} from "@/lib/recurring/list";
import { biggestDay, netWorthOver, recapMonthOffset, topWithBefore } from "./recap";

/**
 * The monthly recap: the latest finished month with transactions, in the home
 * currency. It is built from what Home already read (`months`, oldest first,
 * the last one at `lastOffset`; the net-worth line), plus that month's
 * categories and daily spending. Null when no month has finished yet. A part
 * that can't be computed in full is null and its slide is left out.
 */
export async function getMonthlyRecap(
  userId: number,
  locale: "es" | "en",
  input: {
    months: readonly MonthSummary[];
    lastOffset: number;
    /** The clock Home read `months` by, so the rest is of the same months. */
    now?: Date;
    /** Null when the line can't be trusted (a balance or the portfolio is missing). */
    worth: { points: readonly UnifiedPoint[]; knownFrom: string | null } | null;
  },
) {
  const offset = recapMonthOffset(input.months, input.lastOffset);
  if (offset === null) return null;
  const at = input.months.length - 1 - (input.lastOffset - offset);
  const month = input.months[at] as MonthSummary;
  const before = input.months[at - 1];

  const clock = input.now ?? new Date();
  const home = month.currency;
  const [byMonth, current, previous, subs] = await Promise.all([
    getTopCategoriesByMonth(userId, offset - 1, offset, 200, { now: clock, home }),
    getDailyCumulativeSpend(userId, offset, clock, { home }),
    getDailyCumulativeSpend(userId, offset - 1, clock, { home }),
    listSubscriptionsInHome(userId),
  ]);
  // Home's months were read a moment earlier. Reads that ran past midnight at
  // a month's end, or after the home currency changed, describe something
  // else: no recap this time rather than one that mixes them.
  const sameMonths = current.month === month.month && (!before || previous.month === before.month);
  const sameCurrency = [current.currency, previous.currency, subs.home].every(
    (c) => c === month.currency,
  );
  if (!sameMonths || !sameCurrency) return null;
  const list = (label: string) =>
    (byMonth.get(label) ?? []).map((c) => ({
      key: c.slug,
      name: locale === "es" ? c.nameEs : c.nameEn,
      spentCents: c.spentCents,
    }));
  const now = list(month.month);
  // A category with money left out may rank too low, so there is no ranking.
  const ranked =
    current.unconverted.length === 0 &&
    (byMonth.get(month.month) ?? []).every((c) => c.unconverted.length === 0);
  // Comparing with a month that left money out would invent a rise.
  const comparable =
    before && before.txCount > 0 && before.unconverted.length + month.unconverted.length === 0;
  const totals = subscriptionsTotalsOf(subs.rows);
  return {
    month: month.month,
    incomeCents: month.incomeCents,
    spentCents: Math.abs(month.expenseCents),
    /** Null while one of the month's currencies has no rate. */
    savedCents: savedThisMonth(month),
    unconverted: month.unconverted,
    categories: now,
    /** Empty when some spending has no rate. */
    top: ranked
      ? topWithBefore(
          now,
          comparable ? new Map(list(before.month).map((c) => [c.key, c.spentCents])) : null,
        )
      : [],
    pace: { current, previous },
    netWorth: input.worth
      ? netWorthOver(month.month, input.worth.points, input.worth.knownFrom)
      : null,
    biggestDay: biggestDay(current),
    /** As they are today, not back then: null when some have no known cost. */
    subscriptions:
      totals.activeCount > 0 && isCompleteTotal(totals)
        ? {
            count: totals.activeCount,
            monthlyCents: totals.monthlyTotalCents,
            /** By each one's cadence: a weekly one isn't twelve months of an average. */
            yearlyCents: totals.yearlyTotalCents,
            top: subs.rows
              .flatMap((s) =>
                s.isActive && s.homeMonthlyCents !== null
                  ? [
                      {
                        key: String(s.id),
                        name: s.merchantName,
                        cents: s.homeMonthlyCents,
                      },
                    ]
                  : [],
              )
              .sort((a, b) => b.cents - a.cents)
              .slice(0, 4),
          }
        : null,
  };
}

export type MonthlyRecap = NonNullable<Awaited<ReturnType<typeof getMonthlyRecap>>>;
