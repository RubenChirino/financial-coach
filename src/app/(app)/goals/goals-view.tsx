"use client";

import { Plus, RefreshCw, Target } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { Bullet } from "@/components/charts/bullet";
import { HeroAmount } from "@/components/money/hero-amount";
import { Money } from "@/components/money/money";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import type { Goal } from "@/db/schema";
import { recomputeGoalsProgressAction } from "@/lib/goals/actions";
import type { GoalTotals } from "@/lib/goals/pace";
import { GoalCard } from "./goal-card";
import { GoalForm } from "./goal-form";

/** What the user usually has left each month, from the last six. */
export interface UsualSaving {
  /** Null when no month could be used. */
  cents: number | null;
  /** Months it comes from, of the last six. */
  monthsUsed: number;
  /** Months left out for lack of an exchange rate. */
  monthsMissing: number;
}

export function GoalsView({
  goals,
  totals,
  now,
  usual,
  currency,
  intlLocale,
  readOnly,
}: {
  goals: readonly Goal[];
  /** All of them together, in `currency`. */
  totals: GoalTotals;
  /** When the page was made, so server and browser count the same days. */
  now: Date;
  /** Null without a month of history. */
  usual: UsualSaving | null;
  /** The home currency. Each goal is shown in its own. */
  currency: string;
  intlLocale: string;
  /** Guests see the goals but can't change them. */
  readOnly: boolean;
}) {
  const t = useTranslations("goals");
  const [form, setForm] = useState<{ goal: Goal | null } | null>(null);
  const add = readOnly ? null : (
    <Button onClick={() => setForm({ goal: null })}>
      <Plus aria-hidden />
      {t(goals.length === 0 ? "addFirst" : "newGoal")}
    </Button>
  );
  // Reached goals go last; the rest keep the newest first.
  const isDone = (g: Goal) => g.savedCents >= g.targetCents;
  const sorted = [...goals.filter((g) => !isDone(g)), ...goals.filter(isDone)];

  return (
    <div className="space-y-4">
      {goals.length === 0 ? (
        <EmptyState
          Icon={Target}
          title={t("emptyTitle")}
          description={t("emptyBody")}
          action={add ?? undefined}
        />
      ) : (
        <>
          <Summary
            goalCount={goals.length}
            totals={totals}
            usual={usual}
            currency={currency}
            intlLocale={intlLocale}
          >
            {add}
            {!readOnly && goals.some((g) => g.categoryId !== null) ? <SyncProgress /> : null}
          </Summary>
          <ul
            aria-label={t("title")}
            className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-2 xl:grid-cols-3"
          >
            {sorted.map((g) => (
              <li key={g.id} className="min-w-0">
                <GoalCard
                  goal={g}
                  now={now}
                  intlLocale={intlLocale}
                  readOnly={readOnly}
                  onEdit={() => setForm({ goal: g })}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {form ? (
        <GoalForm
          goal={form.goal}
          currency={form.goal?.currency ?? currency}
          intlLocale={intlLocale}
          onClose={() => setForm(null)}
        />
      ) : null}
    </div>
  );
}

/** Saved so far, and whether the usual monthly saving covers the deadlines. */
function Summary({
  goalCount,
  totals,
  usual,
  currency,
  intlLocale,
  children,
}: {
  goalCount: number;
  totals: GoalTotals;
  usual: UsualSaving | null;
  currency: string;
  intlLocale: string;
  children: ReactNode;
}) {
  const t = useTranslations("goals");
  // With cents: shown in another currency, whole amounts could round to the
  // same figure on both sides of a comparison.
  const money = (cents: number) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  const needed = totals.monthlyCents;
  const missing = totals.monthlyUnconverted;
  const left = usual?.cents ?? null;
  const enough = left !== null && needed !== null && left >= needed;
  return (
    <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
      <section aria-labelledby="goals-saved" className="flex flex-col justify-center gap-4 py-2">
        <div>
          <h2 id="goals-saved" className="text-callout font-medium text-ink-2">
            {t("savedTotal")}
          </h2>
          {totals.counted === 0 ? (
            <p className="figure text-hero text-ink-1">—</p>
          ) : (
            <HeroAmount cents={totals.savedCents} currency={currency} intlLocale={intlLocale} />
          )}
          <p className="mt-1 text-callout text-ink-2">
            {totals.counted === 0 ? null : (
              <>{t.rich("ofTarget", { amount: () => money(totals.targetCents) })} · </>
            )}
            {t("goalCount", { count: goalCount })}
            {totals.reached > 0 ? ` · ${t("reachedCount", { count: totals.reached })}` : null}
          </p>
          {totals.unconverted.length > 0 ? (
            <p className="mt-1 text-subhead text-ink-3">
              {t("unconverted", { currencies: totals.unconverted.join(", ") })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">{children}</div>
      </section>
      {missing.length > 0 ? (
        <GlassCard asChild>
          <section aria-labelledby="goals-pace" className="flex flex-col justify-center">
            <h2 id="goals-pace" className="text-headline">
              {t("paceTitle")}
            </h2>
            <p className="mt-1 text-callout text-ink-2">
              {t("paceGoalNoRate", { currencies: missing.join(", ") })}
            </p>
          </section>
        </GlassCard>
      ) : needed === null ? null : (
        <GlassCard asChild>
          <section aria-labelledby="goals-pace" className="flex flex-col justify-center">
            <h2 id="goals-pace" className="text-headline">
              {t("paceTitle")}
            </h2>
            <p className="mt-1 text-callout text-ink-2">
              {left === null
                ? t.rich(
                    usual === null
                      ? "paceUnavailable"
                      : usual.monthsMissing > 0
                        ? "paceNoRate"
                        : "paceUnknown",
                    { needed: () => money(needed) },
                  )
                : t.rich(
                    // Some months left out: "usually" is about the ones that could be used.
                    usual !== null && usual.monthsMissing > 0
                      ? enough
                        ? "paceEnoughKnown"
                        : "paceShortKnown"
                      : enough
                        ? "paceEnough"
                        : "paceShort",
                    {
                      needed: () => money(needed),
                      short: () => money(needed - left),
                    },
                  )}
            </p>
            {left === null || usual === null ? (
              <p className="mt-2 text-caption text-ink-3">{t("paceEven")}</p>
            ) : (
              <>
                <div aria-hidden className="mt-3">
                  <Bullet
                    value={Math.max(0, left)}
                    target={needed}
                    tone={enough ? "gain" : "warn"}
                  />
                </div>
                <dl className="m-0 mt-2 flex flex-wrap justify-between gap-x-6 gap-y-1 text-subhead text-ink-2">
                  <div className="flex gap-1.5">
                    <dt>{t("paceUsual")}</dt>
                    <dd className="m-0 font-semibold text-ink-1">{money(left)}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt>{t("paceNeeded")}</dt>
                    <dd className="m-0 font-semibold text-ink-1">{money(needed)}</dd>
                  </div>
                </dl>
                <p className="mt-2 text-caption text-ink-3">
                  {t("paceBasis", { count: usual.monthsUsed })} {t("paceEven")}
                  {usual.monthsMissing > 0
                    ? ` ${t("paceMissing", { count: usual.monthsMissing })}`
                    : null}
                </p>
              </>
            )}
          </section>
        </GlassCard>
      )}
    </div>
  );
}

/** Recounts goals tied to a budgeted category from what was left unspent. */
function SyncProgress() {
  const t = useTranslations("goals");
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const sync = () =>
    startTransition(async () => {
      const res = await recomputeGoalsProgressAction().catch(() => null);
      if (!res?.ok) {
        toast.error({ title: t("errorGeneric") });
        return;
      }
      toast.success({ title: t("syncDone", { count: res.data?.updated ?? 0 }) });
      router.refresh();
    });
  return (
    <Button variant="glass" onClick={sync} disabled={pending}>
      <RefreshCw aria-hidden className={pending ? "animate-spin" : undefined} />
      {t("syncProgress")}
    </Button>
  );
}
