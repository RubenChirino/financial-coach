import type { InvestorProfile } from "@/lib/opportunities/profile-types";
import { horizonTooShort } from "./tiers";
import { BPS } from "./types";

/**
 * How much money to invest now and each month. Pure; `money.ts` loads the
 * inputs. Every step is returned so the sizing card can show the math.
 *
 *   emergency fund = months × average monthly spending
 *   months         = 3, +2 with dependents, +1 for a cautious answer to a
 *                    20% fall, +1 when income varies a lot; at most 6, or
 *                    the user's own number
 *   available      = liquid money − emergency fund − one month of spending
 *                    − goals due within 24 months
 *   deployable     = available × the user's max-deploy share
 *   monthly        = typical monthly surplus × the contribution share
 *
 * Guards stop new money while something comes first; holdings are still
 * shown and rebalanced.
 */

export const EMERGENCY_BASE_MONTHS = 3;
export const MAX_EMERGENCY_MONTHS = 6;
/** Income varying more than this (coefficient of variation) counts as volatile. */
export const VOLATILE_INCOME_CV = 0.25;
/** Months of bank history needed before spending can be estimated. */
export const MIN_MONTHS_OF_DATA = 3;
export const GOAL_RESERVE_MONTHS = 24;
export const DEFAULT_MAX_DEPLOY_BPS = BPS;
export const DEFAULT_CONTRIBUTION_BPS = 5_000;

export type SizingGuard = "insufficient_data" | "horizon_too_short" | "build_emergency_fund_first";
export type EmergencyReason = "dependents" | "cautious" | "volatile_income";

export interface SizingInputs {
  /** Bank and cash accounts in the home currency (investment accounts excluded). */
  liquidCents: number;
  /** Accounts left out because their currency couldn't be converted. */
  unconvertedAccounts: number;
  /** Complete months with bank transactions, of the last six. */
  monthsOfData: number;
  /** Positive. */
  avgMonthlyExpenseCents: number;
  avgMonthlyIncomeCents: number;
  /** Standard deviation / mean of monthly income; null without income. */
  incomeCv: number | null;
  /** Median monthly income minus spending. */
  monthlySurplusCents: number;
  /** Whole targets of goals due within 24 months: that money is needed soon. */
  goalsReserveCents: number;
  goalsReserved: number;
  loanCount: number;
  profile: Pick<InvestorProfile, "dependents" | "riskTolerance" | "horizon"> | null;
  emergencyMonthsOverride: number | null;
  maxDeployBps: number | null;
  monthlyContributionBps: number | null;
}

export interface Sizing {
  guard: SizingGuard | null;
  /** Loans exist: paying a costly one down may beat investing. The app has no rates, so it asks. */
  debtNotice: boolean;
  liquidCents: number;
  unconvertedAccounts: number;
  monthsOfData: number;
  avgMonthlyExpenseCents: number;
  incomeVolatile: boolean;
  emergencyMonths: number;
  emergencyReasons: EmergencyReason[];
  emergencyOverridden: boolean;
  emergencyTargetCents: number;
  /** One month of spending kept on top of the emergency fund. */
  bufferCents: number;
  goalsReserveCents: number;
  goalsReserved: number;
  /** Liquid money above every reserve; negative when short. */
  availableCents: number;
  maxDeployBps: number;
  /** New money to invest now; 0 under a guard. */
  deployableCents: number;
  monthlySurplusCents: number;
  contributionBps: number;
  /** Suggested monthly contribution; 0 under a guard or without a surplus. */
  monthlyContributionCents: number;
}

function emergencyMonths(input: SizingInputs): {
  months: number;
  reasons: EmergencyReason[];
  overridden: boolean;
} {
  if (input.emergencyMonthsOverride !== null && input.emergencyMonthsOverride >= 0) {
    return {
      months: Math.min(24, Math.round(input.emergencyMonthsOverride)),
      reasons: [],
      overridden: true,
    };
  }
  const reasons: EmergencyReason[] = [];
  let months = EMERGENCY_BASE_MONTHS;
  const p = input.profile;
  if (p && p.dependents !== "none") {
    months += 2;
    reasons.push("dependents");
  }
  if (p && (p.riskTolerance === "sell_all" || p.riskTolerance === "sell_some")) {
    months += 1;
    reasons.push("cautious");
  }
  if (input.incomeCv !== null && input.incomeCv > VOLATILE_INCOME_CV) {
    months += 1;
    reasons.push("volatile_income");
  }
  return { months: Math.min(MAX_EMERGENCY_MONTHS, months), reasons, overridden: false };
}

const clampBps = (v: number | null, fallback: number) =>
  v === null || !Number.isFinite(v) ? fallback : Math.max(0, Math.min(BPS, Math.round(v)));

export function computeSizing(input: SizingInputs): Sizing {
  const em = emergencyMonths(input);
  const expense = Math.max(0, Math.round(input.avgMonthlyExpenseCents));
  const emergencyTargetCents = em.months * expense;
  const bufferCents = expense;
  const availableCents =
    input.liquidCents - emergencyTargetCents - bufferCents - input.goalsReserveCents;
  const maxDeployBps = clampBps(input.maxDeployBps, DEFAULT_MAX_DEPLOY_BPS);
  const contributionBps = clampBps(input.monthlyContributionBps, DEFAULT_CONTRIBUTION_BPS);

  let guard: SizingGuard | null = null;
  if (input.monthsOfData < MIN_MONTHS_OF_DATA) guard = "insufficient_data";
  else if (horizonTooShort(input.profile)) guard = "horizon_too_short";
  else if (input.liquidCents < emergencyTargetCents + bufferCents) {
    guard = "build_emergency_fund_first";
  }

  const deployableCents =
    guard === null ? Math.max(0, Math.floor((availableCents * maxDeployBps) / BPS)) : 0;
  const monthlyContributionCents =
    guard === null && input.monthlySurplusCents > 0
      ? Math.floor((input.monthlySurplusCents * contributionBps) / BPS)
      : 0;

  return {
    guard,
    debtNotice: input.loanCount > 0,
    liquidCents: input.liquidCents,
    unconvertedAccounts: input.unconvertedAccounts,
    monthsOfData: input.monthsOfData,
    avgMonthlyExpenseCents: expense,
    incomeVolatile: input.incomeCv !== null && input.incomeCv > VOLATILE_INCOME_CV,
    emergencyMonths: em.months,
    emergencyReasons: em.reasons,
    emergencyOverridden: em.overridden,
    emergencyTargetCents,
    bufferCents,
    goalsReserveCents: input.goalsReserveCents,
    goalsReserved: input.goalsReserved,
    availableCents,
    maxDeployBps,
    deployableCents,
    monthlySurplusCents: input.monthlySurplusCents,
    contributionBps,
    monthlyContributionCents,
  };
}
