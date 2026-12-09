import { useTranslations } from "next-intl";
import { Money } from "@/components/money/money";
import { describeSeries } from "@/lib/charts/describe";

/**
 * "From €9,800 to €12,044. Lowest €9,512, highest €12,300." for a series of
 * amounts in cents, with each amount a `Money` so privacy applies.
 */
export function SeriesSummary({
  values,
  currency,
  intlLocale,
}: {
  values: readonly number[];
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("charts");
  const s = describeSeries(values);
  if (!s) return null;
  const money = (cents: number) => () => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  return (
    <>
      {t.rich("summary", {
        start: money(s.first),
        end: money(s.last),
        min: money(s.min),
        max: money(s.max),
      })}
    </>
  );
}
