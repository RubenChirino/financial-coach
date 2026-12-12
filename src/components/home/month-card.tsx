import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Waterfall } from "@/components/charts/waterfall";
import { Money } from "@/components/money/money";
import { SpendingPace } from "@/components/money/spending-pace";
import { GlassCard } from "@/components/ui/glass-card";
import type { CumulativeSpend } from "@/lib/accounts/spending";
import type { MonthStep } from "@/lib/home/month";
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
        <SpendingPace
          pace={pace}
          now={title}
          complete={props.complete}
          currency={currency}
          intlLocale={intlLocale}
        />
      </section>
    </GlassCard>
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
