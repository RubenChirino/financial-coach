import { useTranslations } from "next-intl";
import { BarList } from "@/components/charts/bar-list";
import { Money } from "@/components/money/money";
import { SpendingPace } from "@/components/money/spending-pace";
import { GlassCard } from "@/components/ui/glass-card";
import type { CumulativeSpend, TopMerchant } from "@/lib/accounts/spending";
import { paceAgainst } from "@/lib/home/month";
import { transactionsHref } from "@/lib/transactions/filters";

/** The latest month at a glance: its pace against the one before, and where it went. */
export function MonthCards({
  label,
  complete,
  pace,
  merchants,
  currency,
  intlLocale,
}: {
  /** "This month", or the month's name when the latest data is older. */
  label: string;
  complete: boolean;
  pace: { current: CumulativeSpend; previous: CumulativeSpend };
  merchants: readonly TopMerchant[];
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("transactions.merchants");
  return (
    <>
      {paceAgainst(pace.current, pace.previous) ? (
        <GlassCard asChild>
          <section aria-labelledby="tx-pace">
            <h2 id="tx-pace" className="mb-3 text-headline">
              {label}
            </h2>
            <SpendingPace
              pace={pace}
              now={label}
              complete={complete}
              currency={pace.current.currency}
              intlLocale={intlLocale}
            />
          </section>
        </GlassCard>
      ) : null}
      {merchants.length > 0 ? (
        <GlassCard asChild>
          <section aria-labelledby="tx-merchants">
            <h2 id="tx-merchants" className="text-headline">
              {t("title")}
            </h2>
            <p className="mb-2 text-subhead text-ink-2">{label}</p>
            <BarList
              items={merchants.map((m) => ({
                key: m.merchant,
                label: m.merchant,
                value: m.cents,
                display: <Money cents={m.cents} currency={currency} intlLocale={intlLocale} />,
                sub: t("count", { count: m.count }),
                href: transactionsHref({ q: m.merchant }),
              }))}
            />
          </section>
        </GlassCard>
      ) : null}
    </>
  );
}
