import { redirect } from "next/navigation";
import { getMessages } from "next-intl/server";
import { PageMessages } from "@/components/page-messages";
import { homeCurrencyOf, syncedHomeRates } from "@/lib/accounts/balances";
import { getSpendingStats } from "@/lib/accounts/spending";
import { getCurrentSession } from "@/lib/auth/session";
import { listGoalsAction } from "@/lib/goals/actions";
import { goalTotals } from "@/lib/goals/pace";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { GoalsView } from "./goals-view";

export const dynamic = "force-dynamic";

export default async function GoalsPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");

  const now = new Date();
  const [messages, goals, locale, currency] = await Promise.all([
    getMessages(),
    listGoalsAction(),
    getLocale(),
    homeCurrencyOf(session.userId),
  ]);
  // Only the deadlines' pace uses it, so only when one is ahead. The goals
  // don't need it: without it they show, and the pace says it's unknown.
  // Neither while a deadline's goal can't be converted: there is nothing to compare.
  const rates = await syncedHomeRates(
    goals.map((g) => g.currency),
    currency,
  );
  const totals = goalTotals(goals, now, currency, rates);
  const paced = totals.monthlyCents !== null && totals.monthlyUnconverted.length === 0;
  const stats = paced
    ? await getSpendingStats(session.userId, { now, home: currency }).catch((err: unknown) => {
        console.warn("goals: savings estimate failed", err instanceof Error ? err.name : "error");
        return null;
      })
    : null;

  return (
    <PageMessages messages={{ goals: messages.goals }}>
      <div className="mx-auto max-w-6xl">
        <GoalsView
          goals={goals}
          totals={totals}
          now={now}
          usual={
            stats && {
              cents: stats.monthsOfData === 0 ? null : stats.monthlySurplusCents,
              monthsUsed: stats.monthsOfData,
              monthsMissing: stats.monthsUnconverted,
            }
          }
          currency={currency}
          intlLocale={intlLocaleFor(locale)}
          readOnly={session.isGuest === true}
        />
      </div>
    </PageMessages>
  );
}
