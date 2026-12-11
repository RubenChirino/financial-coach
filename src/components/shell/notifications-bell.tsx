"use client";

import { Bell, CheckCheck, Loader2, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useTransition } from "react";
import { SensitiveText } from "@/components/money/sensitive-text";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  dismissAllInsightsAction,
  dismissInsightAction,
  listInsightsAction,
} from "@/lib/insights/actions";
import type { InsightView } from "@/lib/insights/engine";
import { cn } from "@/lib/utils";

const REFRESH_MS = 60 * 60 * 1000; // 1 hour

const SEVERITY_DOT: Record<InsightView["severity"], string> = {
  warning: "bg-loss",
  positive: "bg-gain",
  info: "bg-brand",
};

interface List {
  items: InsightView[];
  loading: boolean;
  dismiss: (key: string) => void;
  clearAll: () => void;
  refresh: () => void;
}

/**
 * Active insights. Insights are computed on read, so refreshing is just
 * reloading the list; it also reloads hourly while the app stays open. The
 * first list arrives with the server render (`initial`), so mounting costs
 * no request.
 */
function useInsightList(initial: InsightView[]): List {
  const [items, setItems] = useState<InsightView[]>(initial);
  const [loading, setLoading] = useState(false);
  const [, startRefresh] = useTransition();

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await listInsightsAction());
    } finally {
      setLoading(false);
    }
  }, []);

  // A server re-render (navigation refresh, `router.refresh()`) brings a new list.
  useEffect(() => setItems(initial), [initial]);

  useEffect(() => {
    const id = setInterval(() => startRefresh(reload), REFRESH_MS);
    return () => clearInterval(id);
  }, [reload]);

  return {
    items,
    loading,
    dismiss(key) {
      setItems((prev) => prev.filter((i) => i.key !== key));
      void dismissInsightAction(key);
    },
    clearAll() {
      setItems([]);
      void dismissAllInsightsAction();
    },
    refresh: () => startRefresh(reload),
  };
}

/**
 * The bell in the top bar, with a count of active insights. The list opens
 * as a popover under the bell from 768px and as a bottom sheet on phones.
 */
export function NotificationsBell({ initial }: { initial: InsightView[] }) {
  const t = useTranslations("shell");
  const list = useInsightList(initial);
  const [sheetOpen, setSheetOpen] = useState(false);
  const count = list.items.length;
  const label = count > 0 ? t("notificationsWithCount", { count }) : t("notifications");

  const button = (
    <>
      <Bell aria-hidden className="size-[18px]" strokeWidth={2} />
      {count > 0 ? (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-brand px-1 text-micro font-bold text-brand-ink tnum normal-case"
        >
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </>
  );
  const trigger =
    "relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-stroke bg-glass-2 text-ink-1 transition-colors duration-(--dur-1) hover:bg-glass-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";

  return (
    <>
      <div className="hidden md:block">
        <Popover>
          <PopoverTrigger aria-label={label} title={label} className={trigger}>
            {button}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[22rem] p-0">
            <NotificationList list={list} heading={<h2>{t("notifications")}</h2>} />
          </PopoverContent>
        </Popover>
      </div>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetTrigger aria-label={label} title={label} className={cn(trigger, "md:hidden")}>
          {button}
        </SheetTrigger>
        <SheetContent side="bottom" className="px-0 pb-4">
          <NotificationList
            list={list}
            heading={<SheetTitle className="text-headline">{t("notifications")}</SheetTitle>}
            onFollow={() => setSheetOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}

function NotificationList({
  list,
  heading,
  onFollow,
}: {
  list: List;
  heading: React.ReactNode;
  /** Called when a notification's link is followed, to close a sheet. */
  onFollow?: () => void;
}) {
  const t = useTranslations("shell");
  const small =
    "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-caption font-medium text-ink-2 transition-colors hover:bg-glass-2 hover:text-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-stroke px-4 py-3 pr-12 text-callout font-semibold md:pr-3">
        {heading}
        <div className="flex items-center gap-1">
          {list.items.length > 0 ? (
            <button type="button" onClick={list.clearAll} className={small}>
              <CheckCheck aria-hidden className="size-3.5" />
              {t("notificationsClearAll")}
            </button>
          ) : null}
          <button type="button" onClick={list.refresh} className={small}>
            {list.loading ? (
              <Loader2 aria-hidden className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw aria-hidden className="size-3.5" />
            )}
            {t("notificationsRefresh")}
          </button>
        </div>
      </div>
      {list.items.length === 0 ? (
        <p className="px-4 py-8 text-center text-callout text-ink-2">{t("notificationsEmpty")}</p>
      ) : (
        <ul className="max-h-[min(60dvh,26rem)] overflow-y-auto">
          {list.items.map((it) => (
            <li
              key={it.key}
              className="flex gap-3 border-b border-stroke px-4 py-3 last:border-b-0"
            >
              <span
                aria-hidden
                className={cn("mt-1.5 size-2 shrink-0 rounded-full", SEVERITY_DOT[it.severity])}
              />
              <div className="min-w-0 flex-1">
                <p className="text-callout font-semibold text-ink-1">{it.title}</p>
                <p className="mt-0.5 text-subhead text-ink-2">
                  {it.currency === null ? it.body : <SensitiveText>{it.body}</SensitiveText>}
                </p>
                {it.actionHref ? (
                  <Link
                    href={it.actionHref}
                    onClick={(e) => {
                      // The layout survives navigation, so close what the list sits in.
                      e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
                      onFollow?.();
                    }}
                    className="mt-1 inline-block text-subhead font-semibold text-brand hover:underline"
                  >
                    {it.actionLabel} →
                  </Link>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => list.dismiss(it.key)}
                aria-label={t("notificationsDismiss")}
                title={t("notificationsDismiss")}
                className="flex size-8 shrink-0 items-center justify-center self-start rounded-full text-ink-2 transition-colors hover:bg-glass-2 hover:text-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
