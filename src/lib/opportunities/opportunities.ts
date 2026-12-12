import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { goals } from "@/db/schema";
import { syncedHomeRates } from "@/lib/accounts/balances";
import { type CategoryBreakdown, getTopCategoriesThisMonth } from "@/lib/dashboard/summary";
import { goalPace } from "@/lib/goals/pace";
import {
  getSpendingForecast,
  isCompleteForecast,
  type SpendingForecast,
} from "@/lib/predictions/forecast";
import { listSubscriptionsInHome, type SubscriptionInHome } from "@/lib/recurring/list";
import { centsInHome, targetInHome } from "@/lib/transactions/totals";

/**
 * Opportunities are deterministic, data-grounded suggestions — NOT investment
 * advice. Each comes with amounts computed from the user's own numbers, as
 * data rather than text, so the page can hide and convert them like any other.
 *
 * Two kinds say where to save:
 *   1. Subscription overlap — two or more active charges in one category.
 *   2. Overspent category   — a category over its monthly budget.
 * Three say what's ahead, from the forecast:
 *   3. Savings runway       — what the next months add up to.
 *   4. Goal projection      — whether each goal gets there at that rate.
 *   5. Emergency fund       — three to six months of spending.
 *
 * A forecast that leaves out amounts (no exchange rate, unknown currency)
 * would be wrong in either direction, so the last three are skipped then and
 * `forecastGaps` tells the page why they're missing.
 */

export interface CategoryNames {
  nameEn: string;
  nameEs: string;
}

export type Saving = {
  categoryId: number;
  category: CategoryNames;
  /** What it would save in a month, in the home currency. */
  monthlyCents: number;
} /** `partial`: one more in the category has no rate, so it wasn't compared. */ & (
  | { kind: "subscription_overlap"; count: number; partial: boolean }
  /** `atLeast`: some of the spending has no exchange rate, so it is a minimum. */
  | { kind: "category_overspend"; pct: number; atLeast: boolean }
);

export type Outlook =
  | { kind: "savings_runway"; months: number; totalCents: number }
  | {
      kind: "goal_projection";
      goal: { id: number; title: string; emoji: string };
      /** Null when nothing is left over each month, so the goal isn't growing. */
      projection:
        | null
        /** The deadline needs `monthlyCents` more than is left over. */
        | { reaches: false; deadline: Date; monthlyCents: number }
        /**
         * Putting all of `monthlyCents` in gets there by `by`; null when that
         * is more than `GOAL_HORIZON_MONTHS` away.
         */
        | { reaches: true; by: Date | null; monthlyCents: number };
    }
  | { kind: "emergency_gap"; threeMonthsCents: number; sixMonthsCents: number };

export interface OpportunitiesResult {
  /** The home currency: every amount is in it. */
  currency: string;
  /** Largest first. */
  savings: Saving[];
  /** All the savings together; see `savingsTotal`. */
  upToCents: number;
  /** Some saving in the total is a minimum or left a subscription out: not an upper bound. */
  upToPartial: boolean;
  outlook: Outlook[];
  /**
   * What the forecast leaves out. With either one set it is incomplete, and
   * `outlook` is empty. The way out differs: a missing exchange rate arrives
   * by itself; a recurring charge of unknown currency needs detection to
   * find it again.
   */
  forecastGaps: { missingRate: boolean; unknownCurrency: boolean };
  /** Currencies without a rate: goals in them aren't in `outlook`. */
  goalsUnconverted: string[];
}

export async function buildOpportunities(userId: number): Promise<OpportunitiesResult> {
  const forecast = await getSpendingForecast({ userId, horizonMonths: 3 });
  // The rest is read as of the forecast, in its month and its currency.
  const now = new Date(forecast.generatedAt);
  const [topCategories, subscriptions, allGoals] = await Promise.all([
    // Every category, not a shortlist: one over budget can spend little.
    getTopCategoriesThisMonth(userId, 500, 0, { now, home: forecast.currency }),
    listSubscriptionsInHome(userId),
    db.select().from(goals).where(eq(goals.userId, userId)),
  ]);
  // Read either side of a change of home currency, the subscriptions would be
  // in another one than the rest: they wait for the next load.
  const subs = subscriptions.home === forecast.currency ? subscriptions.rows : [];
  const savings = [...overlaps(subs), ...overspends(topCategories)].sort(
    (a, b) => b.monthlyCents - a.monthlyCents,
  );
  const rates = await syncedHomeRates(
    allGoals.map((g) => g.currency),
    forecast.currency,
  );
  const goalsUnconverted = new Set<string>();
  // Compared with what is left over, so in its currency.
  const goalsAtHome = allGoals.flatMap((g) => {
    const targetCents = targetInHome(g.targetCents, g.currency, rates, forecast.currency);
    const savedCents = centsInHome(g.savedCents, g.currency, rates, forecast.currency);
    if (g.savedCents >= g.targetCents) return [];
    if (targetCents === null || savedCents === null) {
      goalsUnconverted.add(g.currency.toUpperCase());
      return [];
    }
    return [{ ...g, targetCents, savedCents }];
  });
  return {
    currency: forecast.currency,
    savings,
    upToCents: savingsTotal(savings),
    upToPartial: savings.some((s) => (s.kind === "subscription_overlap" ? s.partial : s.atLeast)),
    outlook: isCompleteForecast(forecast) ? outlookOf(forecast, goalsAtHome, now) : [],
    forecastGaps: {
      missingRate: forecast.unconverted.length > 0,
      unknownCurrency: forecast.unknownCurrencySubscriptions > 0,
    },
    goalsUnconverted: [...goalsUnconverted].sort(),
  };
}

/**
 * The most all of `savings` could add up to. A category can be both over
 * budget and have overlapping subscriptions; cancelling one also brings the
 * category closer to its budget, so only the larger of the two counts.
 */
export function savingsTotal(savings: readonly Saving[]): number {
  const byCategory = new Map<number, number>();
  for (const s of savings) {
    byCategory.set(s.categoryId, Math.max(byCategory.get(s.categoryId) ?? 0, s.monthlyCents));
  }
  return [...byCategory.values()].reduce((sum, cents) => sum + cents, 0);
}

/** Categories with two or more active subscriptions: dropping the cheapest saves its cost. */
function overlaps(rows: readonly SubscriptionInHome[]): Saving[] {
  const groups = new Map<
    number,
    { category: CategoryNames; monthly: number[]; unpriced: number }
  >();
  for (const s of rows) {
    if (!s.isActive || s.categoryId === null) continue;
    const name = s.categoryNameEn ?? s.categoryNameEs ?? "";
    const group = groups.get(s.categoryId) ?? {
      category: { nameEn: name, nameEs: s.categoryNameEs ?? name },
      monthly: [],
      unpriced: 0,
    };
    // In the home currency: one that can't be converted stays out of the
    // comparison, and the saving says so.
    if (s.homeMonthlyCents === null) group.unpriced++;
    else group.monthly.push(s.homeMonthlyCents);
    groups.set(s.categoryId, group);
  }
  return [...groups].flatMap(([categoryId, { category, monthly, unpriced }]): Saving[] => {
    const monthlyCents = Math.min(...monthly);
    return monthly.length < 2 || monthlyCents <= 0
      ? []
      : [
          {
            kind: "subscription_overlap",
            categoryId,
            category,
            count: monthly.length,
            monthlyCents,
            partial: unpriced > 0,
          },
        ];
  });
}

/** Categories over their budget this month: going back to it saves the difference. */
function overspends(rows: readonly CategoryBreakdown[]): Saving[] {
  return rows.flatMap((c): Saving[] => {
    const budget = c.budgetMonthlyCents ?? 0;
    const over = c.spentCents - budget;
    const atLeast = c.unconverted.length > 0;
    const pct = (over / budget) * 100;
    return budget <= 0 || over <= 0
      ? []
      : [
          {
            kind: "category_overspend",
            categoryId: c.categoryId,
            category: { nameEn: c.nameEn, nameEs: c.nameEs },
            monthlyCents: over,
            // A minimum is rounded down: "at least 8 %" must not be 7.6.
            pct: atLeast ? Math.floor(pct) : Math.round(pct),
            atLeast,
          },
        ];
  });
}

function outlookOf(
  forecast: SpendingForecast,
  allGoals: readonly (typeof goals.$inferSelect)[],
  now: Date,
): Outlook[] {
  const out: Outlook[] = [];
  if (forecast.inputs.trailingMonths > 0) {
    out.push({
      kind: "savings_runway",
      months: forecast.months.length,
      totalCents: forecast.cumulativeNetCents,
    });
  }
  const monthlyNet = forecast.months[0]?.projectedNetCents ?? 0;
  for (const goal of allGoals) {
    const outlook = projectGoal(goal, monthlyNet, now);
    if (outlook) out.push(outlook);
  }
  const monthly = forecast.inputs.avgMonthlyExpenseCents;
  if (monthly > 0) {
    out.push({
      kind: "emergency_gap",
      threeMonthsCents: monthly * 3,
      sixMonthsCents: monthly * 6,
    });
  }
  return out;
}

/** Fifty years: a completion date further out is no date to show. */
export const GOAL_HORIZON_MONTHS = 600;

/**
 * Where a goal gets to if everything left over each month goes into it. One
 * schedule for both answers: what is left over at the end of a month counts on
 * the first of the next, so a deadline gets the contributions of the months
 * that start before it.
 */
export function projectGoal(
  goal: Pick<
    typeof goals.$inferSelect,
    "id" | "title" | "emoji" | "targetCents" | "savedCents" | "deadline"
  >,
  monthlyNetCents: number,
  now: Date,
): Outlook | null {
  const pace = goalPace(goal, now);
  if (pace.done) return null;
  const base = {
    kind: "goal_projection" as const,
    goal: { id: goal.id, title: goal.title, emoji: goal.emoji },
  };
  if (monthlyNetCents <= 0) return { ...base, projection: null };
  const months = Math.ceil(pace.leftCents / monthlyNetCents);
  if (goal.deadline) {
    const fit =
      goal.deadline.getUTCFullYear() * 12 +
      goal.deadline.getUTCMonth() -
      (now.getUTCFullYear() * 12 + now.getUTCMonth());
    if (months > fit) {
      // None fit when the deadline is this month: all of it is short.
      const needed = Math.ceil(pace.leftCents / Math.max(1, fit));
      return {
        ...base,
        projection: {
          reaches: false,
          deadline: goal.deadline,
          monthlyCents: fit > 0 ? needed - monthlyNetCents : pace.leftCents,
        },
      };
    }
  }
  return {
    ...base,
    projection: {
      reaches: true,
      // The first of the month: the 31st plus a month would skip one.
      by:
        months > GOAL_HORIZON_MONTHS
          ? null
          : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1)),
      monthlyCents: monthlyNetCents,
    },
  };
}
