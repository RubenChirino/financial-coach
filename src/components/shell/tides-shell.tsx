"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect } from "react";
import { onOtherPerson } from "@/lib/auth/person-channel";
import {
  guardPersonRequests,
  leaveForLock,
  leaveIfStale,
  PERSON_ATTRIBUTE,
} from "@/lib/auth/person-guard";
import type { SettingsCards } from "@/lib/command/static";
import type { BellInsight } from "@/lib/insights/bell";
import { AmbientBackdrop } from "./ambient-backdrop";
import { HubHeader } from "./hub-header";
import { Rail, TabBar } from "./hub-nav";
import { hubFor, visibleHubs } from "./hubs";
import type { ProfileAccount } from "./profile-sheet";
import { TopBar } from "./top-bar";

// Before hydration: every request this page sends names its person.
guardPersonRequests();

export interface TidesShellProps {
  appName: string;
  investEnabled: boolean;
  hasData: boolean;
  insights: BellInsight[];
  account: ProfileAccount;
  /** Settings cards this account has, for ⌘K. */
  settingsCards: SettingsCards;
  locale: string;
  children: ReactNode;
}

/**
 * The client half of the app shell. Reads the pathname (rendered correctly
 * on the server too) to pick the hub, so the tide, the active rail or tab,
 * the pill tabs and the heading are right from the first paint.
 *
 * `data-hub` on the shell colours everything inside it; it is mirrored on
 * <html> after hydration for sheets and popovers, which render in a portal.
 */
export function TidesShell({
  appName,
  investEnabled,
  hasData,
  insights,
  account,
  settingsCards,
  locale,
  children,
}: TidesShellProps) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const hub = hubFor(pathname);
  const hubs = visibleHubs({ investEnabled });

  useEffect(() => {
    document.documentElement.dataset.hub = hub;
  }, [hub]);
  useEffect(() => () => void delete document.documentElement.dataset.hub, []);
  const { personId } = account;
  useEffect(() => {
    if (personId === undefined) return;
    // Another tab switched person: leave this one's data behind, client state
    // included. The lock screen sends a signed-in person on to the app.
    const stop = onOtherPerson(personId, leaveForLock);
    // Listening first, then checking: a switch that finished before this page
    // hydrated (or while it sat in the back/forward cache, or hidden) sent its
    // message to no one, but it did set the person cookie.
    leaveIfStale();
    const recheck = () => void (document.visibilityState === "visible" && leaveIfStale());
    window.addEventListener("pageshow", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      stop();
      window.removeEventListener("pageshow", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [personId]);

  const personAttribute = personId === undefined ? {} : { [PERSON_ATTRIBUTE]: String(personId) };

  return (
    <div data-hub={hub} {...personAttribute} className="relative isolate min-h-dvh text-ink-1">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-brand focus:px-4 focus:py-2 focus:text-callout focus:font-semibold focus:text-brand-ink"
      >
        {t("skipToContent")}
      </a>
      <AmbientBackdrop hub={hub} />
      <Rail hubs={hubs} appName={appName} />
      <div className="flex min-h-dvh min-w-0 flex-col md:pl-19">
        <TopBar
          hasData={hasData}
          insights={insights}
          account={account}
          locale={locale}
          hubs={hubs}
          settingsCards={settingsCards}
        />
        <main
          id="main"
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 pt-2 pb-[calc(var(--chrome-bottom)+2rem)] outline-none md:px-8 md:pb-12"
        >
          <HubHeader hasData={hasData} />
          {/* Keyed by path: each page arrives with a short rise. */}
          <div key={pathname} className="animate-page-in">
            {children}
          </div>
        </main>
      </div>
      <TabBar hubs={hubs} />
    </div>
  );
}
