"use client";

import { CalendarClock, Check, Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { LiquidGauge } from "@/components/charts/liquid-gauge";
import { Money } from "@/components/money/money";
import { useToast } from "@/components/toaster";
import { Badge } from "@/components/ui/badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { GlassCard } from "@/components/ui/glass-card";
import { IconButton } from "@/components/ui/icon-button";
import type { Goal } from "@/db/schema";
import { deleteGoalAction } from "@/lib/goals/actions";
import { countdown, type GoalPace, goalPace } from "@/lib/goals/pace";

/** One goal as a vessel filling up, with what its deadline asks for. */
export function GoalCard({
  goal,
  now,
  currency,
  intlLocale,
  readOnly,
  onEdit,
}: {
  goal: Goal;
  now: Date;
  currency: string;
  intlLocale: string;
  readOnly: boolean;
  onEdit: () => void;
}) {
  const t = useTranslations("goals");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const confirm = useConfirm();
  const toast = useToast();
  const p = goalPace(goal, now);
  const money = (cents: number, round = false) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} round={round} />
  );

  async function remove() {
    const ok = await confirm({
      title: t("deleteConfirm"),
      description: t("deleteBody", { title: goal.title }),
      confirmLabel: tCommon("delete"),
      cancelLabel: tCommon("cancel"),
      danger: true,
    });
    if (!ok) return;
    startTransition(async () => {
      const res = await deleteGoalAction(goal.id).catch(() => ({ ok: false }));
      if (!res.ok) {
        toast.error({ title: t("errorGeneric") });
        return;
      }
      toast.success({ title: t("deleted"), description: goal.title });
      router.refresh();
    });
  }

  return (
    <GlassCard asChild className="flex h-full flex-col gap-4">
      <article aria-labelledby={`goal-${goal.id}`}>
        <div className="flex items-center gap-4">
          <LiquidGauge value={p.ratio} size={104} tone={p.done ? "gain" : "hub"}>
            <span aria-hidden className="text-title">
              {goal.emoji}
            </span>
            <span className="text-subhead font-semibold tnum">
              {/* Rounded down: 99.7 % isn't there yet. */}
              {new Intl.NumberFormat(intlLocale, { style: "percent" }).format(
                wholePercent(goal.savedCents, goal.targetCents) / 100,
              )}
            </span>
          </LiquidGauge>
          <div className="min-w-0 flex-1">
            <h3
              id={`goal-${goal.id}`}
              className="text-headline text-ink-1 [overflow-wrap:anywhere]"
            >
              {goal.title}
            </h3>
            <p className="mt-0.5 text-callout text-ink-2">
              {t.rich("savedOf", {
                saved: () => (
                  <span className="font-semibold text-ink-1">{money(goal.savedCents)}</span>
                ),
                target: () => money(goal.targetCents, goal.targetCents % 100 === 0),
              })}
            </p>
            <div className="mt-2">
              <Deadline goal={goal} pace={p} intlLocale={intlLocale} />
            </div>
          </div>
        </div>

        {goal.notes ? (
          <p className="text-subhead whitespace-pre-line text-ink-2 [overflow-wrap:anywhere]">
            {goal.notes}
          </p>
        ) : null}

        <div className="mt-auto flex items-end justify-between gap-3 border-t border-stroke pt-3">
          <p className="text-subhead text-ink-2">
            {p.done
              ? t("reachedBody")
              : t.rich(p.monthlyCents === null ? "leftToSave" : "needs", {
                  amount: () => (
                    <span className="font-semibold text-ink-1">
                      {money(
                        p.monthlyCents ?? p.leftCents,
                        (p.monthlyCents ?? p.leftCents) % 100 === 0,
                      )}
                    </span>
                  ),
                })}
          </p>
          {readOnly ? null : (
            <div className="flex shrink-0 gap-1">
              <IconButton
                label={t("editNamed", { title: goal.title })}
                variant="plain"
                size="sm"
                onClick={onEdit}
                disabled={pending}
              >
                <Pencil aria-hidden />
              </IconButton>
              <IconButton
                label={t("deleteNamed", { title: goal.title })}
                variant="plain"
                size="sm"
                onClick={() => void remove()}
                disabled={pending}
              >
                <Trash2 aria-hidden />
              </IconButton>
            </div>
          )}
        </div>
      </article>
    </GlassCard>
  );
}

/** The countdown: how long is left and the date, or that the goal is reached or late. */
function Deadline({
  goal,
  pace: p,
  intlLocale,
}: {
  goal: Goal;
  pace: GoalPace;
  intlLocale: string;
}) {
  const t = useTranslations("goals");
  if (p.done) {
    return (
      <Badge tone="gain">
        <Check aria-hidden />
        {t("completed")}
      </Badge>
    );
  }
  if (!goal.deadline || p.daysLeft === null) return <Badge>{t("noDeadline")}</Badge>;
  const date = new Intl.DateTimeFormat(intlLocale, { dateStyle: "medium", timeZone: "UTC" }).format(
    goal.deadline,
  );
  const left = countdown(p.daysLeft);
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-subhead text-ink-3">
      <Badge tone={p.daysLeft < 0 ? "loss" : p.daysLeft < 30 ? "warn" : "neutral"}>
        <CalendarClock aria-hidden />
        {p.daysLeft < 0
          ? t("overdue")
          : t(left.unit === "days" ? "daysLeft" : "monthsLeft", { count: left.count })}
      </Badge>
      {date}
    </p>
  );
}

/** Whole percent saved, rounded down, and under 100 until the goal is reached. */
export function wholePercent(savedCents: number, targetCents: number): number {
  if (targetCents <= 0) return savedCents > 0 ? 100 : 0;
  const pct = Math.max(0, Math.floor((savedCents * 100) / targetCents));
  return savedCents < targetCents ? Math.min(99, pct) : 100;
}
