import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { LiquidGauge } from "@/components/charts/liquid-gauge";
import { Delta } from "@/components/money/delta";
import { HeroAmount } from "@/components/money/hero-amount";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import type { BudgetOverview } from "@/lib/categories/overview";
import { savedThisMonth, savingsRate } from "@/lib/dashboard/saving";
import type { MonthSummary } from "@/lib/dashboard/summary";
import { monthName } from "@/lib/format/month";
import type { paceAgainst } from "@/lib/home/month";

interface Shared {
  currency: string;
  intlLocale: string;
}

/** What is left of every budget together, with a line where it should be today. */
export function LeftToSpend({
  overview: o,
  month,
  pace,
  currency,
  intlLocale,
}: Shared & {
  overview: BudgetOverview;
  /** "YYYY-MM". */
  month: string;
  /** How far into the month today is, 0–1. */
  pace: number;
}) {
  const t = useTranslations("categories");
  const { status } = o;
  if (status.kind === "none") return <NothingToCompare missing={o.missingBudgets} />;
  const money = (cents: number, round = false) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );
  const name = monthName(month, intlLocale);
  const left = status.kind === "under" ? status.leftCents / o.budgetCents : 0;
  const percent = new Intl.NumberFormat(intlLocale, { style: "percent" }).format(left);
  const title = {
    under: "leftIn",
    over: status.kind === "over" && status.atLeast ? "overInAtLeast" : "overIn",
    unknown: "leftIn",
  }[status.kind];
  const ahead = o.spentCents - o.paceCents;
  return (
    <GlassCard asChild className="flex flex-col items-center gap-5 sm:flex-row sm:gap-7">
      <section aria-labelledby="left-to-spend">
        <LiquidGauge
          value={left}
          marker={status.kind === "unknown" ? undefined : 1 - pace}
          tone={status.kind === "over" ? "loss" : ahead > 0 ? "warn" : "hub"}
          size={160}
        >
          <span className="text-title tnum">{status.kind === "unknown" ? "—" : percent}</span>
        </LiquidGauge>
        <div className="min-w-0 max-sm:w-full">
          <h2 id="left-to-spend" className="text-callout font-medium text-ink-2">
            {t(title, { month: name })}
          </h2>
          {status.kind === "unknown" ? (
            <p className="figure text-hero text-ink-1">—</p>
          ) : (
            <HeroAmount
              cents={status.kind === "over" ? status.overCents : status.leftCents}
              currency={currency}
              intlLocale={intlLocale}
            />
          )}
          <p className="mt-1 text-callout text-ink-2">
            {t.rich("spentOf", {
              spent: () => (
                <span className="font-semibold text-ink-1">{money(o.spentCents, true)}</span>
              ),
              budget: () => money(o.budgetCents, true),
            })}
            {o.perDayCents !== null && o.perDayCents > 0 ? (
              <>
                {" · "}
                {t.rich("perDay", { amount: () => money(o.perDayCents ?? 0, true) })}
              </>
            ) : null}
          </p>
          {status.kind === "unknown" ? (
            <Warning>
              {t("missingCurrencies", { currencies: status.currencies.join(", ") })}
            </Warning>
          ) : status.kind === "under" ? (
            <p className="mt-2 flex items-center gap-1.5 text-subhead text-ink-2">
              <span aria-hidden className="w-4 shrink-0 border-t-2 border-dashed border-ink-2" />
              <span>
                {t.rich(ahead > 0 ? "aheadOfPace" : "behindPace", {
                  amount: () => money(Math.abs(ahead), true),
                })}
              </span>
            </p>
          ) : null}
          <BudgetsLeftOut missing={o.missingBudgets} />
        </div>
      </section>
    </GlassCard>
  );
}

/** The budgets that aren't in the figures above, for lack of a rate. */
function BudgetsLeftOut({ missing }: { missing: readonly string[] }) {
  const t = useTranslations("categories");
  if (missing.length === 0) return null;
  return <Warning>{t("budgetsNoRate", { currencies: missing.join(", ") })}</Warning>;
}

/** No budgets yet, or only ones in a currency without a rate. */
function NothingToCompare({ missing }: { missing: readonly string[] }) {
  const t = useTranslations("categories");
  const none = missing.length === 0;
  return (
    <GlassCard asChild className="flex items-center gap-5">
      <section aria-labelledby="left-to-spend">
        <LiquidGauge value={0} size={112} className="max-sm:hidden" />
        <div>
          <h2 id="left-to-spend" className="text-title text-ink-1">
            {t(none ? "noBudgetsTitle" : "budgetsNoRateTitle")}
          </h2>
          <p className="mt-1 max-w-md text-callout text-ink-2">
            {none ? t("noBudgetsBody") : t("budgetsNoRate", { currencies: missing.join(", ") })}
          </p>
        </div>
      </section>
    </GlassCard>
  );
}

/** Income, spending and what's left over this month, every category included. */
export function MonthFigures({
  now,
  before,
  spendingPace,
  currency,
  intlLocale,
}: Shared & {
  now: MonthSummary;
  before: MonthSummary;
  /** Spending against the same day last month, when both are complete. */
  spendingPace: ReturnType<typeof paceAgainst>;
}) {
  const t = useTranslations("categories");
  const money = (cents: number, round = false) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );
  const saved = savedThisMonth(now);
  const rate = savingsRate(now);
  const percent = new Intl.NumberFormat(intlLocale, { style: "percent" });
  return (
    <GlassCard asChild>
      <section aria-labelledby="month-figures" className="flex flex-col justify-center">
        <h2 id="month-figures" className="sr-only">
          {t("monthTitle")}
        </h2>
        <dl className="m-0 divide-y divide-stroke">
          <Figure
            label={t("incomeThisMonth")}
            note={
              before.unconverted.length === 0 && before.incomeCents > 0
                ? t.rich("lastMonthWas", { amount: () => money(before.incomeCents, true) })
                : null
            }
          >
            {money(now.incomeCents)}
          </Figure>
          <Figure
            label={t("spent")}
            note={
              spendingPace && spendingPace.previousCents > 0 ? (
                <>
                  <Delta
                    ratio={spendingPace.diffCents / spendingPace.previousCents}
                    intlLocale={intlLocale}
                    digits={0}
                    cost
                  />{" "}
                  {t("vsSameDay")}
                </>
              ) : null
            }
          >
            {money(-now.expenseCents)}
          </Figure>
          <Figure
            label={t("savedThisMonth")}
            note={
              rate === null
                ? null
                : rate < 0
                  ? t("spentMoreThanIn")
                  : t("savingsRate", { pct: percent.format(rate) })
            }
          >
            {saved === null ? "—" : money(saved)}
          </Figure>
        </dl>
        {now.unconverted.length > 0 ? (
          <Warning>{t("unconverted", { currencies: now.unconverted.join(", ") })}</Warning>
        ) : null}
      </section>
    </GlassCard>
  );
}

function Figure({
  label,
  note,
  children,
}: {
  label: string;
  note: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <dt className="text-callout text-ink-2">
        {label}
        {note ? <span className="block text-subhead text-ink-3">{note}</span> : null}
      </dt>
      <dd className="figure m-0 shrink-0 text-headline font-semibold text-ink-1">{children}</dd>
    </div>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 flex items-start gap-2 text-subhead text-ink-2">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
      {children}
    </p>
  );
}
