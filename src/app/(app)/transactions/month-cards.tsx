import { useTranslations } from "next-intl";
import { BarList } from "@/components/charts/bar-list";
import { Money } from "@/components/money/money";
import { SpendingPace } from "@/components/money/spending-pace";
import { GlassCard } from "@/components/ui/glass-card";
import type { CumulativeSpend, TopMerchant } from "@/lib/accounts/spending";
import { paceAgainst } from "@/lib/home/month";

/** Currencies with no rate in either month or the merchants, sorted. */
export function missingRates(
  cards: readonly [
    Pick<CumulativeSpend, "unconverted">,
    Pick<CumulativeSpend, "unconverted">,
    { unconverted: readonly string[] },
  ],
): string[] {
  return [...new Set(cards.flatMap((c) => c.unconverted))].sort();
}

/** The latest month at a glance: its pace against the one before, and where it went. */
export function MonthCards({
  label,
  complete,
  pace,
  merchants,
  unconverted,
  currency,
  intlLocale,
}: {
  /** "This month", or the month's name when the latest data is older. */
  label: string;
  complete: boolean;
  pace: { current: CumulativeSpend; previous: CumulativeSpend };
  merchants: readonly TopMerchant[];
  /** Currencies with spending the merchants' amounts leave out. */
  unconverted: readonly string[];
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("transactions.merchants");
  const compared = paceAgainst(pace.current, pace.previous) !== null;
  // Either month with spending that has no rate: the comparison is left out,
  // and this says why instead of the card just missing.
  const paceGaps = [...new Set([...pace.current.unconverted, ...pace.previous.unconverted])].sort();
  return (
    <>
      {!compared && paceGaps.length > 0 ? (
        <GlassCard asChild>
          <section aria-labelledby="tx-pace">
            <h2 id="tx-pace" className="mb-1 text-headline">
              {label}
            </h2>
            <p className="m-0 text-subhead text-ink-2">
              {t("paceUnconverted", { currencies: paceGaps.join(", ") })}
            </p>
          </section>
        </GlassCard>
      ) : null}
      {compared ? (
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
                // No link: a payee can be a person, whose name would go in the URL.
              }))}
            />
            {unconverted.length > 0 ? (
              <p className="mt-3 text-caption text-ink-3">
                {t("unconverted", { currencies: unconverted.join(", ") })}
              </p>
            ) : null}
          </section>
        </GlassCard>
      ) : unconverted.length > 0 ? (
        <GlassCard asChild>
          <section aria-labelledby="tx-merchants">
            <h2 id="tx-merchants" className="text-headline">
              {t("title")}
            </h2>
            <p className="m-0 text-subhead text-ink-2">
              {t("unconverted", { currencies: unconverted.join(", ") })}
            </p>
          </section>
        </GlassCard>
      ) : null}
    </>
  );
}
