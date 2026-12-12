"use client";

import { Eye, EyeOff, Search } from "lucide-react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import type { SettingsCards } from "@/lib/command/static";
import type { InsightView } from "@/lib/insights/engine";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { transactionSearch } from "@/lib/transactions/search-box";
import type { Hub } from "./hubs";
import { NotificationsBell } from "./notifications-bell";
import { type ProfileAccount, ProfileSheet } from "./profile-sheet";

// Loaded on the first open: most visits never use it.
const CommandPalette = dynamic(() => import("@/components/command/command-palette"), {
  ssr: false,
});

interface TopBarProps {
  /** False when the user has neither an account nor a transaction yet. */
  hasData: boolean;
  /** The bell's list as of the server render. */
  insights: InsightView[];
  account: ProfileAccount;
  locale: string;
  /** The hubs this installation shows, for ⌘K's sections. */
  hubs: readonly Hub[];
  /** Settings cards this account has, for ⌘K. */
  settingsCards: SettingsCards;
}

/**
 * The sticky top bar: the avatar (opens the profile sheet), the ⌘K search
 * pill, the privacy eye and the bell. Clear over the tide at the top of the
 * page, glass once content scrolls under it.
 *
 * The privacy eye waits for data: with no account and no transaction there
 * is nothing to blur, so it is hidden rather than shown as a dead end. The
 * stored privacy choice is kept and applies as soon as data exists. ⌘K is
 * there from the start, to jump to a section or run an action.
 */
export function TopBar({ hasData, insights, account, locale, hubs, settingsCards }: TopBarProps) {
  const t = useTranslations("shell");
  const [privacy, togglePrivacy] = usePrivacy();
  // A search sent from here waits until its navigation lands, and is dropped
  // when the user ends up elsewhere or leaves the app.
  const pathname = usePathname();
  useEffect(() => transactionSearch.arrived(pathname), [pathname]);
  useEffect(() => () => transactionSearch.drop(), []);
  return (
    <header className="sticky top-0 z-20 flex h-(--chrome-top) items-center gap-2 px-4 chrome-glass md:gap-3 md:px-8">
      <ProfileSheet account={account} hasData={hasData} locale={locale} />
      <div className="min-w-0 flex-1">
        <SearchPill hubs={hubs} hasData={hasData} settingsCards={settingsCards} locale={locale} />
      </div>
      {hasData ? (
        <IconButton
          label={privacy ? t("showBalances") : t("hideBalances")}
          aria-pressed={privacy}
          onClick={togglePrivacy}
        >
          {privacy ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </IconButton>
      ) : null}
      <NotificationsBell initial={insights} />
    </header>
  );
}

/**
 * Opens ⌘K. ⌘K, Ctrl+K and "/" (outside a text field) open it too.
 */
function SearchPill({
  hubs,
  hasData,
  settingsCards,
  locale,
}: {
  hubs: readonly Hub[];
  hasData: boolean;
  settingsCards: SettingsCards;
  locale: string;
}) {
  const t = useTranslations("shell");
  const [open, setOpen] = useState(false);
  // Mounted from the first open on, so closing keeps its code loaded.
  const [used, setUsed] = useState(false);
  const show = () => {
    setUsed(true);
    setOpen(true);
  };

  useEffect(() => {
    function onKeydown(e: KeyboardEvent) {
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      const shortcut =
        ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") ||
        (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey);
      if (!shortcut) return;
      e.preventDefault();
      setUsed(true);
      setOpen((o) => !o);
    }
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  }, []);

  return (
    <search className="w-full max-w-md">
      <button
        type="button"
        onClick={show}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K /"
        className="flex h-10 w-full items-center gap-2 rounded-full border border-stroke bg-glass-2 px-3.5 text-left transition-colors hover:bg-glass-3 focus-visible:border-brand focus-visible:outline-none"
      >
        <Search aria-hidden className="size-4 shrink-0 text-ink-2" strokeWidth={2} />
        <span className="min-w-0 flex-1 truncate text-callout text-ink-3">{t("command.pill")}</span>
        <kbd className="hidden shrink-0 rounded-chip border border-stroke px-1.5 py-0.5 font-sans text-micro text-ink-2 normal-case lg:inline">
          ⌘K
        </kbd>
      </button>
      {used ? (
        <CommandPalette
          open={open}
          onOpenChange={setOpen}
          hubs={hubs}
          hasData={hasData}
          settingsCards={settingsCards}
          locale={locale}
        />
      ) : null}
    </search>
  );
}
