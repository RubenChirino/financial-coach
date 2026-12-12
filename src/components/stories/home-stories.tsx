import { CalendarRange } from "lucide-react";
import { useTranslations } from "next-intl";
import type { HubId } from "@/components/shell/hubs";
import { monthName } from "@/lib/format/month";
import type { InsightKind, InsightView } from "@/lib/insights/engine";
import type { InsightVisual as Visual } from "@/lib/insights/visuals";
import type { MonthlyRecap } from "@/lib/recap/data";
import { InsightIcon } from "./insight-icon";
import { InsightVisual } from "./insight-visual";
import { recapSlides } from "./recap-slides";
import { InsightBody, type ListedInsight, StoriesRow } from "./stories-row";
import { Slide } from "./story-parts";
import type { Story } from "./story-viewer";

/** The tide each insight's story is drawn on: the hub it is about. */
const HUB: Record<InsightKind, HubId> = {
  overspend: "plan",
  needs_review: "money",
  recurring_increase: "money",
  low_balance: "money",
  on_track: "home",
  goal_near: "plan",
  invest_alert: "invest",
  invest_paused: "invest",
};

/**
 * The stories on Home: the monthly recap first, then one per insight. Every
 * slide is rendered here, on the server; the client only moves between them.
 */
export function HomeStories({
  insights,
  visuals,
  recap,
  currency,
  intlLocale,
}: {
  insights: readonly InsightView[];
  visuals: ReadonlyMap<string, Visual>;
  recap: MonthlyRecap | null;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("recap");
  const slides = recap ? recapSlides({ recap, currency, intlLocale }) : [];
  const stories: Story[] = [
    ...(recap && slides.length > 0
      ? [
          {
            key: `recap:${recap.month}`,
            title: t("title", { month: monthName(recap.month, intlLocale) }),
            hub: "home" as const,
            icon: (
              <span
                aria-hidden
                className="flex size-9 shrink-0 items-center justify-center rounded-control bg-glass-3 text-hub-accent"
              >
                <CalendarRange className="size-4.5" />
              </span>
            ),
            slides,
          },
        ]
      : []),
    ...insights.map((i) => {
      const visual = visuals.get(i.key);
      return {
        key: i.key,
        title: i.title,
        hub: HUB[i.kind],
        // Client components get only the fields they show, never `metrics`.
        icon: <InsightIcon insight={{ kind: i.kind, severity: i.severity }} />,
        slides: [
          {
            key: "insight",
            content: (
              <Slide headline={<InsightBody insight={{ body: i.body, currency: i.currency }} />}>
                {visual ? (
                  <InsightVisual
                    visual={visual}
                    currency={i.currency ?? currency}
                    intlLocale={intlLocale}
                  />
                ) : null}
              </Slide>
            ),
          },
        ],
        action: { href: i.actionHref, label: i.actionLabel },
        dismissible: true,
      };
    }),
  ];
  return <StoriesRow stories={stories} insights={insights.map(listedInsight)} />;
}

/**
 * Only what the "See all" list shows crosses to the client: no `metrics`.
 */
export function listedInsight(i: InsightView): ListedInsight {
  return {
    key: i.key,
    kind: i.kind,
    severity: i.severity,
    title: i.title,
    body: i.body,
    currency: i.currency,
    actionLabel: i.actionLabel,
    actionHref: i.actionHref,
  };
}
