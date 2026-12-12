"use client";

import { Info, Loader2, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState, useTransition } from "react";
import { ChartFrame } from "@/components/charts/chart-frame";
import { StackedArea } from "@/components/charts/stacked-area";
import { Timeline } from "@/components/charts/timeline";
import { type Tone, toneVar } from "@/components/charts/tone";
import { Money } from "@/components/money/money";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setDebtPlanMonthlyAction } from "@/lib/debts/actions";
import type { DebtPlanView } from "@/lib/debts/data";
import {
  EXPENSIVE_DEBT_BPS,
  type PayoffPlan,
  payoffOrder,
  simulatePayoff,
} from "@/lib/debts/payoff";
import { payoffMonth } from "@/lib/debts/payoff-month";
import { formatRate } from "@/lib/format/percent";
import { cn } from "@/lib/utils";

interface Props {
  view: DebtPlanView;
  intlLocale: string;
  /** Guests see the plan but can't change the amount. */
  readOnly: boolean;
}

/** "250", "250,50" → cents; null when empty or not a number. */
function toCents(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (text === "") return null;
  const n = Number.parseFloat(text);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

const toInput = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

/** A colour per place in the payoff order; from the eighth on they share "Other". */
const toneAt = (i: number): Tone => Math.min(i + 1, 8);
/** Debts with a band of their own; the rest are summed into one "Other" band. */
const OWN_BANDS = 7;
const DAY_MS = 86_400_000;
/**
 * The day `months` average months after `from`: a scale in months for the
 * timeline, whose bars measure days. Calendar months would make one payment
 * from December 31 a bar of a single day.
 */
const monthsAfter = (from: string, months: number) =>
  new Date(Date.parse(from) + Math.round(months * 30.4375) * DAY_MS).toISOString().slice(0, 10);

/**
 * The debt payoff plan: when the user is debt-free, the monthly amount
 * (suggested or their own), how what they owe shrinks debt by debt, and the
 * order the debts are paid in. The plan is recomputed in the browser as the
 * amount changes; saving stores it.
 */
export function DebtPlanCard({ view, intlLocale, readOnly }: Props) {
  const t = useTranslations("debts");
  const savedCents = view.chosenCents ?? view.suggestion.cents;
  const [draft, setDraft] = useState(toInput(savedCents));
  const draftCents = toCents(draft);

  const plan: PayoffPlan | null = useMemo(() => {
    if (draftCents === null || draftCents === savedCents) return view.plan;
    return simulatePayoff(view.debts, draftCents);
  }, [draftCents, savedCents, view.plan, view.debts]);

  const money = (cents: number) => (
    <Money cents={cents} currency={view.home} intlLocale={intlLocale} />
  );

  return (
    <section
      id="debt-plan"
      aria-labelledby="debt-plan-title"
      className="surface-group flex scroll-mt-20 flex-col gap-6 p-5 text-ink-1"
    >
      <header>
        <h2 id="debt-plan-title" className="text-headline">
          {t("title")}
        </h2>
        <p className="text-subhead text-ink-2">
          {t("owed", { count: view.debts.length })}{" "}
          <span className="font-semibold text-ink-1">{money(view.totalCents)}</span>
        </p>
      </header>

      <Outcome plan={plan} partial={view.unconverted > 0} intlLocale={intlLocale} money={money} />
      <AmountForm
        view={view}
        draft={draft}
        draftCents={draftCents}
        changed={draftCents !== null && draftCents !== savedCents}
        readOnly={readOnly}
        onDraft={setDraft}
        money={money}
      />
      <Notices view={view} plan={plan} />
      {plan && plan.months !== null ? (
        <OwedChart view={view} plan={plan} intlLocale={intlLocale} money={money} />
      ) : null}
      <DebtOrder view={view} plan={plan} intlLocale={intlLocale} money={money} />
    </section>
  );
}

type RenderMoney = (cents: number) => ReactNode;

function Outcome({
  plan,
  partial,
  intlLocale,
  money,
}: {
  plan: PayoffPlan | null;
  /** A debt was left out for lack of a rate: the date is for the others. */
  partial: boolean;
  intlLocale: string;
  money: RenderMoney;
}) {
  const t = useTranslations("debts");
  if (!plan) return <Notice tone="info">{t("noAmount")}</Notice>;
  if (plan.months === null) return <Notice tone="warn">{t("neverEnds")}</Notice>;
  return (
    <div aria-live="polite">
      <p className="text-subhead text-ink-2">{t(partial ? "debtFreeIncluded" : "debtFree")}</p>
      <p className="text-title text-ink-1">
        {payoffMonth(plan.months, intlLocale)}{" "}
        <span className="text-callout font-medium text-ink-2">
          {t("inMonths", { count: plan.months })}
        </span>
      </p>
      <dl className="m-0 mt-3 grid grid-cols-2 gap-3">
        <Stat label={t("monthly")}>{money(plan.monthlyCents)}</Stat>
        <Stat label={t("interest")}>{money(plan.totalInterestCents)}</Stat>
      </dl>
    </div>
  );
}

function AmountForm({
  view,
  draft,
  draftCents,
  changed,
  readOnly,
  onDraft,
  money,
}: {
  view: DebtPlanView;
  draft: string;
  draftCents: number | null;
  /** The amount typed isn't the one saved. */
  changed: boolean;
  readOnly: boolean;
  onDraft: (draft: string) => void;
  money: RenderMoney;
}) {
  const t = useTranslations("debts");
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();

  function save(cents: number | null) {
    start(async () => {
      const res = await setDebtPlanMonthlyAction(cents);
      if (!res.ok) {
        toast.error({ title: t("saveError") });
        return;
      }
      if (cents === null) onDraft(toInput(view.suggestion.cents));
      toast.success({ title: t("saved") });
      router.refresh();
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && draftCents !== null) save(draftCents);
      }}
      className="rounded-card bg-nest p-4"
    >
      <Label htmlFor="debt-monthly">{t("monthlyLabel", { currency: view.home })}</Label>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Input
          id="debt-monthly"
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          disabled={readOnly || pending}
          aria-describedby="debt-monthly-note"
          className="sensitive-input tnum w-40"
        />
        {readOnly ? null : (
          <>
            <Button type="submit" disabled={!changed || pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              {t("save")}
            </Button>
            {view.chosenCents !== null && view.suggestion.cents !== null ? (
              <Button type="button" variant="glass" onClick={() => save(null)} disabled={pending}>
                {t("useSuggestion")}
              </Button>
            ) : null}
          </>
        )}
      </div>
      <SuggestionNote view={view} money={money} />
    </form>
  );
}

/** Where the suggested amount comes from, and the minimums it can't go under. */
function SuggestionNote({ view, money }: { view: DebtPlanView; money: RenderMoney }) {
  const t = useTranslations("debts");
  const { cents, source, minimumsCents } = view.suggestion;
  const why =
    source === "surplus"
      ? t("suggestion.surplus", { months: view.monthsOfData })
      : t(`suggestion.${source}`);
  return (
    <p id="debt-monthly-note" className="mt-2 text-caption text-ink-3">
      {cents !== null ? (
        <>
          {t("suggested")} {money(cents)}.{" "}
        </>
      ) : null}
      {why}
      {minimumsCents > 0 ? (
        <>
          {" "}
          {t("minimums")} {money(minimumsCents)}.
        </>
      ) : null}
    </p>
  );
}

function Notices({ view, plan }: { view: DebtPlanView; plan: PayoffPlan | null }) {
  const t = useTranslations("debts");
  const threshold = EXPENSIVE_DEBT_BPS / 100;
  const list: { key: string; tone: "warn" | "info"; text: string }[] = [];
  if (view.expensiveCents > 0) {
    list.push({ key: "payFirst", tone: "warn", text: t("payFirst", { threshold }) });
  } else if (view.unconverted === 0) {
    // Not when a debt is left out: it could be an expensive one.
    list.push({ key: "cheapOnly", tone: "info", text: t("cheapOnly", { threshold }) });
  }
  if (plan?.belowMinimums) {
    list.push({ key: "belowMinimums", tone: "warn", text: t("belowMinimums") });
  }
  if (plan?.rateUnknown) list.push({ key: "rateUnknown", tone: "info", text: t("rateUnknown") });
  if (view.unconverted > 0) {
    const text = t("unconverted", { count: view.unconverted });
    list.push({ key: "unconverted", tone: "info", text });
  }
  return (
    <>
      {list.map((n) => (
        <Notice key={n.key} tone={n.tone}>
          {n.text}
        </Notice>
      ))}
    </>
  );
}

/** What is still owed, month by month, one band per debt. */
function OwedChart({
  view,
  plan,
  intlLocale,
  money,
}: {
  view: DebtPlanView;
  plan: PayoffPlan;
  intlLocale: string;
  money: RenderMoney;
}) {
  const t = useTranslations("debts");
  const { owedPoints } = plan;
  const last = owedPoints[owedPoints.length - 1];
  if (!last || last.month === 0) return null;
  const names = new Map(view.debts.map((d) => [d.id, d.name]));
  // One band per debt up to seven, then one for the rest: bands of the same
  // colour couldn't be told apart. The table keeps every debt.
  const bands = (owed: readonly number[]) =>
    owed.length > OWN_BANDS + 1
      ? [...owed.slice(0, OWN_BANDS), owed.slice(OWN_BANDS).reduce((s, v) => s + v, 0)]
      : [...owed];
  const tones = bands(plan.debts.map((_, i) => i)).map((_, i) => toneAt(i));
  return (
    <ChartFrame
      title={t(view.unconverted > 0 ? "chartLabelIncluded" : "chartLabel")}
      showTitle
      table={{
        columns: [t("month"), ...plan.debts.map((d) => names.get(d.id) ?? ""), t("total")],
        rows: owedPoints.map((p) => ({
          key: String(p.month),
          cells: [
            p.month === 0 ? t("today") : payoffMonth(p.month, intlLocale),
            ...p.owedCents.map(money),
            money(p.owedCents.reduce((s, v) => s + v, 0)),
          ],
        })),
      }}
    >
      {/* The last debt to be paid is the base, so each one paid comes off the top. */}
      <StackedArea
        height={140}
        points={owedPoints.map((p) => ({ x: p.month, values: bands(p.owedCents).reverse() }))}
        tones={tones.reverse()}
      />
      <div className="mt-1.5 flex justify-between text-caption text-ink-3">
        <span>{t("today")}</span>
        <span>{payoffMonth(last.month, intlLocale)}</span>
      </div>
    </ChartFrame>
  );
}

/** The debts in the order the plan pays them, and when each one is done. */
function DebtOrder({
  view,
  plan,
  intlLocale,
  money,
}: {
  view: DebtPlanView;
  plan: PayoffPlan | null;
  intlLocale: string;
  money: RenderMoney;
}) {
  const t = useTranslations("debts");
  const byId = new Map(view.debts.map((d) => [d.id, d]));
  const order = plan
    ? plan.debts
    : payoffOrder(view.debts).map((d) => ({ id: d.id, months: null }));
  // Today, not the first of the month: the days gone aren't part of the plan.
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-callout font-semibold text-ink-2">{t("order")}</h3>
        <ol className="m-0 mt-1 list-none p-0">
          {order.map((p, i) => {
            const d = byId.get(p.id);
            if (!d) return null;
            const rate =
              d.rateBps === null
                ? t("rateMissing")
                : t("rate", { rate: formatRate(d.rateBps, intlLocale) });
            const done = p.months === null ? "" : ` · ${t("paidIn", { count: p.months })}`;
            return (
              <li key={d.id} className="flex min-h-12 items-center gap-3 py-1.5">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ background: toneVar(toneAt(i)) }}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-callout font-medium">{d.name}</div>
                  <div className="text-subhead text-ink-2">
                    {rate}
                    {done}
                  </div>
                </div>
                <span className="shrink-0 text-callout font-semibold">{money(d.balanceCents)}</span>
              </li>
            );
          })}
        </ol>
      </div>
      {plan && plan.months !== null && order.length > 1 ? (
        <ChartFrame title={t("timelineLabel")} showTitle>
          <Timeline
            intlLocale={intlLocale}
            from={today}
            to={monthsAfter(today, plan.months)}
            items={plan.debts.map((p, i) => ({
              key: String(p.id),
              label: byId.get(p.id)?.name ?? "",
              start: today,
              end: monthsAfter(today, p.months ?? plan.months ?? 0),
              tone: toneAt(i),
            }))}
          />
        </ChartFrame>
      ) : null}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-card bg-nest px-4 py-3">
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd className="m-0 mt-0.5 text-callout font-semibold">{children}</dd>
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "info"; children: ReactNode }) {
  const Icon = tone === "warn" ? TriangleAlert : Info;
  return (
    <div
      className={cn(
        "flex gap-2.5 rounded-card px-4 py-3 text-subhead text-ink-1",
        tone === "warn" ? "bg-warn-soft" : "bg-nest",
      )}
    >
      <Icon
        aria-hidden
        className={cn("mt-0.5 size-4 shrink-0", tone === "warn" ? "text-warn" : "text-ink-3")}
      />
      <p className="m-0">{children}</p>
    </div>
  );
}
