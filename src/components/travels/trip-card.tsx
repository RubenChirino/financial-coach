import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bars } from "@/components/charts/bars";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import { spendUnknown, type TripStats } from "@/lib/travels/trip-stats";
import { FlagTile } from "./trip-sheet";

/**
 * A trip in the list: where, when, what it cost and a bar per day. The whole
 * card opens the trip at `?id=`.
 */
export function TripCard({
  tripKey,
  flag,
  title,
  subtitle,
  payments,
  stats,
  currency,
  intlLocale,
}: {
  tripKey: string;
  flag: string;
  title: string;
  /** Place (when the title is a city) and dates. */
  subtitle: string;
  payments: number;
  stats: TripStats;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("travels");
  const partial = stats.unconverted.length > 0;
  // Every payment in a currency with no rate: zero would be wrong.
  const unknown = spendUnknown(stats);
  return (
    <GlassCard asChild interactive padding="sm">
      <Link
        href={`/travels?id=${encodeURIComponent(tripKey)}`}
        // The sheet closes with a replace too: one entry, not one per trip opened.
        replace
        scroll={false}
        prefetch={false}
        data-trip={tripKey}
        className="flex flex-col gap-4"
      >
        <span className="flex items-center gap-3">
          <FlagTile flag={flag} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-headline text-ink-1">{title}</span>
            <span className="block text-subhead text-ink-2">{subtitle}</span>
          </span>
          {unknown ? (
            <span className="shrink-0 text-callout text-ink-3">{t("noRateShort")}</span>
          ) : (
            <Money
              cents={stats.spentCents}
              currency={currency}
              intlLocale={intlLocale}
              className="shrink-0 text-headline"
            />
          )}
        </span>
        {partial ? (
          <span className="flex items-start gap-1.5 text-subhead text-ink-2">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
            {t("tripUnconverted", { currencies: stats.unconverted.join(", ") })}
          </span>
        ) : null}
        <span aria-hidden className="mt-auto block">
          <Bars
            categories={stats.daily.map((d) => ({ key: d.day, label: null }))}
            series={[{ key: "spent", label: "", tone: "hub" }]}
            values={stats.daily.map((d) => [d.cents])}
            height={40}
          />
        </span>
        <span className="flex justify-between gap-3 text-subhead text-ink-2">
          <span>
            {t("days", { count: stats.days })} · {t("payments", { count: payments })}
          </span>
          <span className="shrink-0">
            {unknown
              ? null
              : t.rich("perDayShort", {
                  amt: () => (
                    <Money
                      cents={Math.round(stats.spentCents / stats.days)}
                      currency={currency}
                      intlLocale={intlLocale}
                      round
                    />
                  ),
                })}
          </span>
        </span>
      </Link>
    </GlassCard>
  );
}
