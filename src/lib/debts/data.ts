import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, users } from "@/db/schema";
import { converter, homeCurrencyOf } from "@/lib/accounts/balances";
import { getSpendingStats, type SpendingStats } from "@/lib/accounts/spending";
import {
  type Debt,
  isExpensive,
  type PayoffPlan,
  type SuggestionSource,
  simulatePayoff,
  suggestMonthly,
} from "./payoff";

/**
 * The user's debts (accounts of kind `loan`) in the home currency, and the
 * payoff plan for the monthly amount they chose or the suggested one.
 */

export interface DebtView extends Debt {
  currency: string;
  expensive: boolean;
}

export interface DebtPlanView {
  home: string;
  debts: DebtView[];
  totalCents: number;
  expensiveCents: number;
  /** Debts in a currency with no stored rate, left out of every total. */
  unconverted: number;
  monthsOfData: number;
  monthlySurplusCents: number;
  suggestion: { cents: number | null; minimumsCents: number; source: SuggestionSource };
  /** The user's own amount, or null when they follow the suggestion. */
  chosenCents: number | null;
  plan: PayoffPlan | null;
}

export async function loadDebts(
  userId: number,
  home: string,
): Promise<{ debts: DebtView[]; unconverted: number }> {
  const rows = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      balanceCents: accounts.balanceCents,
      currency: accounts.currency,
      rateBps: accounts.debtRateBps,
      minPaymentCents: accounts.debtMinPaymentCents,
    })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.kind, "loan")))
    .orderBy(accounts.id);
  const convert = await converter(
    rows.map((r) => r.currency),
    home,
  );
  const debts: DebtView[] = [];
  let unconverted = 0;
  for (const r of rows) {
    // Debts are stored negative; a zero or positive balance is paid off.
    const owed = convert(Math.max(0, -r.balanceCents), r.currency);
    const min = r.minPaymentCents === null ? null : convert(r.minPaymentCents, r.currency);
    if (owed === null) {
      unconverted += 1;
      continue;
    }
    if (owed <= 0) continue;
    debts.push({
      id: r.id,
      name: r.name,
      balanceCents: owed,
      rateBps: r.rateBps,
      minPaymentCents: min,
      currency: r.currency.toUpperCase(),
      expensive: isExpensive({ rateBps: r.rateBps }),
    });
  }
  return { debts, unconverted };
}

/** `home` and `stats` can be passed in when the caller already has them. */
export async function getDebtPlan(
  userId: number,
  given: { home?: string; stats?: SpendingStats } = {},
): Promise<DebtPlanView> {
  const home = given.home ?? (await homeCurrencyOf(userId));
  const [{ debts, unconverted }, stats, [user]] = await Promise.all([
    loadDebts(userId, home),
    given.stats ?? getSpendingStats(userId),
    db.select({ chosen: users.debtPlanMonthlyCents }).from(users).where(eq(users.id, userId)),
  ]);
  // A surplus from months with gaps (amounts without an exchange rate) may
  // skip a costly month: suggest from the minimums instead of from it.
  const suggestion = suggestMonthly(
    debts,
    stats.monthsUnconverted > 0 ? 0 : stats.monthlySurplusCents,
  );
  const chosenCents = user?.chosen ?? null;
  const monthly = chosenCents ?? suggestion.cents;
  return {
    home,
    debts,
    totalCents: debts.reduce((s, d) => s + d.balanceCents, 0),
    expensiveCents: debts.filter((d) => d.expensive).reduce((s, d) => s + d.balanceCents, 0),
    unconverted,
    monthsOfData: stats.monthsOfData,
    monthlySurplusCents: stats.monthlySurplusCents,
    suggestion,
    chosenCents,
    plan: debts.length > 0 && monthly !== null ? simulatePayoff(debts, monthly) : null,
  };
}
