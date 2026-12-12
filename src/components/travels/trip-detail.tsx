import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Bars } from "@/components/charts/bars";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Money } from "@/components/money/money";
import type { Travel } from "@/lib/travels/detect";
import { spendUnknown, type TripStats } from "@/lib/travels/trip-stats";
import { PaymentRow } from "./payment-row";

/** What a trip cost, day by day, and every payment in it. */
export function TripDetail({
  trip,
  stats,
  currency,
  intlLocale,
  children,
}: {
  trip: Travel;
  stats: TripStats;
  /** The home currency `stats` is in. */
  currency: string;
  intlLocale: string;
  /** The city editor, between the chart and the payments. */
  children?: ReactNode;
}) {
  const t = useTranslations("travels");
  const money = (cents: number, ccy = currency) => (
    <Money cents={cents} currency={ccy} intlLocale={intlLocale} />
  );
  const weekly = stats.daily.length < stats.days;
  const dayFmt = new Intl.DateTimeFormat(intlLocale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  // Nothing could be converted: no total, per day or chart of zeros.
  const unknown = spendUnknown(stats);
  // What was really paid abroad, next to its value at home.
  const foreign = Object.entries(stats.spentByCurrency).filter(
    ([ccy]) => ccy !== currency && !stats.unconverted.includes(ccy),
  );

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-2 gap-3">
        <Stat label={t("totalSpent")}>
          {unknown ? t("noRateShort") : money(stats.spentCents)}
          {foreign.map(([ccy, cents]) => (
            <span key={ccy} className="block text-caption font-normal text-ink-3">
              {t.rich("paidIn", {
                amt: () => (
                  <Money cents={cents} currency={ccy} intlLocale={intlLocale} convert={false} />
                ),
              })}
            </span>
          ))}
        </Stat>
        <Stat label={t("perDay")}>
          {unknown ? t("noRateShort") : money(Math.round(stats.spentCents / stats.days))}
        </Stat>
        <Stat label={t("daysAway")}>{stats.days}</Stat>
        <Stat label={t("paymentsLabel")}>{trip.txCount}</Stat>
      </dl>
      {stats.unconverted.length > 0 ? (
        <p className="text-subhead text-ink-2">
          {t("unconverted", { currencies: stats.unconverted.join(", ") })}
        </p>
      ) : null}

      {unknown ? null : (
        <ChartFrame
          title={weekly ? t("weeklyTitle") : t("dailyTitle")}
          showTitle
          table={{
            columns: [weekly ? t("week") : t("detailDate"), t("totalSpent")],
            rows: stats.daily.map((d) => ({
              key: d.day,
              cells: [dayFmt.format(Date.parse(d.day)), money(d.cents)],
            })),
          }}
        >
          <Bars
            categories={stats.daily.map((d) => ({
              key: d.day,
              label: dayFmt.format(Date.parse(d.day)),
            }))}
            series={[{ key: "spent", label: t("totalSpent"), tone: "hub" }]}
            values={stats.daily.map((d) => [d.cents])}
            height={110}
            labelEvery={Math.max(1, Math.ceil(stats.daily.length / 5))}
          />
        </ChartFrame>
      )}

      {children}

      <section aria-labelledby="trip-payments">
        <h3 id="trip-payments" className="mb-1 text-callout font-semibold text-ink-2">
          {t("paymentsHeading")}
        </h3>
        <ul className="m-0 list-none divide-y divide-stroke p-0">
          {trip.transactions.map((tx) => (
            <PaymentRow key={tx.id} payment={tx} intlLocale={intlLocale} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-card bg-nest px-4 py-3">
      <dt className="text-subhead text-ink-2">{label}</dt>
      <dd className="figure m-0 mt-0.5 text-headline text-ink-1">{children}</dd>
    </div>
  );
}
