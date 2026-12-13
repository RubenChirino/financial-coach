import { PiggyBank, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Money } from "@/components/money/money";
import { formatRate } from "@/lib/format/percent";
import { monthlyEstimate } from "@/lib/interest/accrual";
import type { InterestSummary } from "@/lib/interest/overview";

/**
 * What the accounts that earn interest add up to: this month and the next
 * twelve, in the home currency, with each account's rate and a link to its
 * overview. Estimates, which the card says.
 */
export function InterestSummaryCard({
  summary,
  intlLocale,
}: {
  summary: InterestSummary;
  intlLocale: string;
}) {
  const t = useTranslations("bank.interest");
  const home = (cents: number) => (
    <Money cents={cents} currency={summary.home} intlLocale={intlLocale} signDisplay="always" />
  );
  return (
    <section
      aria-labelledby="interest-summary-title"
      className="surface-group flex flex-col gap-4 p-5 text-ink-1"
    >
      <header className="flex items-center gap-2">
        <PiggyBank aria-hidden className="size-5 text-gain" />
        <h2 id="interest-summary-title" className="text-headline">
          {t("summaryTitle")}
        </h2>
      </header>
      <dl className="m-0 grid grid-cols-2 gap-3">
        <div className="rounded-card bg-nest p-4">
          <dt className="text-caption text-ink-3">{t("thisMonth")}</dt>
          <dd className="m-0 mt-1 text-headline text-gain tnum">
            ≈ {home(summary.thisMonthCents)}
          </dd>
        </div>
        <div className="rounded-card bg-nest p-4">
          <dt className="text-caption text-ink-3">{t("next12")}</dt>
          <dd className="m-0 mt-1 text-headline text-gain tnum">≈ {home(summary.next12Cents)}</dd>
        </div>
      </dl>
      <ul className="m-0 list-none divide-y divide-stroke p-0">
        {summary.accounts.map((a) => (
          <li key={a.id}>
            <Link
              href={`/banks?interest=${a.id}`}
              replace
              scroll={false}
              className="flex min-h-11 items-center justify-between gap-3 rounded-control py-2 text-callout hover:text-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <span className="min-w-0 truncate text-ink-1">{a.name}</span>
              <span className="shrink-0 text-ink-2 tnum">
                {t("ratePct", { rate: formatRate(a.rateBps, intlLocale) })} ·{" "}
                <span className="whitespace-nowrap text-gain">
                  {"≈ "}
                  <Money
                    cents={monthlyEstimate(a.balanceCents, a.rateBps)}
                    currency={a.currency}
                    intlLocale={intlLocale}
                    convert={false}
                    signDisplay="always"
                  />
                  {t("perMonth")}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {summary.unconverted > 0 ? (
        <p className="m-0 flex items-start gap-2 text-caption text-ink-2">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          {t("unconverted", { count: summary.unconverted })}
        </p>
      ) : null}
      <p className="m-0 text-caption text-ink-3">{t("summaryNote")}</p>
    </section>
  );
}
