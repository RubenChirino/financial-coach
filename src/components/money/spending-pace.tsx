import { useTranslations } from "next-intl";
import { ChartFrame } from "@/components/charts/chart-frame";
import { PaceLines } from "@/components/charts/pace-lines";
import { Money } from "@/components/money/money";
import type { CumulativeSpend } from "@/lib/accounts/spending";
import { paceAgainst } from "@/lib/home/month";

/**
 * Running spend this month against the month before, with the difference in
 * words. Nothing when the two can't be compared.
 */
export function SpendingPace({
  pace: { current, previous },
  now: nowLabel,
  complete,
  currency,
  intlLocale,
}: {
  pace: { current: CumulativeSpend; previous: CumulativeSpend };
  /** Names the current month: "This month", "November 2026". */
  now: string;
  /** The month is over, so whole months are compared. */
  complete: boolean;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("home.month");
  const money = (cents: number, round = false) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );
  const p = paceAgainst(current, previous, { wholeMonths: complete });
  if (!p) return null;
  const amount = () => money(Math.abs(p.diffCents), true);
  const way = p.diffCents === 0 ? "same" : p.diffCents < 0 ? "less" : "more";
  const sentence = t.rich(`${complete ? "total" : "pace"}Text.${way}`, { amount });
  const longest = Math.max(current.cumulative.length, previous.cumulative.length);
  return (
    <ChartFrame
      title={t("pace")}
      showTitle
      summary={sentence}
      table={{
        columns: [t("table.day"), nowLabel, t("table.before")],
        rows: Array.from({ length: longest }, (_, i) => {
          const now = current.cumulative[i];
          const before = previous.cumulative[i];
          return {
            key: String(i + 1),
            cells: [
              i + 1,
              now === undefined ? "" : money(now),
              before === undefined ? "" : money(before),
            ],
          };
        }),
      }}
    >
      <p className="mb-2 text-subhead text-ink-2">{sentence}</p>
      <PaceLines
        current={current.cumulative}
        previous={previous.cumulative}
        days={current.daysInMonth}
      />
      <ul className="m-0 mt-2 flex list-none gap-4 p-0 text-caption text-ink-3">
        <li className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-hub-accent" />
          {nowLabel}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed border-ink-3" />
          {t("table.before")}
        </li>
      </ul>
    </ChartFrame>
  );
}
