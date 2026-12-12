import {
  AlertTriangle,
  ArrowRight,
  Bell,
  MessageCircle,
  PiggyBank,
  Repeat,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import type { ComponentType } from "react";
import { MarkResolvedButton } from "@/components/advisor/mark-resolved-button";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  CONFIDENCE_HIGH,
  CONFIDENCE_MEDIUM,
  type DigestPayload,
  type DigestStat,
} from "@/lib/advisor/digest";
import { cn } from "@/lib/utils";

interface DigestStrings {
  eyebrow: string;
  brief: string;
  discuss: string;
  markResolved: string;
  markResolvedDone: string;
  markResolvedNone: string;
}

type Icon = ComponentType<{ className?: string; strokeWidth?: number }>;

const KIND_STYLE: Record<
  "warning" | "positive" | "suggestion" | "neutral",
  { className: string; Icon: Icon }
> = {
  warning: { className: "bg-warn-soft text-warn", Icon: AlertTriangle },
  positive: { className: "bg-gain-soft text-gain", Icon: TrendingUp },
  suggestion: { className: "bg-brand-soft text-brand", Icon: Sparkles },
  neutral: { className: "bg-chip text-ink-2", Icon: Bell },
};

const STAT_STYLE: Record<DigestStat["iconKey"], { className: string; Icon: Icon }> = {
  savings: { className: "bg-gain-soft text-gain", Icon: PiggyBank },
  subs: { className: "bg-brand-soft text-brand", Icon: Repeat },
  alerts: { className: "bg-warn-soft text-warn", Icon: Bell },
  confidence: { className: "bg-chip text-ink-2", Icon: ShieldCheck },
};

/** At most this many dots; more shows as "+N". */
const MAX_DOTS = 8;

/**
 * The small picture under a stat: a dot per subscription or alert, and how
 * far the coach's confidence has come on its three steps. Decorative: the
 * value above says the same.
 */
function StatVisual({ stat }: { stat: DigestStat }) {
  const raw = stat.raw;
  if (raw === null) return null;
  if (stat.iconKey === "confidence") {
    const level = raw >= CONFIDENCE_HIGH ? 3 : raw >= CONFIDENCE_MEDIUM ? 2 : 1;
    return (
      <span aria-hidden className="mt-3 flex gap-1">
        {[1, 2, 3].map((step) => (
          <span
            key={step}
            className={cn("h-1.5 flex-1 rounded-full", step <= level ? "bg-brand" : "bg-glass-3")}
          />
        ))}
      </span>
    );
  }
  if (stat.iconKey === "subs" || stat.iconKey === "alerts") {
    if (raw === 0) return null;
    const dots = Math.min(raw, MAX_DOTS);
    return (
      <span aria-hidden className="mt-3 flex items-center gap-1">
        {Array.from({ length: dots }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: identical dots in a fixed order
            key={i}
            className={cn(
              "h-2 w-2 rounded-full",
              stat.iconKey === "alerts" ? "bg-warn" : "bg-brand",
            )}
          />
        ))}
        {raw > MAX_DOTS ? (
          <span className="text-micro text-ink-3 tnum">+{raw - MAX_DOTS}</span>
        ) : null}
      </span>
    );
  }
  // Savings: rising bars, a reminder that it adds up month after month.
  return (
    <span aria-hidden className="mt-3 flex h-4 items-end gap-0.5">
      {[0.35, 0.55, 0.75, 1].map((h) => (
        <span
          key={h}
          className="w-1.5 rounded-xs bg-gain"
          style={{ height: `${h * 100}%`, opacity: 0.4 + h * 0.6 }}
        />
      ))}
    </span>
  );
}

export function DigestFeed({
  digest,
  todayLabel,
  strings,
  emptyTitle,
  emptyBody,
  emptyAction,
  topInsightKey,
}: {
  digest: DigestPayload;
  todayLabel: string;
  strings: DigestStrings;
  emptyTitle: string;
  emptyBody: string;
  emptyAction: string;
  /** ID of the highest-severity active insight — target of "Mark resolved". */
  topInsightKey: string | null;
}) {
  if (digest.isEmpty) {
    return (
      <EmptyState
        className="glass rounded-card"
        Icon={Sparkles}
        title={emptyTitle}
        description={emptyBody}
        action={
          <Button asChild>
            <Link href="/settings/bank">{emptyAction}</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <section aria-labelledby="coach-brief" className="glass rounded-card p-5 md:p-7">
        <div className="mb-4 flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-9 w-9 items-center justify-center rounded-control bg-brand-soft text-brand"
          >
            <Sparkles className="h-4 w-4" strokeWidth={2.25} />
          </span>
          <div>
            <div className="text-micro font-semibold uppercase tracking-[0.08em] text-ink-3">
              {strings.eyebrow}
            </div>
            <div className="text-subhead font-semibold text-ink-2">
              {strings.brief} · {todayLabel}
            </div>
          </div>
        </div>
        <p id="coach-brief" className="max-w-3xl text-title font-semibold text-ink-1">
          {digest.headline}
        </p>

        {digest.items.length > 0 ? (
          <ol className="mt-5 grid gap-2 sm:grid-cols-3">
            {digest.items.map((item, i) => (
              <li key={item.key} className="rounded-control bg-nest p-3">
                <div className="text-micro font-semibold text-ink-3 tnum">{i + 1}</div>
                <div className="mt-0.5 text-subhead font-semibold text-ink-1">{item.title}</div>
                <div className="mt-0.5 text-caption text-ink-2">{item.body}</div>
              </li>
            ))}
          </ol>
        ) : null}

        <div className="mt-5 flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/advisor?tab=chat">
              <MessageCircle className="h-4 w-4" />
              {strings.discuss}
            </Link>
          </Button>
          <MarkResolvedButton
            topInsightKey={topInsightKey}
            label={strings.markResolved}
            resolvedLabel={strings.markResolvedDone}
            noneLabel={strings.markResolvedNone}
          />
        </div>
      </section>

      {digest.items.length > 0 ? (
        <ul className="glass divide-y divide-stroke rounded-card">
          {digest.items.map((item) => {
            const k = KIND_STYLE[item.kind];
            return (
              <li key={item.key} className="flex gap-3 p-4 md:p-5">
                <span
                  aria-hidden
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-control",
                    k.className,
                  )}
                >
                  <k.Icon className="h-4 w-4" strokeWidth={2} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-callout font-semibold text-ink-1">{item.title}</div>
                  <p className="mt-1 mb-2.5 text-subhead leading-relaxed text-ink-2">{item.body}</p>
                  <Button asChild size="sm" variant="glass">
                    <Link href={item.actionHref}>
                      {item.actionLabel}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {digest.stats.map((s) => {
          const st = STAT_STYLE[s.iconKey];
          return (
            <div key={s.key} className="glass min-w-0 rounded-card p-4">
              <span
                aria-hidden
                className={cn(
                  "mb-2.5 flex h-8 w-8 items-center justify-center rounded-control",
                  st.className,
                )}
              >
                <st.Icon className="h-4 w-4" />
              </span>
              <div className="text-caption font-medium text-ink-3">{s.label}</div>
              <div className="mt-0.5 text-headline font-semibold text-ink-1 tnum">{s.value}</div>
              <StatVisual stat={s} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
