"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { BrandMark } from "@/components/brand/brand-mark";
import { HubIcon } from "./hub-icon";
import { type Hub, hubFor } from "./hubs";

/**
 * How a hub link marks itself: `aria-current="page"` on the hub's own page,
 * "true" anywhere else inside the hub, nothing outside it.
 */
function current(pathname: string, hub: Hub): "page" | "true" | undefined {
  if (hubFor(pathname) !== hub.id) return undefined;
  return pathname === hub.href ? "page" : "true";
}

/**
 * The desktop rail (from 768px): a slim glass column with the brand mark and
 * one link per hub, its label under the icon.
 */
export function Rail({ hubs, appName }: { hubs: readonly Hub[]; appName: string }) {
  const t = useTranslations();
  const pathname = usePathname();
  return (
    <nav
      aria-label={t("shell.main")}
      className="fixed inset-y-0 left-0 z-30 hidden w-19 flex-col items-center gap-1 border-r border-stroke bg-glass-1 py-4 glass-blur md:flex"
    >
      <Link
        href="/"
        className="mb-5 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <BrandMark label={appName} />
      </Link>
      {hubs.map((hub) => {
        const at = current(pathname, hub);
        return (
          <Link
            key={hub.id}
            href={hub.href}
            aria-current={at}
            data-active={at ? "" : undefined}
            className="group flex w-16 flex-col items-center gap-1 rounded-control py-1.5 text-caption font-medium text-ink-2 transition-colors duration-(--dur-1) hover:text-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand data-active:text-ink-1"
          >
            <span className="flex h-8 w-12 items-center justify-center rounded-full transition-colors duration-(--dur-2) group-hover:bg-glass-2 group-data-active:bg-brand-soft group-data-active:text-brand">
              <HubIcon name={hub.icon} className="size-5" />
            </span>
            {t(hub.label)}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The phone tab bar (below 768px): a floating glass pill above the home
 * indicator, one tab per hub. `data-tabbar` lets fixed elements elsewhere
 * (toasts, the progress stack) lift above it.
 */
export function TabBar({ hubs }: { hubs: readonly Hub[] }) {
  const t = useTranslations();
  const pathname = usePathname();
  return (
    <nav
      data-tabbar=""
      aria-label={t("shell.main")}
      className="fixed inset-x-3 bottom-[max(env(safe-area-inset-bottom),0.75rem)] z-30 flex h-16 items-stretch rounded-full border border-stroke bg-glass-2 px-1.5 shadow-float glass-blur md:hidden"
    >
      {hubs.map((hub) => {
        const at = current(pathname, hub);
        return (
          <Link
            key={hub.id}
            href={hub.href}
            aria-current={at}
            data-active={at ? "" : undefined}
            className="group flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-caption font-medium text-ink-2 transition-colors duration-(--dur-1) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand data-active:text-ink-1"
          >
            <span className="flex h-7 w-11 items-center justify-center rounded-full transition-colors duration-(--dur-2) group-data-active:bg-brand-soft group-data-active:text-brand">
              <HubIcon name={hub.icon} className="size-5" />
            </span>
            <span className="max-w-full truncate px-1">{t(hub.label)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
