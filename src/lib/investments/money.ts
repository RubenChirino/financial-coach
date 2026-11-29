import "server-only";

import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, goals } from "@/db/schema";
import { getMonthSummaries } from "@/lib/dashboard/summary";
import type { InvestorProfile } from "@/lib/opportunities/profile-types";
import { mean, median, stdDev } from "@/lib/stats";
import { loadFxTable } from "./fx";
import { GOAL_RESERVE_MONTHS, type SizingInputs } from "./sizing";

/**
 * The money side of sizing, read from the rest of the app: liquid balances,
 * spending, goals and loans. Reads only; nothing here calls the network, so
 * a currency without a stored rate is left out and counted.
 */

/** Account kinds that hold spendable money. Investment accounts are the ledger's job. */
const LIQUID_KINDS = ["bank", "cash"] as const;
const HISTORY_MONTHS = 6;

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface LiquidBalance {
  cents: number;
  accounts: number;
  unconverted: number;
  currencies: string[];
}

/**
 * Bank and cash balances converted to the home currency at the latest stored
 * rate. `getAccountsTotal` sums without converting; this one doesn't.
 */
export async function getLiquidBalance(userId: number, home: string): Promise<LiquidBalance> {
  const rows = await db
    .select({ balanceCents: accounts.balanceCents, currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), inArray(accounts.kind, [...LIQUID_KINDS])));
  const currencies = [...new Set(rows.map((r) => r.currency.toUpperCase()))];
  const today = todayUtc();
  const foreign = currencies.filter((c) => c !== home);
  const fx = foreign.length > 0 ? await loadFxTable([home, ...foreign]) : null;
  let cents = 0;
  let unconverted = 0;
  for (const r of rows) {
    const ccy = r.currency.toUpperCase();
    if (ccy === home) {
      cents += r.balanceCents;
      continue;
    }
    const rate = fx?.rate(ccy, home, today);
    if (!rate) {
      unconverted += 1;
      continue;
    }
    cents += Math.round(r.balanceCents * rate.rate);
  }
  return { cents, accounts: rows.length, unconverted, currencies };
}

export async function countLoans(userId: number): Promise<number> {
  return db.$count(accounts, and(eq(accounts.userId, userId), eq(accounts.kind, "loan")));
}

export interface SpendingStats {
  monthsOfData: number;
  avgMonthlyExpenseCents: number;
  avgMonthlyIncomeCents: number;
  incomeCv: number | null;
  monthlySurplusCents: number;
}

/** Income and spending over the last six complete months that have transactions. */
export async function getSpendingStats(userId: number): Promise<SpendingStats> {
  const months = (await getMonthSummaries(userId, -HISTORY_MONTHS, -1)).filter(
    (m) => m.txCount > 0,
  );
  const incomes = months.map((m) => m.incomeCents);
  const avgIncome = mean(incomes);
  return {
    monthsOfData: months.length,
    avgMonthlyExpenseCents: Math.round(mean(months.map((m) => -m.expenseCents))),
    avgMonthlyIncomeCents: Math.round(avgIncome),
    incomeCv: months.length >= 2 && avgIncome > 0 ? stdDev(incomes) / avgIncome : null,
    monthlySurplusCents: months.length > 0 ? Math.round(median(months.map((m) => m.netCents))) : 0,
  };
}

/** Goals with a deadline in the next 24 months keep their whole target out of investing. */
export async function getGoalsReserve(
  userId: number,
  now = Date.now(),
): Promise<{ cents: number; count: number }> {
  const until = new Date(now);
  until.setUTCMonth(until.getUTCMonth() + GOAL_RESERVE_MONTHS);
  const rows = await db
    .select({ targetCents: goals.targetCents })
    .from(goals)
    .where(
      and(eq(goals.userId, userId), gte(goals.deadline, new Date(now)), lte(goals.deadline, until)),
    );
  return { cents: rows.reduce((s, r) => s + Math.max(0, r.targetCents), 0), count: rows.length };
}

export interface SizingSettings {
  emergencyMonthsOverride: number | null;
  maxDeployBps: number | null;
  monthlyContributionBps: number | null;
}

export async function loadSizingInputs(
  userId: number,
  home: string,
  profile: Pick<InvestorProfile, "dependents" | "riskTolerance" | "horizon"> | null,
  settings: SizingSettings,
): Promise<SizingInputs> {
  const [liquid, spending, reserve, loans] = await Promise.all([
    getLiquidBalance(userId, home),
    getSpendingStats(userId),
    getGoalsReserve(userId),
    countLoans(userId),
  ]);
  return {
    liquidCents: liquid.cents,
    unconvertedAccounts: liquid.unconverted,
    ...spending,
    goalsReserveCents: reserve.cents,
    goalsReserved: reserve.count,
    loanCount: loans,
    profile,
    ...settings,
  };
}
