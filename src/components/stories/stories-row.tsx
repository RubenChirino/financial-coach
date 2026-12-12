"use client";

import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { SensitiveText } from "@/components/money/sensitive-text";
import { IconButton } from "@/components/ui/icon-button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { dismissInsightAction } from "@/lib/insights/actions";
import type { InsightView } from "@/lib/insights/engine";
import { InsightIcon } from "./insight-icon";
import { positionOf, type StoryPosition } from "./nav";
import { type Story, StoryViewer } from "./story-viewer";

/**
 * An insight as the "See all" list shows it: its text and link only. The raw
 * numbers behind the mini charts (`metrics`) stay on the server.
 */
export type ListedInsight = Pick<
  InsightView,
  "key" | "kind" | "severity" | "title" | "body" | "currency" | "actionLabel" | "actionHref"
>;

/**
 * "For you": the monthly recap and each insight as a tile that opens its
 * story, and "See all" with every insight in a list. An insight's story key
 * is its insight key, so dismissing it (30 days) removes both.
 */
export function StoriesRow({
  stories,
  insights,
}: {
  stories: readonly Story[];
  insights: readonly ListedInsight[];
}) {
  const t = useTranslations("stories");
  const router = useRouter();
  const [, start] = useTransition();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  // By key, so a refresh that changes the list never swaps the open story.
  const [open, setOpen] = useState<{ key: string; slide: number } | null>(null);

  const shown = stories.filter((s) => !dismissed.has(s.key));
  const listed = insights.filter((i) => !dismissed.has(i.key));
  if (shown.length === 0) return null;

  const at = positionOf(shown, open);
  const move = (to: StoryPosition | null) => {
    const story = to ? shown[to.story] : undefined;
    setOpen(to && story ? { key: story.key, slide: to.slide } : null);
  };

  const dismiss = (key: string) => {
    if (at) move(at.story + 1 < shown.length ? { story: at.story + 1, slide: 0 } : null);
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
    <section aria-labelledby="home-stories" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="home-stories" className="text-headline text-ink-1">
          {t("title")}
        </h2>
        {listed.length > 0 ? (
          <Sheet>
            <SheetTrigger className="rounded-full text-subhead font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
              {t("seeAll")}
            </SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>{t("title")}</SheetTitle>
                <SheetDescription>{t("seeAllDescription")}</SheetDescription>
              </SheetHeader>
              <ul className="m-0 list-none space-y-3 p-0">
                {listed.map((i) => (
                  <InsightItem key={i.key} insight={i} onDismiss={() => dismiss(i.key)} />
                ))}
              </ul>
            </SheetContent>
          </Sheet>
        ) : null}
      </div>
      <ul className="relative -mx-4 -mt-1 -mb-8 flex snap-x list-none gap-3 overflow-x-auto px-4 pt-1 pb-8 [scrollbar-width:none] md:mx-0 md:px-1 [&::-webkit-scrollbar]:hidden">
        {shown.map((s) => (
          <li key={s.key} className="shrink-0 snap-start scroll-ml-4">
            <button
              type="button"
              data-hub={s.hub}
              onClick={() => setOpen({ key: s.key, slide: 0 })}
              className="relative isolate flex h-40 w-32 flex-col justify-between overflow-hidden rounded-card border border-stroke bg-abyss p-3 text-left shadow-glass transition-[scale] duration-(--dur-1) hover:border-stroke-strong active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:w-36"
            >
              <span aria-hidden className="absolute inset-0 -z-10 bg-tide" />
              {s.icon}
              <span className="line-clamp-4 text-subhead font-semibold text-ink-1">{s.title}</span>
            </button>
          </li>
        ))}
      </ul>
      <StoryViewer stories={shown} at={at} onMove={move} onDismiss={dismiss} />
    </section>
  );
}

function InsightItem({ insight, onDismiss }: { insight: ListedInsight; onDismiss: () => void }) {
  const t = useTranslations("stories");
  return (
    <li className="surface-group relative flex items-start gap-3 p-4">
      <InsightIcon insight={insight} />
      <div className="min-w-0 flex-1 space-y-1.5 pr-7">
        <h3 className="text-callout font-semibold text-ink-1">{insight.title}</h3>
        <p className="text-subhead text-ink-2">
          <InsightBody insight={insight} />
        </p>
        <Link
          href={insight.actionHref}
          className="inline-flex w-fit items-center gap-1 rounded-full text-subhead font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {insight.actionLabel}
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
      <IconButton
        label={`${t("dismiss")}: ${insight.title}`}
        variant="plain"
        size="sm"
        className="absolute top-2 right-2"
        onClick={onDismiss}
      >
        <X aria-hidden />
      </IconButton>
    </li>
  );
}

/** The insight's sentence, blurred under privacy when it names an amount. */
export function InsightBody({ insight }: { insight: Pick<InsightView, "body" | "currency"> }) {
  return insight.currency === null ? insight.body : <SensitiveText>{insight.body}</SensitiveText>;
}
