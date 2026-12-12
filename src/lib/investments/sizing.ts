import type { AccountPurpose } from "@/db/schema";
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
 *   reserve        = the emergency fund, or more when the user has set
 *                    more aside in accounts marked as the emergency fund
 *   available      = liquid money − reserve − one month of spending
 *                    − goals due within 24 months
 *   deployable     = available × the user's max-deploy share
 *   monthly        = (typical monthly surplus − the debt plan's payment)
 *                    × the contribution share
 *
 * Either share can be a fixed amount instead (dynamic vs fixed). A fixed
 * amount never goes past what's there: the available money, or the surplus
 * left after debts.
 *
 * The user can type their monthly spending and income instead of the
 * estimates (a new account has no history; an odd month can skew it). Typed
 * spending also lifts the "not enough history" guard. The surplus is then
 * income − spending, with each side typed or estimated; it stays unknown
 * (no monthly amount) while income has neither a typed value nor history.
 *
 * Guards stop new money while something comes first; holdings are still
 * shown and rebalanced. Expensive debt (see `@/lib/debts/payoff`) comes
 * before everything: paying it beats what investing is likely to earn.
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

export type SizingGuard =
  | "pay_debt_first"
  | "insufficient_data"
  | "horizon_too_short"
  | "build_emergency_fund_first";
export type EmergencyReason = "dependents" | "cautious" | "volatile_income";

/** The user's debts in the home currency. */
export interface DebtSummary {
  count: number;
  /** What is owed, positive. */
  totalCents: number;
  /** Owed on debts at 6%/year or more, or with no rate entered. */
  expensiveCents: number;
  /** What the payoff plan puts toward debts each month. */
  monthlyPaymentCents: number;
}

export const NO_DEBTS: DebtSummary = {
  count: 0,
  totalCents: 0,
  expensiveCents: 0,
  monthlyPaymentCents: 0,
};

export interface SizingInputs {
  /** Bank and cash accounts in the home currency (investment accounts excluded). */
  liquidCents: number;
  /** The same money by what it's for; sums to `liquidCents`. */
  byPurpose: Record<AccountPurpose, number>;
  /** Accounts left out because their currency couldn't be converted. */
  unconvertedAccounts: number;
  /** Complete months with bank transactions, of the last six. */
  monthsOfData: number;
  /** Months left out of the estimates because an amount had no exchange rate. */
  monthsUnconverted: number;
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
  /** Goals due then in a currency without a rate: not in the reserve, so it is too low. */
  goalsUnconverted: number;
  debts: DebtSummary;
  profile: Pick<InvestorProfile, "dependents" | "riskTolerance" | "horizon"> | null;
  emergencyMonthsOverride: number | null;
  maxDeployBps: number | null;
  monthlyContributionBps: number | null;
  /** Typed monthly spending in the home currency; null uses the estimate. */
  monthlyExpenseOverrideCents: number | null;
  /** Typed monthly income in the home currency; null uses the estimate. */
  monthlyIncomeOverrideCents: number | null;
  /** A fixed amount to invest now instead of `maxDeployBps`; null uses the share. */
  deployFixedCents: number | null;
  /** A fixed monthly amount instead of `monthlyContributionBps`; null uses the share. */
  contributionFixedCents: number | null;
}

/** What the history still decides, the one to type first leading. */
export type HistoryEstimate = "spending" | "income" | "emergency_months";

export interface Sizing {
  guard: SizingGuard | null;
  /** Only cheap debts: investing can go ahead, keeping their payments. */
  debtNotice: boolean;
  debts: DebtSummary;
  liquidCents: number;
  byPurpose: Record<AccountPurpose, number>;
  unconvertedAccounts: number;
  monthsOfData: number;
  /** Months left out of the history, as in `SizingInputs`. */
  monthsUnconverted: number;
  /**
   * With months left out, the first estimate that rests on the rest of the
   * history; whoever shows these figures says so. Null when no month is left
   * out or all three are typed: the emergency months depend on how steady
   * income was, even with both amounts typed.
   */
  incompleteEstimate: HistoryEstimate | null;
  avgMonthlyExpenseCents: number;
  /** The spending above is the one the user typed. */
  expenseOverridden: boolean;
  incomeOverridden: boolean;
  incomeVolatile: boolean;
  emergencyMonths: number;
  emergencyReasons: EmergencyReason[];
  emergencyOverridden: boolean;
  emergencyTargetCents: number;
  /** What is kept for emergencies: the target, or what the user set aside if more. */
  emergencyReserveCents: number;
  /** One month of spending kept on top of the emergency fund. */
  bufferCents: number;
  goalsReserveCents: number;
  goalsReserved: number;
  /** As in `SizingInputs`. */
  goalsUnconverted: number;
  /** Liquid money above every reserve; negative when short. */
  availableCents: number;
  maxDeployBps: number;
  /** The fixed amount asked for, when set; `maxDeployBps` then isn't used. */
  deployFixedCents: number | null;
  /** The fixed amount was cut down to the money available. */
  deployCapped: boolean;
  /** New money to invest now; 0 under a guard. */
  deployableCents: number;
  monthlySurplusCents: number;
  /** False while income has neither a typed value nor enough history: no monthly amount. */
  surplusKnown: boolean;
  /** The surplus left after the debt plan's monthly payment. */
  investableSurplusCents: number;
  contributionBps: number;
  /** The fixed monthly amount asked for, when set; `contributionBps` then isn't used. */
  contributionFixedCents: number | null;
  /** The fixed monthly amount was cut down to the surplus left after debts. */
  contributionCapped: boolean;
  /** Suggested monthly contribution; 0 under a guard or without a surplus. */
  monthlyContributionCents: number;
}

function emergencyMonths(input: SizingInputs): {
  months: number;
  reasons: EmergencyReason[];
  overridden: boolean;
  /** No income history could change it: typed, or at the most without it. */
  settled: boolean;
} {
  if (input.emergencyMonthsOverride !== null && input.emergencyMonthsOverride >= 0) {
    return {
      months: Math.min(24, Math.round(input.emergencyMonthsOverride)),
      reasons: [],
      overridden: true,
      settled: true,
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
  const settled = months >= MAX_EMERGENCY_MONTHS;
  if (input.incomeCv !== null && input.incomeCv > VOLATILE_INCOME_CV) {
    months += 1;
    reasons.push("volatile_income");
  }
  return { months: Math.min(MAX_EMERGENCY_MONTHS, months), reasons, overridden: false, settled };
}

const clampBps = (v: number | null, fallback: number) =>
  v === null || !Number.isFinite(v) ? fallback : Math.max(0, Math.min(BPS, Math.round(v)));

function guardFor(input: SizingInputs, emergencyNeedCents: number): SizingGuard | null {
  // Debt first: it needs no history to know it costs more than investing earns.
  if (input.debts.expensiveCents > 0) return "pay_debt_first";
  if (
    input.monthsOfData < MIN_MONTHS_OF_DATA &&
    overrideOf(input.monthlyExpenseOverrideCents) === null
  ) {
    return "insufficient_data";
  }
  if (horizonTooShort(input.profile)) return "horizon_too_short";
  if (input.liquidCents < emergencyNeedCents) return "build_emergency_fund_first";
  return null;
}

/** A typed amount, or null when it's missing or not a usable number. */
function overrideOf(cents: number | null): number | null {
  return cents === null || !Number.isFinite(cents) || cents < 0 ? null : Math.round(cents);
}

/** Income − spending, each side typed or estimated; null when income is unknown. */
function monthlySurplus(input: SizingInputs, expense: number): number | null {
  const typedExpense = overrideOf(input.monthlyExpenseOverrideCents);
  const typedIncome = overrideOf(input.monthlyIncomeOverrideCents);
  const history = input.monthsOfData >= MIN_MONTHS_OF_DATA;
  if (typedIncome !== null) return typedIncome - expense;
  if (!history) return typedExpense === null ? input.monthlySurplusCents : null;
  // With history and nothing typed, keep the median of the monthly surpluses.
  if (typedExpense === null) return input.monthlySurplusCents;
  return Math.round(input.avgMonthlyIncomeCents) - expense;
}

function incompleteEstimate(
  input: SizingInputs,
  emergencySettled: boolean,
): HistoryEstimate | null {
  if (input.monthsUnconverted === 0) return null;
  if (overrideOf(input.monthlyExpenseOverrideCents) === null) return "spending";
  // Income from the history only counts once there is enough of it.
  if (
    overrideOf(input.monthlyIncomeOverrideCents) === null &&
    input.monthsOfData >= MIN_MONTHS_OF_DATA
  ) {
    return "income";
  }
  return emergencySettled ? null : "emergency_months";
}

export function computeSizing(input: SizingInputs): Sizing {
  const em = emergencyMonths(input);
  const typedExpense = overrideOf(input.monthlyExpenseOverrideCents);
  const expense = typedExpense ?? Math.max(0, Math.round(input.avgMonthlyExpenseCents));
  const emergencyTargetCents = em.months * expense;
  // Money the user marked as the emergency fund stays there, even past the target.
  const emergencyReserveCents = Math.max(emergencyTargetCents, input.byPurpose.emergency);
  const bufferCents = expense;
  const availableCents =
    input.liquidCents - emergencyReserveCents - bufferCents - input.goalsReserveCents;
  const maxDeployBps = clampBps(input.maxDeployBps, DEFAULT_MAX_DEPLOY_BPS);
  const contributionBps = clampBps(input.monthlyContributionBps, DEFAULT_CONTRIBUTION_BPS);
  const guard = guardFor(input, emergencyTargetCents + bufferCents);
  const surplus = monthlySurplus(input, expense);
  const monthlySurplusCents = surplus ?? 0;
  const investableSurplusCents = monthlySurplusCents - input.debts.monthlyPaymentCents;

  const deployFixedCents = overrideOf(input.deployFixedCents);
  const contributionFixedCents = overrideOf(input.contributionFixedCents);
  const room = Math.max(0, availableCents);
  const monthlyRoom = surplus === null ? 0 : Math.max(0, investableSurplusCents);

  let deployableCents = 0;
  let monthlyContributionCents = 0;
  if (guard === null) {
    deployableCents =
      deployFixedCents !== null
        ? Math.min(deployFixedCents, room)
        : Math.floor((room * maxDeployBps) / BPS);
    monthlyContributionCents =
      contributionFixedCents !== null
        ? Math.min(contributionFixedCents, monthlyRoom)
        : Math.floor((monthlyRoom * contributionBps) / BPS);
  }

  return {
    guard,
    debtNotice: input.debts.count > 0 && input.debts.expensiveCents === 0,
    debts: input.debts,
    liquidCents: input.liquidCents,
    byPurpose: input.byPurpose,
    unconvertedAccounts: input.unconvertedAccounts,
    monthsOfData: input.monthsOfData,
    monthsUnconverted: input.monthsUnconverted,
    incompleteEstimate: incompleteEstimate(input, em.settled),
    avgMonthlyExpenseCents: expense,
    expenseOverridden: typedExpense !== null,
    incomeOverridden: overrideOf(input.monthlyIncomeOverrideCents) !== null,
    incomeVolatile: input.incomeCv !== null && input.incomeCv > VOLATILE_INCOME_CV,
    emergencyMonths: em.months,
    emergencyReasons: em.reasons,
    emergencyOverridden: em.overridden,
    emergencyTargetCents,
    emergencyReserveCents,
    bufferCents,
    goalsReserveCents: input.goalsReserveCents,
    goalsReserved: input.goalsReserved,
    goalsUnconverted: input.goalsUnconverted,
    availableCents,
    maxDeployBps,
    deployFixedCents,
    deployCapped: guard === null && deployFixedCents !== null && deployFixedCents > room,
    deployableCents,
    monthlySurplusCents,
    surplusKnown: surplus !== null,
    investableSurplusCents,
    contributionBps,
    contributionFixedCents,
    contributionCapped:
      guard === null && contributionFixedCents !== null && contributionFixedCents > monthlyRoom,
    monthlyContributionCents,
  };
}
