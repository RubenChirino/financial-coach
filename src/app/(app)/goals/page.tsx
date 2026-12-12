import { redirect } from "next/navigation";
import { getMessages } from "next-intl/server";
import { PageMessages } from "@/components/page-messages";
import { homeCurrencyOf } from "@/lib/accounts/balances";
import { getSpendingStats } from "@/lib/accounts/spending";
import { getCurrentSession } from "@/lib/auth/session";
import { listGoalsAction } from "@/lib/goals/actions";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { GoalsView } from "./goals-view";

export const dynamic = "force-dynamic";

export default async function GoalsPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");

  const [messages, goals, locale, currency, stats] = await Promise.all([
    getMessages(),
    listGoalsAction(),
    getLocale(),
    homeCurrencyOf(session.userId),
    // The goals don't need it: without it they show, and the pace says it's unknown.
    getSpendingStats(session.userId).catch((err: unknown) => {
      console.warn("goals: savings estimate failed", err instanceof Error ? err.name : "error");
      return null;
    }),
  ]);

  return (
    <PageMessages messages={{ goals: messages.goals }}>
      <div className="mx-auto max-w-6xl">
        <GoalsView
          goals={goals}
          now={new Date()}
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
