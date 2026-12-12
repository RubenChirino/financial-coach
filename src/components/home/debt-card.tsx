import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import type { DebtPlanView } from "@/lib/debts/data";
import { EXPENSIVE_DEBT_BPS } from "@/lib/debts/payoff";
import { payoffMonth } from "@/lib/debts/payoff-month";
import { MoreLink } from "./more-link";

/** The payoff plan in short: what is owed, until when and at what cost. */
export function DebtCard({ view, intlLocale }: { view: DebtPlanView; intlLocale: string }) {
  const t = useTranslations("debts");
  const { plan } = view;
  const money = (cents: number) => (
    <Money cents={cents} currency={view.home} intlLocale={intlLocale} />
  );
  return (
    <GlassCard asChild className="flex flex-col gap-4">
      <section aria-labelledby="home-debts">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="home-debts" className="text-headline">
              {t("title")}
            </h2>
            <p className="text-subhead text-ink-2">
              {t("owed", { count: view.debts.length })}{" "}
              <span className="font-semibold text-ink-1">{money(view.totalCents)}</span>
            </p>
          </div>
          <MoreLink href="/banks#debt-plan">{t("seePlan")}</MoreLink>
        </div>
        {plan === null ? (
          <p className="text-callout text-ink-2">{t("noAmount")}</p>
        ) : plan.months === null ? (
          <p className="rounded-control bg-warn-soft px-3 py-2 text-callout">{t("neverEnds")}</p>
        ) : (
          <dl className="m-0 grid grid-cols-2 gap-3">
            <Stat label={t("debtFree")} className="col-span-2">
              {payoffMonth(plan.months, intlLocale)}{" "}
              <span className="text-subhead font-normal text-ink-3">
                {t("inMonths", { count: plan.months })}
              </span>
            </Stat>
            <Stat label={t("monthly")}>{money(plan.monthlyCents)}</Stat>
            <Stat label={t("interest")}>{money(plan.totalInterestCents)}</Stat>
          </dl>
        )}
        {plan?.belowMinimums ? <Caveat warn>{t("belowMinimums")}</Caveat> : null}
        {plan?.rateUnknown ? <Caveat>{t("rateUnknown")}</Caveat> : null}
        {view.unconverted > 0 ? (
          <Caveat>{t("unconverted", { count: view.unconverted })}</Caveat>
        ) : null}
        {/* "All your debts are cheap" can't be said while one is left out. */}
        {view.expensiveCents > 0 || view.unconverted === 0 ? (
          <p className="mt-auto text-subhead text-ink-3">
            {t(view.expensiveCents > 0 ? "payFirst" : "cheapOnly", {
              threshold: EXPENSIVE_DEBT_BPS / 100,
            })}
          </p>
        ) : null}
      </section>
    </GlassCard>
  );
}

/** What the figures above don't cover. */
function Caveat({ warn = false, children }: { warn?: boolean; children: ReactNode }) {
  return (
    <p
      className={
        warn
          ? "rounded-control bg-warn-soft px-3 py-2 text-subhead text-ink-1"
          : "text-subhead text-ink-3"
      }
    >
      {children}
    </p>
  );
}

function Stat({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <dt className="text-subhead text-ink-2">{label}</dt>
      <dd className="m-0 text-headline tnum">{children}</dd>
    </div>
  );
}
