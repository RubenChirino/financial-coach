import "server-only";

import { getMoneyByPurpose } from "@/lib/accounts/balances";
import { getSpendingStats } from "@/lib/accounts/spending";
import type { ReadAt } from "@/lib/dashboard/summary";
import { getDebtPlan } from "@/lib/debts/data";
import { EXPENSIVE_DEBT_BPS } from "@/lib/debts/payoff";
import { getInterestSummary } from "@/lib/interest/overview";
import { loadSizingInputs, sizingSettingsOf } from "@/lib/investments/money";
import { getInvestSettings } from "@/lib/investments/settings";
import { computeSizing, type HistoryEstimate, type SizingGuard } from "@/lib/investments/sizing";
import type { InvestorProfile } from "@/lib/opportunities/profile";

/**
 * The money picture the coach needs before any investing talk: what the
 * bank and cash accounts are for, what is owed, the payoff plan, and how
 * much the app's own sizing says can be invested. Whole units of the home
 * currency; debts go without their names, which the user typed and may
 * identify someone.
 */

export interface AdvisorMoney {
  byPurpose: { spending: number; emergencyFund: number; savings: number };
  debts: AdvisorDebts | null;
  /** Null when sizing can't be computed (the investments tables are missing). */
  investmentSizing: AdvisorSizing | null;
  /** What bank and cash accounts are expected to earn in interest; null when none has a rate, or it can't be read. */
  interest: AdvisorInterest | null;
}

/**
 * Estimated interest, from the rates the user set and their balances; never
 * added to the balances. Totals in the home currency, never one account's.
 */
export interface AdvisorInterest {
  expectedThisMonth: number;
  expectedNext12Months: number;
  earnedSoFar: number;
  /** Accounts earning interest left out of the totals (no exchange rate). */
  accountsLeftOut?: number;
  /**
   * The money earning interest by what it's for, with its average rate. Not per
   * account: the cloud consent says only aggregated summaries are sent.
   */
  byPurpose: {
    purpose: "spending" | "emergency" | "savings";
    balance: number;
    averageRatePct: number;
  }[];
  page: "/banks";
}

export interface AdvisorDebts {
  total: number;
  /** Owed at `expensiveThresholdPct` a year or more, or at an unknown rate. */
  expensiveTotal: number;
  expensiveThresholdPct: number;
  items: { owed: number; ratePct: number | null; minPayment: number | null; expensive: boolean }[];
  /** The payoff plan, highest rate first; null without a monthly amount. */
  plan: {
    monthlyPayment: number;
    /** "user" when they set the amount, otherwise the app's suggestion. */
    amountSource: "user" | "suggested";
    monthsToPayOff: number | null;
    totalInterest: number;
    belowMinimumPayments: boolean;
  } | null;
  page: "/banks";
}

export interface AdvisorSizing {
  /** Why no new money should be invested yet; null when investing can go ahead. */
  guard: SizingGuard | null;
  emergencyFundMonths: number;
  emergencyFundTarget: number;
  availableToInvestNow: number;
  monthlyContribution: number;
  /**
   * Months left out of the history these figures are estimated from (amounts
   * with no exchange rate). Present only when some are and an estimate is
   * used, as on the sizing card.
   */
  monthsUnconverted?: number;
  /** With `monthsUnconverted`: the first figure taken from that history. */
  incompleteEstimate?: HistoryEstimate;
  /** Goals due soon whose money isn't set aside above (no exchange rate); only when some are. */
  goalsNotSetAside?: number;
  page: "/investments";
}

const units = (cents: number) => Math.round(cents / 100);

export async function advisorMoney(
  userId: number,
  profile: InvestorProfile | null,
  /** The snapshot's own clock and currency, which states one for all of it. */
  at: Required<ReadAt>,
): Promise<AdvisorMoney> {
  const { home } = at;
  const [money, stats] = await Promise.all([
    getMoneyByPurpose(userId, home),
    getSpendingStats(userId, at),
  ]);
  const [plan, interest] = await Promise.all([
    getDebtPlan(userId, { home, stats }),
    interestFor(userId, home, at.now),
  ]);
  return {
    byPurpose: {
      spending: units(money.byPurpose.spending),
      emergencyFund: units(money.byPurpose.emergency),
      savings: units(money.byPurpose.savings),
    },
    debts:
      plan.debts.length === 0
        ? null
        : {
            total: units(plan.totalCents),
            expensiveTotal: units(plan.expensiveCents),
            expensiveThresholdPct: EXPENSIVE_DEBT_BPS / 100,
            items: plan.debts.map((d) => ({
              owed: units(d.balanceCents),
              ratePct: d.rateBps === null ? null : d.rateBps / 100,
              minPayment: d.minPaymentCents === null ? null : units(d.minPaymentCents),
              expensive: d.expensive,
            })),
            plan: plan.plan
              ? {
                  monthlyPayment: units(plan.plan.monthlyCents),
                  amountSource: plan.chosenCents === null ? "suggested" : "user",
                  monthsToPayOff: plan.plan.months,
                  totalInterest: units(plan.plan.totalInterestCents),
                  belowMinimumPayments: plan.plan.belowMinimums,
                }
              : null,
            page: "/banks",
          },
    investmentSizing: await sizingFor(userId, home, profile),
    interest,
  };
}

/** An estimate is not worth losing the coach's answer over, so a failed read leaves it out. */
async function interestFor(
  userId: number,
  home: string,
  now: Date,
): Promise<AdvisorInterest | null> {
  try {
    const interest = await getInterestSummary(userId, home, { now });
    if (!interest) return null;
    return {
      expectedThisMonth: units(interest.thisMonthCents),
      expectedNext12Months: units(interest.next12Cents),
      earnedSoFar: units(interest.totalEarnedCents),
      ...(interest.unconverted > 0 ? { accountsLeftOut: interest.unconverted } : {}),
      byPurpose: interest.byPurpose.map((p) => ({
        purpose: p.purpose,
        balance: units(p.balanceCents),
        averageRatePct: p.rateBps / 100,
      })),
      page: "/banks",
    };
  } catch (err) {
    console.warn(
      "[advisor] interest estimate skipped:",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}

async function sizingFor(
  userId: number,
  home: string,
  profile: InvestorProfile | null,
): Promise<AdvisorSizing | null> {
  try {
    const settings = await getInvestSettings(userId);
    const s = computeSizing(
      await loadSizingInputs(userId, home, profile, sizingSettingsOf(settings, home)),
    );
    return {
      guard: s.guard,
      emergencyFundMonths: s.emergencyMonths,
      emergencyFundTarget: units(s.emergencyTargetCents),
      availableToInvestNow: units(s.deployableCents),
      monthlyContribution: units(s.monthlyContributionCents),
      ...(s.incompleteEstimate !== null
        ? { monthsUnconverted: s.monthsUnconverted, incompleteEstimate: s.incompleteEstimate }
        : {}),
      ...(s.goalsUnconverted > 0 ? { goalsNotSetAside: s.goalsUnconverted } : {}),
      page: "/investments",
    };
  } catch (err) {
    console.warn(
      "[advisor] investment sizing skipped:",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
