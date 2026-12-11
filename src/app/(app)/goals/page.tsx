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
    getSpendingStats(session.userId),
  ]);

  return (
    <PageMessages messages={{ goals: messages.goals }}>
      <div className="mx-auto max-w-6xl">
        <GoalsView
          goals={goals}
          now={new Date()}
          usual={
            stats.monthsOfData === 0
              ? null
              : { cents: stats.monthlySurplusCents, monthsMissing: stats.monthsUnconverted }
          }
          currency={currency}
          intlLocale={intlLocaleFor(locale)}
          readOnly={session.isGuest === true}
        />
      </div>
    </PageMessages>
  );
}
