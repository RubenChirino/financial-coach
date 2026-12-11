"use client";

import { ArrowRight, CalendarClock, Sparkles, TrendingUp, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { SensitiveText } from "@/components/money/sensitive-text";
import { IconButton } from "@/components/ui/icon-button";
import { dismissInsightAction } from "@/lib/insights/actions";
import type { InsightView } from "@/lib/insights/engine";
import { cn } from "@/lib/utils";

const TILE: Record<InsightView["severity"], string> = {
  warning: "bg-warn-soft text-warn",
  positive: "bg-gain-soft text-gain",
  info: "bg-brand-soft text-brand",
};

function iconFor(insight: InsightView) {
  if (insight.severity === "warning") return TriangleAlert;
  if (insight.severity === "positive") return TrendingUp;
  return insight.kind === "goal_near" ? Sparkles : CalendarClock;
}

/**
 * The active insights as cards in one row that scrolls sideways. Each links
 * to the screen that deals with it and can be dismissed for 30 days.
 */
export function InsightRow({
  insights,
  title,
  dismissLabel,
}: {
  insights: readonly InsightView[];
  title: string;
  dismissLabel: string;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const shown = insights.filter((i) => !dismissed.has(i.key));
  if (shown.length === 0) return null;

  const dismiss = (key: string) => {
    setDismissed((prev) => new Set(prev).add(key));
    start(async () => {
      const ok = await dismissInsightAction(key).then(
        (r) => r.ok,
        () => false,
      );
      // Not saved: put it back rather than hide it until the next visit.
      if (!ok) {
        setDismissed((prev) => new Set([...prev].filter((k) => k !== key)));
        return;
      }
      router.refresh();
    });
  };

  return (
    <section aria-label={title} className="space-y-3">
      <h2 className="text-headline text-ink-1">{title}</h2>
      <ul className="-mx-4 m-0 flex snap-x list-none gap-3 overflow-x-auto px-4 pt-1 pb-8 -mt-1 -mb-8 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
        {shown.map((insight) => {
          const Icon = iconFor(insight);
          return (
            <li
              key={insight.key}
              className="glass relative flex w-[min(19rem,82vw)] shrink-0 snap-start scroll-ml-4 flex-col gap-2 rounded-card p-4"
            >
              <div className="flex items-start gap-3 pr-8">
                <span
                  aria-hidden
                  className={cn(
                    "flex size-9 shrink-0 items-center justify-center rounded-control",
                    TILE[insight.severity],
                  )}
                >
                  <Icon className="size-4.5" />
                </span>
                <h3 className="min-w-0 self-center text-callout font-semibold text-ink-1">
                  {insight.title}
                </h3>
              </div>
              <p className="text-subhead text-ink-2">
                {insight.currency === null ? (
                  insight.body
                ) : (
                  <SensitiveText>{insight.body}</SensitiveText>
                )}
              </p>
              <Link
                href={insight.actionHref}
                className="mt-auto inline-flex w-fit items-center gap-1 rounded-full text-subhead font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {insight.actionLabel}
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
              <IconButton
                label={`${dismissLabel}: ${insight.title}`}
                variant="plain"
                size="sm"
                className="absolute top-2 right-2"
                onClick={() => dismiss(insight.key)}
              >
                <X aria-hidden />
              </IconButton>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
