import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ChartFrame } from "@/components/charts/chart-frame";
import { PaceLines } from "@/components/charts/pace-lines";
import { Waterfall } from "@/components/charts/waterfall";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import type { CumulativeSpend } from "@/lib/accounts/spending";
import { type MonthStep, paceAgainst } from "@/lib/home/month";
import { cn } from "@/lib/utils";

export interface MonthCardProps {
  /** "This month", or the month's name when the latest data is older. */
  title: string;
  currency: string;
  intlLocale: string;
  incomeCents: number;
  /** Positive. */
  spentCents: number;
  /** Null while a currency has no rate: what's left is then unknown. */
  savedCents: number | null;
  /** Empty while a currency has no rate. */
  steps: readonly MonthStep[];
  pace: { current: CumulativeSpend; previous: CumulativeSpend };
  /** The month is over, so the pace compares whole months. */
  complete: boolean;
  /** Names the currencies left out, if any. */
  note?: string;
}

/** Income, spending and what's left this month, where it went, and the pace. */
export function MonthCard(props: MonthCardProps) {
  const { title, currency, intlLocale, steps, pace, note } = props;
  const t = useTranslations("home.month");
  const money = (cents: number, round = false) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );
  const runningTotal = new Map<string, number>();
  let sum = 0;
  for (const s of steps) {
    sum += s.value;
    runningTotal.set(s.key, s.total ? sum : s.value);
  }
  const moved = props.incomeCents !== 0 || props.spentCents !== 0;

  return (
    <GlassCard asChild className="flex flex-col gap-5">
      <section aria-labelledby="home-month">
        <h2 id="home-month" className="text-headline">
          {title}
        </h2>
        <dl className="m-0 grid grid-cols-3 gap-3">
          <Figure label={t("income")}>{money(props.incomeCents, true)}</Figure>
          <Figure label={t("spent")}>{money(props.spentCents, true)}</Figure>
          <Figure
            label={t("saved")}
            className={
              props.savedCents === null || props.savedCents === 0
                ? undefined
                : props.savedCents > 0
                  ? "text-gain"
                  : "text-loss"
            }
          >
            {props.savedCents === null ? "—" : money(props.savedCents, true)}
          </Figure>
        </dl>
        {note ? <p className="text-subhead text-ink-3">{note}</p> : null}
        {steps.length > 0 || !moved ? (
          <ChartFrame
            title={t("whereItWent")}
            showTitle
            empty={!moved}
            table={{
              columns: [t("table.step"), t("table.amount")],
              rows: steps.map((s) => ({
                key: s.key,
                cells: [s.label, money(runningTotal.get(s.key) ?? 0)],
              })),
            }}
          >
            <Waterfall
              height={120}
              steps={steps.map((s) => ({
                ...s,
                display: money(runningTotal.get(s.key) ?? 0, true),
              }))}
            />
          </ChartFrame>
        ) : null}
        <Pace pace={pace} now={title} complete={props.complete} money={money} />
      </section>
    </GlassCard>
  );
}

function Pace({
  pace: { current, previous },
  now: nowLabel,
  complete,
  money,
}: {
  pace: MonthCardProps["pace"];
  now: string;
  complete: boolean;
  money: (cents: number, round?: boolean) => ReactNode;
}) {
  const t = useTranslations("home.month");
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

function Figure({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-subhead text-ink-2">{label}</dt>
      <dd className={cn("m-0 truncate text-title font-semibold tnum", className)}>{children}</dd>
    </div>
  );
}
