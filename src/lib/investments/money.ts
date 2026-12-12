import "server-only";

import { and, eq, gte, lte } from "drizzle-orm";
import { db } from "@/db/client";
import { type AccountPurpose, goals, type InvestSettingsRow } from "@/db/schema";
import { getMoneyByPurpose, syncedHomeRates } from "@/lib/accounts/balances";
import { getSpendingStats } from "@/lib/accounts/spending";
import { getDebtPlan } from "@/lib/debts/data";
import type { InvestorProfile } from "@/lib/opportunities/profile-types";
import { centsInHome } from "@/lib/transactions/totals";
import { type DebtSummary, GOAL_RESERVE_MONTHS, type SizingInputs } from "./sizing";

export { getSpendingStats, type SpendingStats } from "@/lib/accounts/spending";

/**
 * The money side of sizing, read from the rest of the app: liquid balances
 * by purpose, spending, goals and debts. Reads only; nothing here calls the
 * network, so a currency without a stored rate is left out and counted.
 */

export interface LiquidBalance {
  cents: number;
  byPurpose: Record<AccountPurpose, number>;
  accounts: number;
  unconverted: number;
  currencies: string[];
}

/**
 * Bank and cash balances (investment accounts are the ledger's job),
 * converted to the home currency at the latest stored rate.
 * `getAccountsTotal` sums without converting; this one doesn't.
 */
export async function getLiquidBalance(userId: number, home: string): Promise<LiquidBalance> {
  const m = await getMoneyByPurpose(userId, home);
  return {
    cents: m.totalCents,
    byPurpose: m.byPurpose,
    accounts: m.accounts,
    unconverted: m.unconverted,
    currencies: m.currencies,
  };
}

/**
 * Goals with a deadline in the next 24 months keep their whole target out of
 * investing, in the home currency. `unconverted` counts those in a currency
 * without a rate, which can't be kept out.
 */
export async function getGoalsReserve(
  userId: number,
  home: string,
  now = Date.now(),
): Promise<{ cents: number; count: number; unconverted: number }> {
  const until = new Date(now);
  until.setUTCMonth(until.getUTCMonth() + GOAL_RESERVE_MONTHS);
  const rows = await db
    .select({ targetCents: goals.targetCents, currency: goals.currency })
    .from(goals)
    .where(
      and(eq(goals.userId, userId), gte(goals.deadline, new Date(now)), lte(goals.deadline, until)),
    );
  const rates = await syncedHomeRates(
    rows.map((r) => r.currency),
    home,
  );
  const targets = rows
    .map((r) => centsInHome(Math.max(0, r.targetCents), r.currency, rates, home))
    .filter((cents) => cents !== null);
  return {
    cents: targets.reduce((s, cents) => s + cents, 0),
    count: targets.length,
    unconverted: rows.length - targets.length,
  };
}

export interface SizingSettings {
  emergencyMonthsOverride: number | null;
  maxDeployBps: number | null;
  monthlyContributionBps: number | null;
  monthlyExpenseOverrideCents: number | null;
  monthlyIncomeOverrideCents: number | null;
  deployFixedCents: number | null;
  contributionFixedCents: number | null;
}

/**
 * The saved settings sizing reads. Typed amounts (spending, income, fixed
 * amounts to invest) count only in
 * the currency they were typed in: after a home-currency change they'd be
 * wrong by the exchange rate, so the estimates take over until retyped.
 */
export function sizingSettingsOf(row: InvestSettingsRow | null, home: string): SizingSettings {
  const sameCurrency = row?.moneyOverridesCurrency === home;
  return {
    emergencyMonthsOverride: row?.emergencyMonthsOverride ?? null,
    maxDeployBps: row?.maxDeployBps ?? null,
    monthlyContributionBps: row?.monthlyContributionBps ?? null,
    monthlyExpenseOverrideCents: sameCurrency ? (row?.monthlyExpenseOverrideCents ?? null) : null,
    monthlyIncomeOverrideCents: sameCurrency ? (row?.monthlyIncomeOverrideCents ?? null) : null,
    deployFixedCents: sameCurrency ? (row?.deployFixedCents ?? null) : null,
    contributionFixedCents: sameCurrency ? (row?.monthlyContributionFixedCents ?? null) : null,
  };
}

export async function loadSizingInputs(
  userId: number,
  home: string,
  profile: Pick<InvestorProfile, "dependents" | "riskTolerance" | "horizon"> | null,
  settings: SizingSettings,
): Promise<SizingInputs> {
  const [liquid, spending, reserve] = await Promise.all([
    getLiquidBalance(userId, home),
    getSpendingStats(userId),
    getGoalsReserve(userId, home),
  ]);
  const plan = await getDebtPlan(userId, { home, stats: spending });
  const debts: DebtSummary = {
    count: plan.debts.length,
    totalCents: plan.totalCents,
    expensiveCents: plan.expensiveCents,
    monthlyPaymentCents: plan.plan?.monthlyCents ?? 0,
  };
  return {
    liquidCents: liquid.cents,
    byPurpose: liquid.byPurpose,
    unconvertedAccounts: liquid.unconverted + plan.unconverted,
    ...spending,
    goalsReserveCents: reserve.cents,
    goalsReserved: reserve.count,
    goalsUnconverted: reserve.unconverted,
    debts,
    profile,
    ...settings,
  };
}
