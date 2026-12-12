"use client";

import Link from "next/link";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const pill = (active: boolean) =>
  cn(
    "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-callout font-semibold transition-colors duration-(--dur-1) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
    active
      ? "bg-ink-1 text-abyss"
      : "border border-stroke bg-glass-1 text-ink-2 hover:bg-glass-2 hover:text-ink-1",
  );

const row =
  "flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

/**
 * Scrolls the row (never the page) so the current pill is in the middle when
 * there are more than fit: on a phone it may start past the edge.
 */
function useCurrentInView(current: string | undefined): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>(`[data-pill="${CSS.escape(current ?? "")}"]`);
    if (!el || !active) return;
    const offset = active.getBoundingClientRect().left - el.getBoundingClientRect().left;
    el.scrollLeft += offset - (el.clientWidth - active.offsetWidth) / 2;
  }, [current]);
  return ref;
}

export interface PillLink {
  href: string;
  label: ReactNode;
  /** The section the page is on. */
  active: boolean;
}

/**
 * Section links as pills ("Transactions · Accounts · Subscriptions"): a <nav>
 * of real links, the current one marked `aria-current="page"`. Scrolls
 * sideways on narrow screens.
 */
export function PillLinks({
  items,
  label,
  className,
}: {
  items: readonly PillLink[];
  /** Names the <nav>, e.g. "Money sections". */
  label: string;
  className?: string;
}) {
  const ref = useCurrentInView(items.find((it) => it.active)?.href);
  return (
    <nav ref={ref} aria-label={label} className={cn(row, className)}>
      {items.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          data-pill={it.href}
          aria-current={it.active ? "page" : undefined}
          className={pill(it.active)}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}

export interface PillTab<T extends string> {
  value: T;
  label: ReactNode;
}

/**
 * Tabs that switch panels in place ("Portfolio · Ideas · History · Alerts").
 * WAI-ARIA tabs: one Tab stop, arrow keys move and activate, each tab names
 * its panel. Give each panel `id={tabPanelId(idBase, value)}`,
 * `role="tabpanel"` and `aria-labelledby={tabId(idBase, value)}`.
 */
export function PillTabs<T extends string>({
  tabs,
  value,
  onChange,
  idBase,
  label,
  className,
}: {
  tabs: readonly PillTab<T>[];
  value: T;
  onChange: (value: T) => void;
  idBase: string;
  label: string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const rowRef = useCurrentInView(value);
  function move(to: number) {
    const i = (to + tabs.length) % tabs.length;
    const next = tabs[i];
    if (!next) return;
    onChange(next.value);
    refs.current[i]?.focus();
  }
  return (
    <div ref={rowRef} role="tablist" aria-label={label} className={cn(row, className)}>
      {tabs.map((t, i) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            data-pill={t.value}
            id={tabId(idBase, t.value)}
            aria-selected={active}
            aria-controls={tabPanelId(idBase, t.value)}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") move(i + 1);
              else if (e.key === "ArrowLeft") move(i - 1);
              else if (e.key === "Home") move(0);
              else if (e.key === "End") move(tabs.length - 1);
              else return;
              e.preventDefault();
            }}
            className={pill(active)}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export function tabId(idBase: string, value: string): string {
  return `${idBase}-tab-${value}`;
}

export function tabPanelId(idBase: string, value: string): string {
  return `${idBase}-panel-${value}`;
}
