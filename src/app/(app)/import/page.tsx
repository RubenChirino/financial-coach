import { redirect } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PageMessages } from "@/components/page-messages";
import { TourButton } from "@/components/tour-button";
import { GlassCard } from "@/components/ui/glass-card";
import { GroupCard } from "@/components/ui/group-card";
import { homeCurrencyOf } from "@/lib/accounts/balances";
import { hasTransactions } from "@/lib/accounts/has-data";
import { listTransactionTargets } from "@/lib/accounts/targets";
import { getCurrentSession } from "@/lib/auth/session";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { APP_TIME_ZONE } from "@/lib/i18n/time-zone";
import { listImportBatches } from "@/lib/import/batches";
import { getTour } from "@/lib/tours";
import { listCategoryOptionsAction } from "@/lib/transactions/actions";
import { cn } from "@/lib/utils";
import { ManualAccountButton } from "../banks/manual-account-button";
import { ImportForm } from "./import-form";
import { ImportHistory } from "./import-history";
import { ManualTransactionForm } from "./manual-transaction-form";
import { SampleDataButton } from "./sample-data-button";

export const dynamic = "force-dynamic";

const EXAMPLE = `date,amount,currency,merchant,description
2026-01-05,-11.99,EUR,Netflix,Netflix Monthly Subscription
2026-01-15,1800.00,EUR,Acme Corp,Salary January 2026`;

const FORMAT_HINTS = ["hintDate", "hintAmount", "hintCurrency", "hintDedupe", "hintAi"] as const;

/**
 * Everything that gets data in without a bank connection: a file, one
 * transaction, an account by hand, or the sample data. The card ids are
 * linked from other screens and from the tour, so they stay.
 */
export default async function ImportPage({
  searchParams,
}: {
  /** `account`: the account to add to, from that account's menu. */
  searchParams?: Promise<{ account?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const { userId } = session;
  const isGuest = session.isGuest === true;

  const [t, messages, locale, batches, categories, txExist, currency, accounts, tour] =
    await Promise.all([
      getTranslations("import"),
      getMessages(),
      getLocale(),
      listImportBatches(userId),
      listCategoryOptionsAction(),
      hasTransactions(userId),
      homeCurrencyOf(userId),
      listTransactionTargets(userId),
      // A guest can't upload: their tour ends on the sample data instead.
      isGuest
        ? getTour("importGuest", [
            {},
            { element: "#import-format-card", side: "bottom" },
            { element: "#import-sample-card", side: "bottom" },
          ])
        : getTour("import", [
            {},
            { element: "#import-format-card", side: "bottom" },
            { element: "#import-upload-card", side: "bottom" },
            { element: "#import-sample-card", side: "top" },
          ]),
    ]);
  // "YYYY-MM-DD" in the app's zone, so a late evening still says today.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE }).format(new Date());

  const asked = Number((await searchParams)?.account);
  const initialAccountId = accounts.find((a) => a.id === asked)?.id ?? null;

  const sample = (
    <StepCard id="import-sample-card" title={t("sampleTitle")} body={t("sampleBody")}>
      <SampleDataButton primary={isGuest} />
    </StepCard>
  );

  return (
    <PageMessages messages={{ import: messages.import }}>
      <div className="mx-auto max-w-6xl">
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="min-w-0 space-y-4">
            {/* The sample data is the only import a guest can run. */}
            {isGuest ? sample : null}
            <StepCard
              id="import-upload-card"
              title={t("uploadTitle")}
              body={t(isGuest ? "uploadGuest" : "uploadBody")}
              action={<TourButton {...tour} />}
            >
              {isGuest ? null : (
                <ImportForm
                  key={initialAccountId}
                  accounts={accounts}
                  initialAccountId={initialAccountId}
                />
              )}
            </StepCard>
            <StepCard
              id="import-manual-card"
              title={t("manualTitle")}
              body={isGuest ? t("guestNudge") : t("manualSubtitle")}
            >
              {isGuest ? null : (
                <ManualTransactionForm
                  key={initialAccountId}
                  accounts={accounts}
                  initialAccountId={initialAccountId}
                  categories={categories}
                  locale={locale}
                  currency={currency}
                  today={today}
                />
              )}
            </StepCard>
          </div>
          <div className="min-w-0 space-y-4">
            <GroupCard
              id="import-format-card"
              title={t("formatTitle")}
              subtitle={t("formatSubtitle")}
              heading="h2"
              collapsible
              defaultOpen={false}
            >
              <div className="space-y-3 px-3 pb-3 text-callout text-ink-2">
                <p>{t("formatBody")}</p>
                <pre className="m-0 overflow-x-auto rounded-control bg-nest p-3 text-caption text-ink-1">
                  {EXAMPLE}
                </pre>
                <ul className="m-0 list-disc space-y-1.5 pl-4 text-subhead">
                  {FORMAT_HINTS.map((key) => (
                    <li key={key}>{t(key)}</li>
                  ))}
                </ul>
              </div>
            </GroupCard>
            <StepCard
              id="import-account-card"
              title={t("accountTitle")}
              body={isGuest ? t("accountGuest") : t("accountSubtitle")}
            >
              {isGuest ? null : (
                <div className="flex flex-wrap gap-2">
                  <ManualAccountButton currency={currency} size="sm" label={t("accountAdd")} />
                  <ManualAccountButton
                    currency={currency}
                    size="sm"
                    kind="loan"
                    label={t("accountAddDebt")}
                  />
                </div>
              )}
            </StepCard>
            {isGuest ? null : sample}
            <StepCard id="import-history-card" title={t("historyTitle")}>
              <ImportHistory
                batches={batches}
                intlLocale={intlLocaleFor(locale)}
                hasTransactions={txExist}
                readOnly={isGuest}
              />
            </StepCard>
          </div>
        </div>
      </div>
    </PageMessages>
  );
}

/** One way to add data: what it is, a line about it, and how to do it. */
function StepCard({
  id,
  title,
  body,
  action,
  children,
}: {
  id: string;
  title: string;
  body?: string;
  /** Beside the title. */
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <GlassCard asChild>
      <section id={id} aria-labelledby={`${id}-title`}>
        <div className="flex items-start justify-between gap-3">
          <h2 id={`${id}-title`} className="text-title text-ink-1">
            {title}
          </h2>
          {action}
        </div>
        {body ? <p className="mt-1 text-callout text-ink-2">{body}</p> : null}
        {children ? <div className={cn(body ? "mt-5" : "mt-3")}>{children}</div> : null}
      </section>
    </GlassCard>
  );
}
