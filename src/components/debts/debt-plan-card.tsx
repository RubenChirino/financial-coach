"use client";

import { AlertTriangle, ArrowRight, Info, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
import { useToast } from "@/components/toaster";
import { setDebtPlanMonthlyAction } from "@/lib/debts/actions";
import type { DebtPlanView } from "@/lib/debts/data";
import { EXPENSIVE_DEBT_BPS, type PayoffPlan, simulatePayoff } from "@/lib/debts/payoff";

interface Props {
  view: DebtPlanView;
  intlLocale: string;
  /** Guests see the plan but can't change the amount. */
  readOnly: boolean;
  /** The dashboard's short version: totals and a link to the full plan. */
  compact?: boolean;
}

/** "250", "250,50" → cents; null when empty or not a number. */
function toCents(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (text === "") return null;
  const n = Number.parseFloat(text);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

const toInput = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

function payoffDate(months: number, intlLocale: string): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const text = new Intl.DateTimeFormat(intlLocale, { month: "long", year: "numeric" }).format(d);
  return text.charAt(0).toLocaleUpperCase(intlLocale) + text.slice(1);
}

/**
 * The debt payoff plan: what is owed, the monthly amount (suggested or the
 * user's own), and when each debt is paid at that amount. The plan is
 * recomputed in the browser as the amount changes; saving stores it.
 */
export function DebtPlanCard({ view, intlLocale, readOnly, compact = false }: Props) {
  const t = useTranslations("debts");
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const savedCents = view.chosenCents ?? view.suggestion.cents;
  const [draft, setDraft] = useState(toInput(savedCents));
  const draftCents = toCents(draft);

  const plan: PayoffPlan | null = useMemo(() => {
    if (draftCents === null || draftCents === savedCents) return view.plan;
    return simulatePayoff(view.debts, draftCents);
  }, [draftCents, savedCents, view.plan, view.debts]);

  const money = (cents: number) => (
    <ConvertedAmount cents={cents} currency={view.home} intlLocale={intlLocale} />
  );

  function save(cents: number | null) {
    start(async () => {
      const res = await setDebtPlanMonthlyAction(cents);
      if (!res.ok) {
        toast.error({ title: t("saveError") });
        return;
      }
      if (cents === null) setDraft(toInput(view.suggestion.cents));
      toast.success({ title: t("saved") });
      router.refresh();
    });
  }

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-[15px] font-semibold">{t("title")}</h2>
        <p className="mt-0.5 text-[12.5px] text-[color:var(--text-secondary)]">
          {t("owed", { count: view.debts.length })}{" "}
          <span className="tnum font-semibold text-[color:var(--text-primary)]">
            {money(view.totalCents)}
          </span>
        </p>
      </div>
      {compact ? (
        <Link
          href="/banks#debt-plan"
          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[color:var(--brand-primary)] hover:underline"
        >
          {t("seePlan")}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      ) : null}
    </div>
  );

  const policy =
    view.expensiveCents > 0 ? (
      <Notice tone="warn">{t("payFirst", { threshold: EXPENSIVE_DEBT_BPS / 100 })}</Notice>
    ) : (
      <Notice tone="info">{t("cheapOnly", { threshold: EXPENSIVE_DEBT_BPS / 100 })}</Notice>
    );

  const outcome = <Outcome plan={plan} intlLocale={intlLocale} money={money} />;

  if (compact) {
    return (
      <section className="coin-card space-y-4 p-5">
        {header}
        {outcome}
        {policy}
      </section>
    );
  }

  const changed = draftCents !== null && draftCents !== savedCents;

  return (
    <section id="debt-plan" className="coin-card scroll-mt-20 space-y-5 p-5">
      {header}
      {policy}

      <div className="rounded-lg border border-[color:var(--border-default)] p-4">
        <label
          htmlFor="debt-monthly"
          className="block text-[12px] font-medium text-[color:var(--text-secondary)]"
        >
          {t("monthlyLabel", { currency: view.home })}
        </label>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <input
            id="debt-monthly"
            type="number"
            min="0"
            step="1"
            inputMode="decimal"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={readOnly || pending}
            className="tnum w-40 rounded-lg border border-[color:var(--border-default)] bg-[color:var(--surface-app)] px-3 py-2 text-[14px] outline-none focus:border-[color:var(--brand-primary)] disabled:opacity-60"
          />
          {readOnly ? null : (
            <>
              <button
                type="button"
                onClick={() => draftCents !== null && save(draftCents)}
                disabled={!changed || pending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[color:var(--brand-primary)] px-3.5 py-2 text-[13px] font-semibold text-brand-ink hover:bg-[color:var(--brand-primary)]/90 disabled:opacity-50"
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("save")}
              </button>
              {view.chosenCents !== null && view.suggestion.cents !== null ? (
                <button
                  type="button"
                  onClick={() => save(null)}
                  disabled={pending}
                  className="rounded-lg border border-[color:var(--border-default)] px-3.5 py-2 text-[13px] font-medium hover:bg-[color:var(--surface-app)] disabled:opacity-50"
                >
                  {t("useSuggestion")}
                </button>
              ) : null}
            </>
          )}
        </div>
        <SuggestionNote view={view} money={money} />
      </div>

      {outcome}
      {plan?.belowMinimums ? <Notice tone="warn">{t("belowMinimums")}</Notice> : null}
      {plan?.rateUnknown ? <Notice tone="info">{t("rateUnknown")}</Notice> : null}
      {view.unconverted > 0 ? (
        <Notice tone="info">{t("unconverted", { count: view.unconverted })}</Notice>
      ) : null}

      {plan && plan.months !== null && plan.balancePoints.length > 1 ? (
        <BalanceChart points={plan.balancePoints} label={t("chartLabel")} />
      ) : null}

      <DebtOrder view={view} plan={plan} money={money} />
    </section>
  );
}

type Money = (cents: number) => React.ReactNode;

function Outcome({
  plan,
  intlLocale,
  money,
}: {
  plan: PayoffPlan | null;
  intlLocale: string;
  money: Money;
}) {
  const t = useTranslations("debts");
  if (!plan) return <Notice tone="info">{t("noAmount")}</Notice>;
  if (plan.months === null) return <Notice tone="warn">{t("neverEnds")}</Notice>;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Stat label={t("debtFree")}>
        <span>{payoffDate(plan.months, intlLocale)}</span>
        <span className="block text-[11.5px] font-normal text-[color:var(--text-tertiary)]">
          {t("inMonths", { count: plan.months })}
        </span>
      </Stat>
      <Stat label={t("monthly")}>{money(plan.monthlyCents)}</Stat>
      <Stat label={t("interest")}>{money(plan.totalInterestCents)}</Stat>
    </div>
  );
}

/** Where the suggested amount comes from, and the minimums it can't go under. */
function SuggestionNote({ view, money }: { view: DebtPlanView; money: Money }) {
  const t = useTranslations("debts");
  const { cents, source, minimumsCents } = view.suggestion;
  const why =
    source === "surplus"
      ? t("suggestion.surplus", { months: view.monthsOfData })
      : t(`suggestion.${source}`);
  return (
    <p className="mt-2 text-[11.5px] text-[color:var(--text-tertiary)]">
      {cents !== null ? (
        <>
          {t("suggested")} <span className="tnum">{money(cents)}</span>.{" "}
        </>
      ) : null}
      {why}
      {minimumsCents > 0 ? (
        <>
          {" "}
          {t("minimums")} <span className="tnum">{money(minimumsCents)}</span>.
        </>
      ) : null}
    </p>
  );
}

/** The debts in the order the plan pays them, with when each one is done. */
function DebtOrder({
  view,
  plan,
  money,
}: {
  view: DebtPlanView;
  plan: PayoffPlan | null;
  money: Money;
}) {
  const t = useTranslations("debts");
  const byId = new Map(view.debts.map((d) => [d.id, d]));
  const order = plan ? plan.debts : view.debts.map((d) => ({ id: d.id, months: null }));
  return (
    <div>
      <h3 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[color:var(--text-tertiary)]">
        {t("order")}
      </h3>
      <ol className="mt-2 divide-y divide-[color:var(--border-default)]">
        {order.map((p, i) => {
          const d = byId.get(p.id);
          if (!d) return null;
          const rate = d.rateBps === null ? t("rateMissing") : t("rate", { rate: d.rateBps / 100 });
          const done = p.months === null ? "" : ` · ${t("paidIn", { count: p.months })}`;
          return (
            <li key={d.id} className="flex items-center gap-3 py-2.5 text-[13px]">
              <span className="tnum w-5 text-[color:var(--text-tertiary)]">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{d.name}</div>
                <div className="text-[11px] text-[color:var(--text-tertiary)]">
                  {rate}
                  {done}
                </div>
              </div>
              <span className="tnum shrink-0 font-semibold">{money(d.balanceCents)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-[color:var(--surface-app)] px-3 py-2.5">
      <div className="text-[11px] text-[color:var(--text-tertiary)]">{label}</div>
      <div className="tnum mt-0.5 text-[15px] font-semibold">{children}</div>
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "info"; children: React.ReactNode }) {
  const Icon = tone === "warn" ? AlertTriangle : Info;
  const cls =
    tone === "warn"
      ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300"
      : "border-[color:var(--border-default)] bg-[color:var(--surface-app)] text-[color:var(--text-secondary)]";
  return (
    <div className={`flex gap-2 rounded-lg border px-3 py-2 text-[12.5px] ${cls}`}>
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <p>{children}</p>
    </div>
  );
}

/** Total owed month by month, falling to zero. */
function BalanceChart({ points, label }: { points: number[]; label: string }) {
  const w = 600;
  const h = 120;
  const max = Math.max(...points) || 1;
  const xy = points.map((v, i) => [(i / (points.length - 1)) * w, h - (v / max) * (h - 6) - 1]);
  const line = xy.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x?.toFixed(1)},${y?.toFixed(1)}`);
  const d = line.join(" ");
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      className="block h-28 w-full"
    >
      <title>{label}</title>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill="var(--brand-primary)" fillOpacity={0.12} />
      <path
        d={d}
        fill="none"
        stroke="var(--brand-primary)"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
